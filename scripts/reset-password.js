// Emergency recovery for someone with access to the server/database (e.g. the only officer is locked out).
// Usage: npm run reset-password -- <username> <new-password>
require('dotenv').config();
const { createPool } = require('../src/db');
const passwords = require('../src/passwords');
const { audit } = require('../src/audit');

async function main() {
  const [username, newPassword] = process.argv.slice(2);
  if (!username || !newPassword) throw new Error('Usage: npm run reset-password -- <username> <new-password>');
  if (!passwords.isValid(newPassword)) throw new Error(passwords.RULE);
  const pool = createPool(process.env.DATABASE_URL);
  try {
    const u = await pool.query('SELECT id FROM users WHERE username = $1', [username]);
    if (!u.rows[0]) throw new Error('No such user.');
    await pool.query('UPDATE users SET password_hash = $1, token_version = token_version + 1 WHERE id = $2', [await passwords.hashPassword(newPassword), u.rows[0].id]);
    await audit(pool, null, 'PASSWORD_RESET_CLI', 'user', u.rows[0].id, { note: 'Reset from the server command line' });
    console.log('Password reset for', username, '- all their sessions were signed out.');
  } finally { await pool.end(); }
}
main().catch(e => { console.error(e.message); process.exit(1); });
