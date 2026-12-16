const express = require('express');
const { audit } = require('../audit');
const { STATUSES, REJECT_CODES, str, withDates, normPhone } = require('../validate');
const { requirePermission, requireActive } = require('../middleware');
const { permissionsFor, hasPermission } = require('../permissions');

const COLS = `id, an_number AS "anNumber", first_name AS "firstName", last_name AS "lastName", other_names AS "otherNames",
  phone_number AS "phoneNumber", date_of_birth AS "dateOfBirth", gender, physical_address AS "physicalAddress",
  status, decision_code AS "decisionCode", decision_note AS "decisionNote",
  registration_fee_received AS "registrationFeeReceived", reviewed_at AS "reviewedAt", created_at AS "createdAt"`;

// Moves between these are allowed through the ordinary status control. Approve, reject, ban and unban have their own checks.
const GENERAL = ['active', 'inactive', 'suspended', 'exited'];

module.exports = function memberRoutes(pool) {
  const router = express.Router();

  // Everything except "my own record" needs an active membership.
  router.use((req, res, next) => (req.path === '/me' ? next() : requireActive(req, res, next)));

  router.get('/me', async (req, res, next) => {
    try {
      const r = await pool.query(`SELECT ${COLS} FROM members WHERE user_id = $1`, [req.user.id]);
      if (!r.rows[0]) return res.status(404).json({ error: 'No member record is linked to this account.' });
      const c = await pool.query('SELECT id, version_label AS "versionLabel", title FROM constitution_versions WHERE is_current = TRUE');
      let constitution = null;
      if (c.rows[0]) {
        const a = await pool.query('SELECT 1 FROM constitution_acceptances WHERE user_id = $1 AND version_id = $2', [req.user.id, c.rows[0].id]);
        constitution = { ...c.rows[0], accepted: a.rows.length > 0 };
      }
      res.json({ ...withDates(r.rows[0]), role: req.user.role, permissions: await permissionsFor(pool, req.user.role), constitution });
    } catch (err) { next(err); }
  });

  router.get('/', requirePermission(pool, 'members.view_all'), async (req, res, next) => {
    try {
      const status = req.query.status;
      const r = status && STATUSES.includes(status)
        ? await pool.query(`SELECT ${COLS}, user_id AS "userId" FROM members WHERE status = $1 ORDER BY id`, [status])
        : await pool.query(`SELECT ${COLS}, user_id AS "userId" FROM members ORDER BY id`);
      const roles = await pool.query('SELECT id, role FROM users');
      const roleOf = new Map(roles.rows.map(u => [u.id, u.role]));
      res.json(r.rows.map(m => { const { userId, ...rest } = withDates(m); return { ...rest, role: roleOf.get(userId) || null }; }));
    } catch (err) { next(err); }
  });

  router.get('/:id', async (req, res, next) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid member id.' });
      const r = await pool.query(`SELECT ${COLS}, user_id AS "userId" FROM members WHERE id = $1`, [id]);
      const member = r.rows[0];
      const isOfficer = await hasPermission(pool, req.user.role, 'members.view_all');
      // Ordinary members get the same 404 for "not mine" as for "does not exist".
      if (!member || (!isOfficer && member.userId !== req.user.id)) return res.status(404).json({ error: 'Member not found.' });
      delete member.userId;
      res.json(withDates(member));
    } catch (err) { next(err); }
  });

  // One transaction: check the member, change the status, write history and audit.
  async function decide(req, res, next, { allowedFrom, to, action, protectOfficers, reason, code, note, extra }) {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid member id.' });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const cur = await client.query(
        'SELECT m.id, m.status, m.user_id, m.phone_number, u.role, u.email FROM members m JOIN users u ON u.id = m.user_id WHERE m.id = $1', [id]);
      const m = cur.rows[0];
      if (!m) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Member not found.' }); }
      if (m.user_id === req.user.id) { await client.query('ROLLBACK'); return res.status(403).json({ error: 'You cannot do this to your own membership.' }); }
      if (!allowedFrom.includes(m.status)) { await client.query('ROLLBACK'); return res.status(409).json({ error: `This cannot be done to a member whose status is "${m.status}".` }); }
      if (protectOfficers && m.role !== 'Ordinary Member') { await client.query('ROLLBACK'); return res.status(409).json({ error: 'This member holds an office. Transfer the office first.' }); }

      await client.query(
        `UPDATE members SET status = $1, reviewed_by = $2, reviewed_at = now(), decision_code = $3, decision_note = $4,
           registration_fee_received = COALESCE($5, registration_fee_received) WHERE id = $6`,
        [to, req.user.id, code || null, note || null, extra && extra.feeReceived !== undefined ? extra.feeReceived : null, id]);
      await client.query(
        'INSERT INTO membership_status_history (member_id, old_status, new_status, changed_by, reason) VALUES ($1,$2,$3,$4,$5)',
        [id, m.status, to, req.user.id, reason]);

      if (action === 'MEMBER_BANNED') {
        await client.query('UPDATE users SET token_version = token_version + 1 WHERE id = $1', [m.user_id]); // signs them out everywhere
        for (const [kind, value] of [['email', m.email.toLowerCase()], ['phone', normPhone(m.phone_number)]]) {
          const ex = await client.query('SELECT 1 FROM blocked_identities WHERE kind = $1 AND value = $2', [kind, value]);
          if (!ex.rows.length) await client.query('INSERT INTO blocked_identities (kind, value, reason, blocked_by) VALUES ($1,$2,$3,$4)', [kind, value, note, req.user.id]);
        }
      }
      if (action === 'MEMBER_UNBANNED') {
        await client.query("DELETE FROM blocked_identities WHERE (kind = 'email' AND value = $1) OR (kind = 'phone' AND value = $2)", [m.email.toLowerCase(), normPhone(m.phone_number)]);
      }
      await audit(client, req.user.id, action, 'member', id, { from: m.status, to, code: code || null, note: note || null });
      await client.query('COMMIT');
      res.json({ id, oldStatus: m.status, status: to });
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch { /* ignore */ }
      next(err);
    } finally { client.release(); }
  }

  const perm = requirePermission(pool, 'members.change_status');

  // Approve an application. The officer must confirm that the registration fee has been received,
  // or waive it in writing (the waiver and its reason are kept in the history and audit log).
  router.post('/:id/approve', perm, (req, res, next) => {
    const b = req.body || {};
    const note = str(b.note, { min: 1, max: 255 });
    if (b.feeReceived !== true && !(b.waiveFee === true && str(b.note, { min: 5, max: 255 }))) {
      return res.status(400).json({ error: 'Confirm that the registration fee has been received, or waive it with a written reason.' });
    }
    const fee = b.feeReceived === true;
    decide(req, res, next, { allowedFrom: ['pending'], to: 'active', action: 'MEMBER_APPROVED', reason: fee ? 'Approved: registration fee received' : 'Approved: fee waived - ' + note,
      code: fee ? 'approved' : 'fee_waived', note, extra: { feeReceived: fee } });
  });

  router.post('/:id/reject', perm, (req, res, next) => {
    const b = req.body || {};
    const code = b.code;
    const note = str(b.note, { min: 1, max: 255 });
    if (!Object.keys(REJECT_CODES).includes(code)) return res.status(400).json({ error: 'Choose a reason: ' + Object.keys(REJECT_CODES).join(', ') });
    if (code === 'other' && !str(b.note, { min: 3, max: 255 })) return res.status(400).json({ error: 'Please write the reason.' });
    decide(req, res, next, { allowedFrom: ['pending'], to: 'rejected', action: 'MEMBER_REJECTED', protectOfficers: true,
      reason: 'Rejected: ' + REJECT_CODES[code] + (note ? ' - ' + note : ''), code, note });
  });

  router.post('/:id/ban', perm, (req, res, next) => {
    const note = str(req.body && req.body.reason, { min: 3, max: 255 });
    if (!note) return res.status(400).json({ error: 'A written reason is required to ban someone.' });
    decide(req, res, next, { allowedFrom: ['pending', 'active', 'inactive', 'suspended', 'exited', 'rejected'], to: 'banned', action: 'MEMBER_BANNED',
      protectOfficers: true, reason: 'Banned: ' + note, code: 'banned', note });
  });

  router.post('/:id/unban', perm, (req, res, next) => {
    const note = str(req.body && req.body.reason, { min: 3, max: 255 });
    if (!note) return res.status(400).json({ error: 'A written reason is required to lift a ban.' });
    decide(req, res, next, { allowedFrom: ['banned'], to: 'pending', action: 'MEMBER_UNBANNED', reason: 'Ban lifted: ' + note, code: null, note });
  });

  // Ordinary status control for people who are already members, plus "reconsider" for a rejected application.
  router.patch('/:id/status', perm, (req, res, next) => {
    const to = req.body && req.body.status;
    const reason = str(req.body && req.body.reason, { max: 255 });
    if (!STATUSES.includes(to)) return res.status(400).json({ error: 'status must be one of: ' + STATUSES.join(', ') });
    if (to === 'rejected' || to === 'banned') {
      return res.status(400).json({ error: 'Use the Reject or Ban action for that.' });
    }
    if (to === 'pending') {
      return decide(req, res, next, { allowedFrom: ['rejected'], to: 'pending', action: 'MEMBER_RECONSIDERED', reason: reason || 'Application reconsidered', code: null, note: reason });
    }
    if (to === 'active') {
      // Approving a pending application goes through /approve; this route only restores people who were already members.
      return decide(req, res, next, { allowedFrom: ['inactive', 'suspended', 'exited'], to: 'active', action: 'MEMBER_STATUS_CHANGE', reason, code: null, note: reason });
    }
    decide(req, res, next, { allowedFrom: GENERAL.filter(s => s !== to), to, action: 'MEMBER_STATUS_CHANGE', protectOfficers: true, reason, code: null, note: reason });
  });

  router.get('/:id/history', requirePermission(pool, 'members.view_history'), async (req, res, next) => {
    try {
      const id = parseInt(req.params.id, 10);
      const r = await pool.query(
        `SELECT old_status AS "oldStatus", new_status AS "newStatus", reason, changed_at AS "changedAt", changed_by AS "changedBy"
         FROM membership_status_history WHERE member_id = $1 ORDER BY id`, [id]);
      res.json(r.rows);
    } catch (err) { next(err); }
  });

  return router;
};
