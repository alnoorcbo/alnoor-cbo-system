const express = require('express');
const crypto = require('crypto');
const passwords = require('../passwords');
const jwt = require('jsonwebtoken');
const { audit } = require('../audit');
const { str, isDate, normPhone } = require('../validate');

const MAX_FAILS = 8;
const LOCK_MINUTES = 15;

module.exports = function authRoutes(pool, config) {
  const router = express.Router();

  const sign = user => jwt.sign({ sub: user.id, tv: user.token_version || 0 }, config.jwtSecret, { algorithm: 'HS256', expiresIn: config.jwtExpiresIn });

  router.post('/register', async (req, res, next) => {
    const b = req.body || {};
    const email = str(b.email, { max: 255 });
    // The username is optional. Spaces and hyphens are turned into dots; if it is left empty, one is made from the email.
    const typed = typeof b.username === 'string' ? b.username.trim().replace(/[\s-]+/g, '.') : '';
    let username = typed ? str(typed, { min: 3, max: 30 }) : null;
    const firstName = str(b.firstName, { max: 80 });
    const lastName = str(b.lastName, { max: 80 });
    const phoneNumber = str(b.phoneNumber, { min: 7, max: 30 });
    const password = typeof b.password === 'string' ? b.password : '';

    const errors = [];
    if (typed && (!username || !/^[A-Za-z0-9_.]+$/.test(username))) errors.push('username must be 3-30 letters, digits, _ or . (no @ and no spaces). You can leave it empty and one will be made from your email');
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push('a valid email is required');
    if (!passwords.isValid(password)) errors.push(passwords.RULE);
    if (!firstName) errors.push('firstName is required');
    if (!lastName) errors.push('lastName is required');
    if (!phoneNumber) errors.push('phoneNumber is required');
    if (b.dateOfBirth && !isDate(b.dateOfBirth)) errors.push('dateOfBirth must be YYYY-MM-DD');
    if (errors.length) return res.status(400).json({ error: 'Invalid registration.', details: errors });

    try {
      // Nobody can register without reading and agreeing to the current constitution.
      const cur = await pool.query('SELECT id FROM constitution_versions WHERE is_current = TRUE');
      if (!cur.rows[0]) return res.status(503).json({ error: 'Registration is not open yet. The officers have not published the constitution.' });
      if (b.acceptConstitution !== true || Number(b.constitutionVersionId) !== cur.rows[0].id) {
        return res.status(400).json({ error: 'You must read and accept the constitution to register.' });
      }
      const versionId = cur.rows[0].id;

      // People who were banned cannot come back through the front door. The reply does not say why.
      const phoneNorm = normPhone(phoneNumber);
      const blocked = await pool.query("SELECT 1 FROM blocked_identities WHERE (kind = 'email' AND value = $1) OR (kind = 'phone' AND value = $2)", [email.toLowerCase(), phoneNorm]);
      if (blocked.rows.length) {
        await audit(pool, null, 'REGISTER_BLOCKED', 'user', null, { username });
        return res.status(403).json({ error: 'We could not accept this registration. Please contact the officers.' });
      }

      const phones = await pool.query('SELECT phone_number FROM members');
      if (phones.rows.some(r => normPhone(r.phone_number) === phoneNorm)) {
        return res.status(409).json({ error: 'That username, email or phone number is already registered.' });
      }

      if (!username) {
        let base = email.split('@')[0].toLowerCase().replace(/[^a-z0-9_.]+/g, '.').replace(/\.{2,}/g, '.').replace(/^\.+|\.+$/g, '').slice(0, 24);
        if (base.length < 3) base = (base + 'member').slice(0, 24);
        username = base;
        for (let i = 0; i < 20; i++) {
          const taken = await pool.query('SELECT 1 FROM users WHERE username = $1', [username]);
          if (!taken.rows.length) break;
          username = base + Math.floor(100 + Math.random() * 900);
        }
      }
      const hash = await passwords.hashPassword(password);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const dup = await client.query('SELECT 1 FROM users WHERE username = $1 OR email = $2', [username, email.toLowerCase()]);
        if (dup.rows.length) {
          await client.query('ROLLBACK');
          return res.status(409).json({ error: 'That username, email or phone number is already registered.' });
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
        await client.query('INSERT INTO constitution_acceptances (user_id, version_id, ip_address) VALUES ($1,$2,$3)', [user.id, versionId, String(req.ip || '').slice(0, 60)]);
        await audit(client, user.id, 'REGISTER', 'member', memberId, { username, constitutionVersionId: versionId });
        await client.query('COMMIT');
        res.status(201).json({ token: sign(user), user: { id: user.id, username: user.username, role: user.role }, memberId, status: 'pending' });
      } catch (err) {
        try { await client.query('ROLLBACK'); } catch { /* ignore */ }
        if (err && err.code === '23505') return res.status(409).json({ error: 'That username, email or phone number is already registered.' });
        throw err;
      } finally {
        client.release();
      }
    } catch (err) { next(err); }
  });

  router.post('/login', async (req, res, next) => {
    try {
      const b = req.body || {};
      const login = str(b.username, { max: 255 });
      const password = typeof b.password === 'string' ? b.password : '';
      if (!login || !password) return res.status(400).json({ error: 'Username and password are required.' });
      const r = await pool.query(
        `SELECT u.id, u.username, u.role, u.password_hash, u.is_active, u.token_version, u.failed_logins, u.locked_until, m.status AS member_status
         FROM users u LEFT JOIN members m ON m.user_id = u.id WHERE u.username = $1 OR u.email = $2`, [login, login.toLowerCase()]);
      const user = r.rows[0];
      if (user && user.locked_until && new Date(user.locked_until) > new Date()) {
        return res.status(429).json({ error: 'Too many failed attempts. Please wait ' + LOCK_MINUTES + ' minutes and try again.' });
      }
      // Same response for unknown user and wrong password.
      const ok = user && user.is_active && await passwords.verifyPassword(password, user.password_hash);
      if (!ok) {
        if (user) {
          const fails = (user.failed_logins || 0) + 1;
          if (fails >= MAX_FAILS) {
            await pool.query('UPDATE users SET failed_logins = 0, locked_until = $1 WHERE id = $2', [new Date(Date.now() + LOCK_MINUTES * 60000), user.id]);
            await audit(pool, user.id, 'LOGIN_LOCKED', 'user', user.id, null);
          } else {
            await pool.query('UPDATE users SET failed_logins = $1 WHERE id = $2', [fails, user.id]);
          }
        }
        await audit(pool, user ? user.id : null, 'LOGIN_FAILED', 'user', user ? user.id : null, null);
        return res.status(401).json({ error: 'Incorrect username or password.' });
      }
      if (user.member_status === 'banned') {
        await audit(pool, user.id, 'LOGIN_BLOCKED_BANNED', 'user', user.id, null);
        return res.status(403).json({ error: 'This account cannot be used. Please contact the officers.' });
      }
      await pool.query('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = $1', [user.id]);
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
