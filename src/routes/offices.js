const express = require('express');
const { audit } = require('../audit');
const { str } = require('../validate');
const { requirePermission } = require('../middleware');
const { OFFICE_ROLES } = require('../permissions');

// Number of approvals a transfer needs: two, or fewer when too few other officers exist yet (initial set-up).
const MAX_REQUIRED = 2;

module.exports = function officeRoutes(pool) {
  const router = express.Router();

  async function eligibleApprovers(db, proposerId, targetId) {
    const r = await db.query(
      `SELECT u.id FROM users u JOIN role_permissions rp ON rp.role = u.role AND rp.permission = 'offices.approve'
       WHERE u.is_active = true AND u.id <> $1 AND u.id <> $2`, [proposerId, targetId]);
    return r.rows.map(x => x.id);
  }

  // Applies a transfer. Re-checks every condition at execution time. Runs inside the caller's transaction.
  async function execute(client, transfer, actorId, note) {
    const t = await client.query('SELECT id, role, is_active FROM users WHERE id = $1', [transfer.target_user_id]);
    const target = t.rows[0];
    if (!target || !target.is_active || target.role !== 'Ordinary Member') {
      const e = new Error('The nominee is no longer eligible (must be an active Ordinary Member).'); e.status = 409; throw e;
    }
    const h = await client.query('SELECT id FROM users WHERE role = $1 AND is_active = true', [transfer.office]);
    const outgoing = h.rows.map(x => x.id).filter(id => id !== target.id);
    for (const id of outgoing) await client.query("UPDATE users SET role = 'Ordinary Member' WHERE id = $1", [id]);
    await client.query('UPDATE users SET role = $1 WHERE id = $2', [transfer.office, target.id]);
    await client.query("UPDATE office_transfers SET status = 'executed', outgoing_user_id = $1, resolved_at = now() WHERE id = $2", [outgoing[0] || null, transfer.id]);
    await audit(client, actorId, 'OFFICE_TRANSFER_EXECUTED', 'office_transfer', transfer.id,
      { office: transfer.office, newHolder: target.id, previousHolders: outgoing, note: note || null });
  }

  router.get('/', requirePermission(pool, 'offices.view'), async (req, res, next) => {
    try {
      const holders = await pool.query(
        `SELECT u.role AS office, u.id AS "userId", u.username, m.first_name || ' ' || m.last_name AS name
         FROM users u LEFT JOIN members m ON m.user_id = u.id WHERE u.role <> 'Ordinary Member' AND u.is_active = true ORDER BY u.role`);
      const pending = await pool.query(
        `SELECT t.id, t.office, t.target_user_id AS "targetUserId", t.proposed_by AS "proposedBy", t.reason,
                t.required_approvals AS "requiredApprovals", t.created_at AS "createdAt"
         FROM office_transfers t WHERE t.status = 'pending' ORDER BY t.id`);
      for (const t of pending.rows) {
        const a = await pool.query('SELECT approver_user_id AS "userId", decision FROM office_transfer_approvals WHERE transfer_id = $1 ORDER BY id', [t.id]);
        t.decisions = a.rows;
      }
      res.json({ holders: holders.rows, pending: pending.rows });
    } catch (err) { next(err); }
  });

  router.post('/transfers', requirePermission(pool, 'offices.propose'), async (req, res, next) => {
    const b = req.body || {};
    const office = b.office;
    const memberId = parseInt(b.targetMemberId, 10);
    const reason = str(b.reason, { min: 3, max: 255 });
    if (!OFFICE_ROLES.includes(office)) return res.status(400).json({ error: 'office must be one of: ' + OFFICE_ROLES.join(', ') });
    if (!Number.isInteger(memberId)) return res.status(400).json({ error: 'targetMemberId is required.' });
    if (!reason) return res.status(400).json({ error: 'A reason of at least 3 characters is required.' });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const m = await client.query(
        `SELECT m.status, u.id AS uid, u.role, u.is_active FROM members m JOIN users u ON u.id = m.user_id WHERE m.id = $1`, [memberId]);
      const target = m.rows[0];
      if (!target) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Member not found.' }); }
      if (target.uid === req.user.id) { await client.query('ROLLBACK'); return res.status(403).json({ error: 'You cannot nominate yourself.' }); }
      if (target.status !== 'active' || !target.is_active || target.role !== 'Ordinary Member') {
        await client.query('ROLLBACK'); return res.status(409).json({ error: 'The nominee must be an active member who does not already hold an office.' });
      }
      const open = await client.query("SELECT id FROM office_transfers WHERE office = $1 AND status = 'pending'", [office]);
      if (open.rows.length) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'A transfer for that office is already pending.' }); }
      const eligible = await eligibleApprovers(client, req.user.id, target.uid);
      const required = Math.min(MAX_REQUIRED, eligible.length);
      const ins = await client.query(
        `INSERT INTO office_transfers (office, target_user_id, proposed_by, reason, required_approvals) VALUES ($1,$2,$3,$4,$5) RETURNING id, office, target_user_id, required_approvals`,
        [office, target.uid, req.user.id, reason, required]);
      const transfer = ins.rows[0];
      await audit(client, req.user.id, 'OFFICE_TRANSFER_PROPOSED', 'office_transfer', transfer.id, { office, target: target.uid, reason, required });
      let status = 'pending';
      if (required === 0) { await execute(client, transfer, req.user.id, 'No other officers available to approve (initial set-up).'); status = 'executed'; }
      await client.query('COMMIT');
      res.status(201).json({ id: transfer.id, status, requiredApprovals: required });
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch { /* ignore */ }
      if (err.status) return res.status(err.status).json({ error: err.message });
      next(err);
    } finally { client.release(); }
  });

  router.post('/transfers/:id/decision', requirePermission(pool, 'offices.approve'), async (req, res, next) => {
    const id = parseInt(req.params.id, 10);
    const decision = req.body && req.body.decision;
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid transfer id.' });
    if (!['approve', 'reject'].includes(decision)) return res.status(400).json({ error: "decision must be 'approve' or 'reject'." });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const tr = await client.query('SELECT * FROM office_transfers WHERE id = $1', [id]);
      const transfer = tr.rows[0];
      if (!transfer) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Transfer not found.' }); }
      if (transfer.status !== 'pending') { await client.query('ROLLBACK'); return res.status(409).json({ error: 'This transfer is already ' + transfer.status + '.' }); }
      if (req.user.id === transfer.proposed_by || req.user.id === transfer.target_user_id) {
        await client.query('ROLLBACK'); return res.status(403).json({ error: 'The proposer and the nominee cannot decide on this transfer.' });
      }
      const dup = await client.query('SELECT 1 FROM office_transfer_approvals WHERE transfer_id = $1 AND approver_user_id = $2', [id, req.user.id]);
      if (dup.rows.length) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'You have already decided on this transfer.' }); }
      await client.query('INSERT INTO office_transfer_approvals (transfer_id, approver_user_id, decision) VALUES ($1,$2,$3)', [id, req.user.id, decision]);
      await audit(client, req.user.id, 'OFFICE_TRANSFER_' + decision.toUpperCase(), 'office_transfer', id, { office: transfer.office });
      const counts = await client.query('SELECT decision, COUNT(*) AS n FROM office_transfer_approvals WHERE transfer_id = $1 GROUP BY decision', [id]);
      const n = d => Number((counts.rows.find(x => x.decision === d) || { n: 0 }).n);
      const eligible = await eligibleApprovers(client, transfer.proposed_by, transfer.target_user_id);
      let status = 'pending';
      if (n('approve') >= transfer.required_approvals) {
        await execute(client, transfer, req.user.id); status = 'executed';
      } else if (n('reject') > eligible.length - transfer.required_approvals) {
        await client.query("UPDATE office_transfers SET status = 'rejected', resolved_at = now() WHERE id = $1", [id]);
        await audit(client, req.user.id, 'OFFICE_TRANSFER_REJECTED_FINAL', 'office_transfer', id, null); status = 'rejected';
      }
      await client.query('COMMIT');
      res.json({ id, status, approvals: n('approve'), rejections: n('reject'), requiredApprovals: transfer.required_approvals });
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch { /* ignore */ }
      if (err.status) return res.status(err.status).json({ error: err.message });
      next(err);
    } finally { client.release(); }
  });

  router.post('/transfers/:id/cancel', requirePermission(pool, 'offices.propose'), async (req, res, next) => {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid transfer id.' });
    try {
      const r = await pool.query("UPDATE office_transfers SET status = 'cancelled', resolved_at = now() WHERE id = $1 AND proposed_by = $2 AND status = 'pending' RETURNING id", [id, req.user.id]);
      if (!r.rows.length) return res.status(404).json({ error: 'No pending transfer of yours with that id.' });
      await audit(pool, req.user.id, 'OFFICE_TRANSFER_CANCELLED', 'office_transfer', id, null);
      res.json({ id, status: 'cancelled' });
    } catch (err) { next(err); }
  });

  return router;
};
