const express = require('express');
const { audit } = require('../audit');
const { str, isDate, toCents, dateOnly } = require('../validate');
const { requirePermission } = require('../middleware');

const PURPOSES = ['education', 'community_uplift', 'charity', 'health', 'emergency_relief', 'general', 'other'];
const SOURCE_TYPES = ['donation', 'grant', 'fine', 'project_income', 'asset_income', 'other'];
const COLS = `i.id, i.source_type AS "sourceType", i.amount_cents AS "amountCents", i.income_date AS "incomeDate", i.entry_type AS "entryType",
  i.purpose, i.reverses_id AS "reversesId", i.member_id AS "memberId", i.source_name AS "sourceName", i.project_id AS "projectId",
  i.reference, i.notes, i.created_at AS "createdAt"`;
const fix = r => ({ ...r, incomeDate: dateOnly(r.incomeDate) });

module.exports = function incomeRoutes(pool) {
  const router = express.Router();

  // A member sees only entries that name them (their own fines and their own donations). Never anyone else's.
  router.get('/me', async (req, res, next) => {
    try {
      const r = await pool.query(
        `SELECT ${COLS} FROM income_entries i JOIN members m ON m.id = i.member_id
         WHERE m.user_id = $1 ORDER BY i.income_date DESC, i.id DESC`, [req.user.id]);
      res.json(r.rows.map(fix));
    } catch (err) { next(err); }
  });

  router.get('/summary', requirePermission(pool, 'income.view'), async (req, res, next) => {
    try {
      const r = await pool.query('SELECT source_type, COUNT(*) AS entries, COALESCE(SUM(amount_cents),0) AS total FROM income_entries GROUP BY source_type');
      const byType = {}; let other = 0;
      const pr = await pool.query("SELECT purpose, COALESCE(SUM(amount_cents),0) AS total FROM income_entries WHERE source_type IN ('donation','grant') GROUP BY purpose");
      const byPurpose = {}; for (const p of PURPOSES) byPurpose[p] = 0;
      for (const x of pr.rows) if (x.purpose) byPurpose[x.purpose] = Number(x.total);
      for (const t of SOURCE_TYPES) byType[t] = { entries: 0, totalCents: 0 };
      for (const x of r.rows) { byType[x.source_type] = { entries: Number(x.entries), totalCents: Number(x.total) }; other += Number(x.total); }
      const c = await pool.query('SELECT COALESCE(SUM(amount_cents),0) AS total FROM contributions');
      const contributionsCents = Number(c.rows[0].total);
      res.json({ byType, byPurpose, otherIncomeCents: other, contributionsCents, allIncomeCents: other + contributionsCents });
    } catch (err) { next(err); }
  });

  router.get('/', requirePermission(pool, 'income.view'), async (req, res, next) => {
    try {
      const t = req.query.type;
      if (t && !SOURCE_TYPES.includes(t)) return res.status(400).json({ error: 'Unknown type.' });
      const r = t
        ? await pool.query(`SELECT ${COLS} FROM income_entries i WHERE i.source_type = $1 ORDER BY i.income_date DESC, i.id DESC LIMIT 300`, [t])
        : await pool.query(`SELECT ${COLS} FROM income_entries i ORDER BY i.income_date DESC, i.id DESC LIMIT 300`);
      res.json(r.rows.map(fix));
    } catch (err) { next(err); }
  });

  router.post('/', requirePermission(pool, 'income.record'), async (req, res, next) => {
    const b = req.body || {};
    const type = b.sourceType;
    const cents = toCents(b.amount);
    const sourceName = str(b.sourceName, { max: 160 });
    const reference = str(b.reference, { max: 60 });
    const notes = str(b.notes, { max: 255 });
    const purpose = b.purpose === undefined || b.purpose === null || b.purpose === '' ? null : b.purpose;
    const memberId = b.memberId === undefined || b.memberId === null || b.memberId === '' ? null : parseInt(b.memberId, 10);
    const projectId = b.projectId === undefined || b.projectId === null || b.projectId === '' ? null : parseInt(b.projectId, 10);
    const errors = [];
    if (!SOURCE_TYPES.includes(type)) errors.push('sourceType must be one of: ' + SOURCE_TYPES.join(', '));
    if (!cents) errors.push('amount must be a positive number of shillings with at most 2 decimals');
    if (!isDate(b.incomeDate)) errors.push('incomeDate must be YYYY-MM-DD');
    if (memberId !== null && !Number.isInteger(memberId)) errors.push('memberId is invalid');
    if (projectId !== null && !Number.isInteger(projectId)) errors.push('projectId is invalid');
    const needsPurpose = type === 'donation' || type === 'grant';
    if (needsPurpose && !PURPOSES.includes(purpose)) errors.push('say what the ' + type + ' is for. purpose must be one of: ' + PURPOSES.join(', '));
    if (needsPurpose && purpose === 'other' && !notes) errors.push('explain the purpose in the note');
    if (!needsPurpose && purpose !== null) errors.push('purpose applies only to donations and grants');
    if (type === 'fine' && memberId === null) errors.push('a fine must name the member who was fined');
    if (type === 'donation' && memberId === null && !sourceName) errors.push('a donation needs the donor: a member, or a name');
    if (type === 'grant' && !sourceName) errors.push('a grant needs the name of the grantor');
    if (type === 'project_income' && projectId === null) errors.push('project income must name the project');
    if (type === 'asset_income' && !sourceName) errors.push('asset income needs the name of the asset (for example "Rental plot")');
    if (type === 'other' && !notes) errors.push('other income needs a note saying what it is');
    if (errors.length) return res.status(400).json({ error: 'Invalid income entry.', details: errors });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      if (memberId !== null) {
        const m = await client.query('SELECT status FROM members WHERE id = $1', [memberId]);
        if (!m.rows[0]) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Member not found.' }); }
      }
      if (projectId !== null) {
        const p = await client.query('SELECT 1 FROM projects WHERE id = $1', [projectId]);
        if (!p.rows[0]) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Project not found.' }); }
      }
      const ins = await client.query(
        `INSERT INTO income_entries (source_type, amount_cents, income_date, member_id, source_name, project_id, reference, notes, purpose, recorded_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [type, cents, b.incomeDate, memberId, sourceName, projectId, reference, notes, purpose, req.user.id]);
      await audit(client, req.user.id, 'INCOME_RECORDED', 'income', ins.rows[0].id, { sourceType: type, purpose, amountCents: cents, memberId, projectId });
      await client.query('COMMIT');
      res.status(201).json({ id: ins.rows[0].id, amountCents: cents });
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch { /* ignore */ }
      if (err && err.code === '23505') return res.status(409).json({ error: 'That reference has already been recorded.' });
      next(err);
    } finally { client.release(); }
  });

  // Corrections never edit or delete: they add an offsetting reversal entry.
  router.post('/:id/reverse', requirePermission(pool, 'income.reverse'), async (req, res, next) => {
    const id = parseInt(req.params.id, 10);
    const reason = str(req.body && req.body.reason, { min: 3, max: 255 });
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid id.' });
    if (!reason) return res.status(400).json({ error: 'A reason of at least 3 characters is required.' });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const o = await client.query('SELECT id, source_type, purpose, amount_cents, member_id, source_name, project_id, entry_type FROM income_entries WHERE id = $1', [id]);
      const orig = o.rows[0];
      if (!orig) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Entry not found.' }); }
      if (orig.entry_type !== 'receipt') { await client.query('ROLLBACK'); return res.status(409).json({ error: 'Only receipts can be reversed.' }); }
      const ex = await client.query('SELECT 1 FROM income_entries WHERE reverses_id = $1', [id]);
      if (ex.rows.length) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'This entry was already reversed.' }); }
      const today = new Date().toISOString().slice(0, 10);
      const ins = await client.query(
        `INSERT INTO income_entries (source_type, purpose, amount_cents, income_date, entry_type, reverses_id, member_id, source_name, project_id, notes, recorded_by)
         VALUES ($1,$2,$3,$4,'reversal',$5,$6,$7,$8,$9,$10) RETURNING id`,
        [orig.source_type, orig.purpose, -Number(orig.amount_cents), today, id, orig.member_id, orig.source_name, orig.project_id, reason, req.user.id]);
      await audit(client, req.user.id, 'INCOME_REVERSED', 'income', id, { reversalId: ins.rows[0].id, reason });
      await client.query('COMMIT');
      res.status(201).json({ reversalId: ins.rows[0].id, reverses: id });
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch { /* ignore */ }
      next(err);
    } finally { client.release(); }
  });

  return router;
};
