const express = require('express');
const { audit } = require('../audit');
const passwords = require('../passwords');
const { requirePermission } = require('../middleware');
const { hasPermission } = require('../permissions');

const CODE_HOURS = 24;

module.exports = function accountRoutes(pool) {
  const router = express.Router();

  // A logged-in user changes their own password. All their sessions are signed out; a fresh token is returned.
  router.post('/change-password', async (req, res, next) => {
    const b = req.body || {};
    const current = typeof b.currentPassword === 'string' ? b.currentPassword : '';
    const next_ = typeof b.newPassword === 'string' ? b.newPassword : '';
    if (!passwords.isValid(next_)) return res.status(400).json({ error: 'Invalid password.', details: [passwords.RULE] });
    try {
      const r = await pool.query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
      if (!r.rows[0] || !(await passwords.verifyPassword(current, r.rows[0].password_hash))) {
        await audit(pool, req.user.id, 'PASSWORD_CHANGE_FAILED', 'user', req.user.id, null);
        return res.status(403).json({ error: 'Your current password is incorrect.' });
      }
      const hash = await passwords.hashPassword(next_);
      const up = await pool.query('UPDATE users SET password_hash = $1, token_version = token_version + 1 WHERE id = $2 RETURNING token_version', [hash, req.user.id]);
      await audit(pool, req.user.id, 'PASSWORD_CHANGED', 'user', req.user.id, null);
      const jwt = require('jsonwebtoken');
      const config = req.app.get('config');
      res.json({ ok: true, token: jwt.sign({ sub: req.user.id, tv: up.rows[0].token_version }, config.jwtSecret, { algorithm: 'HS256', expiresIn: config.jwtExpiresIn }) });
    } catch (err) { next(err); }
  });

  // An authorised officer issues a one-time code for a member. The code is shown once and stored only as a hash.
  router.post('/reset-code', requirePermission(pool, 'users.issue_reset'), async (req, res, next) => {
    const memberId = parseInt(req.body && req.body.memberId, 10);
    if (!Number.isInteger(memberId)) return res.status(400).json({ error: 'memberId is required.' });
    try {
      const m = await pool.query('SELECT u.id, u.username, u.role, u.is_active FROM members m JOIN users u ON u.id = m.user_id WHERE m.id = $1', [memberId]);
      const target = m.rows[0];
      if (!target || !target.is_active) return res.status(404).json({ error: 'Member account not found.' });
      if (target.id === req.user.id) return res.status(400).json({ error: 'Use "Change password" for your own account.' });
      if (target.role !== 'Ordinary Member' && !(await hasPermission(pool, req.user.role, 'permissions.manage'))) {
        return res.status(403).json({ error: 'Only an officer who manages permissions can reset another officer\'s password.' });
      }
      await pool.query('UPDATE password_resets SET used_at = now() WHERE user_id = $1 AND used_at IS NULL', [target.id]);
      const code = passwords.newResetCode();
      await pool.query(
        `INSERT INTO password_resets (user_id, code_hash, issued_by, expires_at) VALUES ($1,$2,$3, now() + interval '${CODE_HOURS} hours')`,
        [target.id, passwords.hashCode(code), req.user.id]);
      await audit(pool, req.user.id, 'PASSWORD_RESET_ISSUED', 'user', target.id, null);
      res.status(201).json({ username: target.username, code, expiresInHours: CODE_HOURS });
    } catch (err) { next(err); }
  });

  return router;
};
