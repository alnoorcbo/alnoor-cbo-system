const express = require('express');
const { audit } = require('../audit');
const { str, isDate, toCents, withDates } = require('../validate');
const { requirePermission } = require('../middleware');

const COLS = `c.id, c.member_id AS "memberId", c.amount_cents AS "amountCents", c.category, c.contribution_date AS "contributionDate",
  c.payment_reference AS "paymentReference", c.entry_type AS "entryType", c.reverses_id AS "reversesId", c.notes, c.created_at AS "createdAt"`;

const CATEGORIES = ['daily', 'weekly', 'monthly', 'registration_fee', 'special'];

module.exports = function contributionRoutes(pool) {
  const router = express.Router();

  // A member's own history only.
  router.get('/me', async (req, res, next) => {
    try {
      const r = await pool.query(
        `SELECT ${COLS} FROM contributions c JOIN members m ON m.id = c.member_id
         WHERE m.user_id = $1 ORDER BY c.contribution_date DESC, c.id DESC`, [req.user.id]);
      const total = r.rows.reduce((s, x) => s + Number(x.amountCents), 0);
      res.json({ totalCents: total, entries: r.rows.map(withDates) });
    } catch (err) { next(err); }
  });

  // Every ACTIVE member may see the group's overall total. It reveals no individual's contributions.
  router.get('/group-total', async (req, res, next) => {
    try {
      const m = await pool.query('SELECT status FROM members WHERE user_id = $1', [req.user.id]);
      if (!m.rows[0] || m.rows[0].status !== 'active') {
        return res.status(403).json({ error: 'Group totals are available to active members.' });
      }
      const r = await pool.query('SELECT COALESCE(SUM(amount_cents),0) AS total FROM contributions');
      res.json({ totalCents: Number(r.rows[0].total) });
    } catch (err) { next(err); }
  });

  // Totals only: no individual ledger is exposed here.
  router.get('/summary', requirePermission(pool, 'contributions.view_summary'), async (req, res, next) => {
    try {
      const r = await pool.query('SELECT COUNT(*) AS entries, COALESCE(SUM(amount_cents),0) AS total FROM contributions');
      res.json({ entries: Number(r.rows[0].entries), totalCents: Number(r.rows[0].total) });
    } catch (err) { next(err); }
  });

  router.get('/member/:memberId', requirePermission(pool, 'contributions.view_ledger'), async (req, res, next) => {
    try {
      const id = parseInt(req.params.memberId, 10);
      if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid member id.' });
      const r = await pool.query(`SELECT ${COLS} FROM contributions c WHERE c.member_id = $1 ORDER BY c.contribution_date DESC, c.id DESC`, [id]);
      res.json(r.rows.map(withDates));
    } catch (err) { next(err); }
  });

  router.post('/', requirePermission(pool, 'contributions.record'), async (req, res, next) => {
    const b = req.body || {};
    const memberId = Number.isInteger(b.memberId) ? b.memberId : parseInt(b.memberId, 10);
    const cents = toCents(b.amount);
    const category = b.category;
    const date = b.contributionDate;
    const reference = str(b.paymentReference, { max: 60 });
    const notes = str(b.notes, { max: 255 });
    const errors = [];
    if (!Number.isInteger(memberId)) errors.push('memberId is required');
    if (!cents) errors.push('amount must be a positive number of shillings with at most 2 decimals');
    if (!CATEGORIES.includes(category)) errors.push('category must be one of: ' + CATEGORIES.join(', ') + ' (say what kind of contribution this is)');
    if (!isDate(date)) errors.push('contributionDate must be YYYY-MM-DD');
    if (errors.length) return res.status(400).json({ error: 'Invalid contribution.', details: errors });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const m = await client.query('SELECT status FROM members WHERE id = $1', [memberId]);
      if (!m.rows[0]) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Member not found.' }); }
      if (m.rows[0].status !== 'active') { await client.query('ROLLBACK'); return res.status(409).json({ error: 'Contributions can only be recorded for active members.' }); }
      const ins = await client.query(
        `INSERT INTO contributions (member_id, amount_cents, category, contribution_date, payment_reference, notes, recorded_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [memberId, cents, category, date, reference, notes, req.user.id]);
      const id = ins.rows[0].id;
      await audit(client, req.user.id, 'CONTRIBUTION_RECORDED', 'contribution', id, { memberId, amountCents: cents });
      await client.query('COMMIT');
      res.status(201).json({ id, memberId, amountCents: cents });
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch { /* ignore */ }
      if (err && err.code === '23505') return res.status(409).json({ error: 'That payment reference has already been recorded.' });
      next(err);
    } finally { client.release(); }
  });

  // Corrections never edit or delete: they add an offsetting reversal entry.
  router.post('/:id/reverse', requirePermission(pool, 'contributions.reverse'), async (req, res, next) => {
    const id = parseInt(req.params.id, 10);
    const reason = str(req.body && req.body.reason, { min: 3, max: 255 });
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid contribution id.' });
    if (!reason) return res.status(400).json({ error: 'A reason of at least 3 characters is required.' });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const o = await client.query('SELECT id, member_id, amount_cents, category, entry_type FROM contributions WHERE id = $1', [id]);
      const orig = o.rows[0];
      if (!orig) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Contribution not found.' }); }
      if (orig.entry_type !== 'payment') { await client.query('ROLLBACK'); return res.status(409).json({ error: 'Only payment entries can be reversed.' }); }
      const ex = await client.query('SELECT 1 FROM contributions WHERE reverses_id = $1', [id]);
      if (ex.rows.length) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'This contribution was already reversed.' }); }
      const today = new Date().toISOString().slice(0, 10);
      const ins = await client.query(
        `INSERT INTO contributions (member_id, amount_cents, category, contribution_date, entry_type, reverses_id, notes, recorded_by)
         VALUES ($1,$2,$3,$4,'reversal',$5,$6,$7) RETURNING id`,
        [orig.member_id, -Number(orig.amount_cents), orig.category, today, id, reason, req.user.id]);
      await audit(client, req.user.id, 'CONTRIBUTION_REVERSED', 'contribution', id, { reversalId: ins.rows[0].id, reason });
      await client.query('COMMIT');
      res.status(201).json({ reversalId: ins.rows[0].id, reverses: id });
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch { /* ignore */ }
      next(err);
    } finally { client.release(); }
  });

  return router;
};
