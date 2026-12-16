const express = require('express');
const { audit } = require('../audit');
const { STATUSES, str, withDates } = require('../validate');
const { requirePermission } = require('../middleware');
const { permissionsFor, hasPermission } = require('../permissions');

const COLS = `id, an_number AS "anNumber", first_name AS "firstName", last_name AS "lastName", other_names AS "otherNames",
  phone_number AS "phoneNumber", date_of_birth AS "dateOfBirth", gender, physical_address AS "physicalAddress",
  status, created_at AS "createdAt"`;

module.exports = function memberRoutes(pool) {
  const router = express.Router();

  router.get('/me', async (req, res, next) => {
    try {
      const r = await pool.query(`SELECT ${COLS} FROM members WHERE user_id = $1`, [req.user.id]);
      if (!r.rows[0]) return res.status(404).json({ error: 'No member record is linked to this account.' });
      res.json({ ...withDates(r.rows[0]), role: req.user.role, permissions: await permissionsFor(pool, req.user.role) });
    } catch (err) { next(err); }
  });

  router.get('/', requirePermission(pool, 'members.view_all'), async (req, res, next) => {
    try {
      const status = req.query.status;
      const r = status && STATUSES.includes(status)
        ? await pool.query(`SELECT ${COLS} FROM members WHERE status = $1 ORDER BY id`, [status])
        : await pool.query(`SELECT ${COLS} FROM members ORDER BY id`);
      res.json(r.rows.map(withDates));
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

  router.patch('/:id/status', requirePermission(pool, 'members.change_status'), async (req, res, next) => {
    const id = parseInt(req.params.id, 10);
    const newStatus = req.body && req.body.status;
    const reason = str(req.body && req.body.reason, { max: 255 });
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid member id.' });
    if (!STATUSES.includes(newStatus)) return res.status(400).json({ error: 'status must be one of: ' + STATUSES.join(', ') });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const cur = await client.query('SELECT status FROM members WHERE id = $1', [id]);
      if (!cur.rows[0]) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Member not found.' }); }
      const old = cur.rows[0].status;
      if (old === newStatus) { await client.query('ROLLBACK'); return res.status(400).json({ error: 'Member already has that status.' }); }
      await client.query('UPDATE members SET status = $1 WHERE id = $2', [newStatus, id]);
      await client.query(
        'INSERT INTO membership_status_history (member_id, old_status, new_status, changed_by, reason) VALUES ($1,$2,$3,$4,$5)',
        [id, old, newStatus, req.user.id, reason]
      );
      await audit(client, req.user.id, 'MEMBER_STATUS_CHANGE', 'member', id, { from: old, to: newStatus, reason });
      await client.query('COMMIT');
      res.json({ id, oldStatus: old, status: newStatus });
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch { /* ignore */ }
      next(err);
    } finally { client.release(); }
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
