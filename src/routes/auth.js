const express = require('express');
const crypto = require('crypto');
const passwords = require('../passwords');
const jwt = require('jsonwebtoken');
const { audit } = require('../audit');
const { str, isDate } = require('../validate');

module.exports = function authRoutes(pool, config) {
  const router = express.Router();

  const sign = user => jwt.sign({ sub: user.id, tv: user.token_version || 0 }, config.jwtSecret, { algorithm: 'HS256', expiresIn: config.jwtExpiresIn });

  router.post('/register', async (req, res, next) => {
    const b = req.body || {};
    const username = str(b.username, { min: 3, max: 30 });
    const email = str(b.email, { max: 255 });
    const firstName = str(b.firstName, { max: 80 });
    const lastName = str(b.lastName, { max: 80 });
    const phoneNumber = str(b.phoneNumber, { min: 7, max: 30 });
    const password = typeof b.password === 'string' ? b.password : '';

    const errors = [];
    if (!username || !/^[A-Za-z0-9_.]+$/.test(username)) errors.push('username must be 3-30 letters, digits, _ or .');
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push('a valid email is required');
    if (!passwords.isValid(password)) errors.push(passwords.RULE);
    if (!firstName) errors.push('firstName is required');
    if (!lastName) errors.push('lastName is required');
    if (!phoneNumber) errors.push('phoneNumber is required');
    if (b.dateOfBirth && !isDate(b.dateOfBirth)) errors.push('dateOfBirth must be YYYY-MM-DD');
    if (errors.length) return res.status(400).json({ error: 'Invalid registration.', details: errors });

    const hash = await passwords.hashPassword(password);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const dup = await client.query('SELECT 1 FROM users WHERE username = $1 OR email = $2', [username, email.toLowerCase()]);
      if (dup.rows.length) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'That username or email is already registered.' });
      }
      // Role is fixed here; the client can never choose it.
      const u = await client.query(
        "INSERT INTO users (username, email, password_hash, role) VALUES ($1,$2,$3,'Ordinary Member') RETURNING id, username, role",
        [username, email.toLowerCase(), hash]
      );
      const user = u.rows[0];
      const m = await client.query(
        `INSERT INTO members (user_id, first_name, last_name, other_names, phone_number, date_of_birth, gender, physical_address, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending') RETURNING id`,
        [user.id, firstName, lastName, str(b.otherNames, { max: 120 }), phoneNumber,
         b.dateOfBirth || null, str(b.gender, { max: 20 }), str(b.physicalAddress, { max: 255 })]
      );
      const memberId = m.rows[0].id;
      await client.query('UPDATE members SET an_number = $1 WHERE id = $2', ['AN' + String(memberId).padStart(4, '0'), memberId]);
      await client.query(
        'INSERT INTO membership_status_history (member_id, old_status, new_status, changed_by, reason) VALUES ($1,NULL,$2,$3,$4)',
        [memberId, 'pending', user.id, 'Self registration']
      );
      await audit(client, user.id, 'REGISTER', 'member', memberId, { username });
      await client.query('COMMIT');
      res.status(201).json({ token: sign(user), user: { id: user.id, username: user.username, role: user.role }, memberId, status: 'pending' });
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch { /* ignore */ }
      if (err && err.code === '23505') return res.status(409).json({ error: 'That username or email is already registered.' });
      next(err);
    } finally {
      client.release();
    }
  });

  router.post('/login', async (req, res, next) => {
    try {
      const b = req.body || {};
      const login = str(b.username, { max: 255 });
      const password = typeof b.password === 'string' ? b.password : '';
      if (!login || !password) return res.status(400).json({ error: 'Username and password are required.' });
      const r = await pool.query('SELECT id, username, role, password_hash, is_active, token_version FROM users WHERE username = $1 OR email = $2', [login, login.toLowerCase()]);
      const user = r.rows[0];
      // Same response for unknown user and wrong password.
      const ok = user && user.is_active && await passwords.verifyPassword(password, user.password_hash);
      if (!ok) {
        await audit(pool, user ? user.id : null, 'LOGIN_FAILED', 'user', user ? user.id : null, null);
        return res.status(401).json({ error: 'Incorrect username or password.' });
      }
      await audit(pool, user.id, 'LOGIN', 'user', user.id, null);
      res.json({ token: sign(user), user: { id: user.id, username: user.username, role: user.role } });
    } catch (err) { next(err); }
  });

  // Public: a member uses the one-time code an officer gave them. Every failure returns the same message.
  router.post('/reset-password', async (req, res, next) => {
    const b = req.body || {};
    const username = str(b.username, { max: 255 });
    const code = typeof b.code === 'string' ? b.code : '';
    const newPassword = typeof b.newPassword === 'string' ? b.newPassword : '';
    if (!username || !code) return res.status(400).json({ error: 'Username and reset code are required.' });
    if (!passwords.isValid(newPassword)) return res.status(400).json({ error: 'Invalid password.', details: [passwords.RULE] });
    const FAIL = { error: 'Invalid or expired reset code.' };
    try {
      const u = await pool.query('SELECT id, is_active FROM users WHERE username = $1 OR email = $2', [username, username.toLowerCase()]);
      const user = u.rows[0];
      if (!user || !user.is_active) return res.status(400).json(FAIL);
      const r = await pool.query(
        'SELECT id, code_hash, attempts FROM password_resets WHERE user_id = $1 AND used_at IS NULL AND expires_at > now() ORDER BY id DESC LIMIT 1', [user.id]);
      const reset = r.rows[0];
      if (!reset || reset.attempts >= 5) return res.status(400).json(FAIL);
      const given = Buffer.from(passwords.hashCode(code), 'hex');
      const stored = Buffer.from(reset.code_hash, 'hex');
      if (given.length !== stored.length || !crypto.timingSafeEqual(given, stored)) {
        await pool.query('UPDATE password_resets SET attempts = attempts + 1 WHERE id = $1', [reset.id]);
        await audit(pool, user.id, 'PASSWORD_RESET_FAILED', 'user', user.id, null);
        return res.status(400).json(FAIL);
      }
      const hash = await passwords.hashPassword(newPassword);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('UPDATE users SET password_hash = $1, token_version = token_version + 1 WHERE id = $2', [hash, user.id]);
        await client.query('UPDATE password_resets SET used_at = now() WHERE id = $1', [reset.id]);
        await audit(client, user.id, 'PASSWORD_RESET_USED', 'user', user.id, null);
        await client.query('COMMIT');
      } catch (err) { try { await client.query('ROLLBACK'); } catch { /* ignore */ } throw err; } finally { client.release(); }
      res.json({ ok: true });
    } catch (err) { next(err); }
  });

  return router;
};
