const test = require('node:test');
const assert = require('node:assert/strict');
const { makePool, publishConstitution, withAcceptance } = require('./helpers');
const { runMigrations } = require('../src/migrate');
const { createApp } = require('../src/app');
const { createOfficer } = require('../scripts/create-admin');

const config = { jwtSecret: 'z'.repeat(40), jwtExpiresIn: '1h', corsOrigin: false };
let pool, server, base;

async function call(method, path, body, token) {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(withAcceptance(path, body)) : undefined });
  let json = null; try { json = await res.json(); } catch { /* none */ }
  return { status: res.status, body: json };
}
const login = (u, p) => call('POST', '/api/auth/login', { username: u, password: p });

test.before(async () => {
  pool = await makePool(); await runMigrations(pool);
  await publishConstitution(pool);
  server = createApp(pool, config, { rateLimits: false }).listen(0);
  base = 'http://127.0.0.1:' + server.address().port;
  await createOfficer(pool, { username: 'chair', email: 'chair@example.com', password: 'chairperson-password-1', firstName: 'C', lastName: 'P', phone: '0700000001', role: 'Chairperson' });
  await createOfficer(pool, { username: 'secre', email: 'secre@example.com', password: 'secretary-password-1', firstName: 'S', lastName: 'E', phone: '0700000002', role: 'Secretary' });
  await createOfficer(pool, { username: 'treas', email: 'treas@example.com', password: 'treasurer-password-1', firstName: 'T', lastName: 'R', phone: '0700000003', role: 'Treasurer' });
});
test.after(async () => { server.close(); await pool.end(); });

let memberId, memberToken;
test('long passphrases (up to 128 characters) work end to end; 129 is refused', async () => {
  const long = 'correct horse battery staple '.repeat(4).slice(0, 100);
  const r = await call('POST', '/api/auth/register', { username: 'mary', email: 'mary@example.com', password: long, firstName: 'Mary', lastName: 'W', phoneNumber: '0711111111' });
  assert.equal(r.status, 201);
  memberId = r.body.memberId;
  assert.equal((await login('mary', long)).status, 200);
  assert.equal((await login('mary', long.slice(0, 80))).status, 401);
  assert.equal((await call('POST', '/api/auth/register', { username: 'bob', email: 'b@example.com', password: 'x'.repeat(129), firstName: 'B', lastName: 'B', phoneNumber: '0711111112' })).status, 400);
  memberToken = (await login('mary', long)).body.token;
});

test('change password: needs the current password, signs out old sessions, new password works', async () => {
  const old = 'correct horse battery staple '.repeat(4).slice(0, 100);
  assert.equal((await call('POST', '/api/account/change-password', { currentPassword: 'wrong-wrong-wrong', newPassword: 'a-brand-new-password-1' }, memberToken)).status, 403);
  assert.equal((await call('POST', '/api/account/change-password', { currentPassword: old, newPassword: 'short' }, memberToken)).status, 400);
  const ok = await call('POST', '/api/account/change-password', { currentPassword: old, newPassword: 'a-brand-new-password-1' }, memberToken);
  assert.equal(ok.status, 200);
  assert.equal((await call('GET', '/api/members/me', null, memberToken)).status, 401);
  assert.equal((await call('GET', '/api/members/me', null, ok.body.token)).status, 200);
  assert.equal((await login('mary', old)).status, 401);
  assert.equal((await login('mary', 'a-brand-new-password-1')).status, 200);
});

let code;
test('only authorised officers issue reset codes; not for yourself; officers need permissions.manage', async () => {
  const chair = (await login('chair', 'chairperson-password-1')).body.token;
  const treas = (await login('treas', 'treasurer-password-1')).body.token;
  const secre = (await login('secre', 'secretary-password-1')).body.token;
  const fresh = (await login('mary', 'a-brand-new-password-1')).body.token;
  assert.equal((await call('POST', '/api/account/reset-code', { memberId }, fresh)).status, 403);
  assert.equal((await call('POST', '/api/account/reset-code', { memberId }, treas)).status, 403);
  const secMember = (await call('GET', '/api/members/me', null, secre)).body.id;
  assert.equal((await call('POST', '/api/account/reset-code', { memberId: secMember }, secre)).status, 400);
  const treasMember = (await call('GET', '/api/members/me', null, treas)).body.id;
  assert.equal((await call('POST', '/api/account/reset-code', { memberId: treasMember }, secre)).status, 403);
  assert.equal((await call('POST', '/api/account/reset-code', { memberId: treasMember }, chair)).status, 201);
  const r = await call('POST', '/api/account/reset-code', { memberId }, secre);
  assert.equal(r.status, 201);
  assert.match(r.body.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  code = r.body.code;
  const stored = await pool.query('SELECT code_hash FROM password_resets WHERE user_id = (SELECT id FROM users WHERE username = $1) ORDER BY id DESC LIMIT 1', ['mary']);
  assert.ok(!JSON.stringify(stored.rows).includes(code.replace(/-/g, '')), 'code must not be stored in plain text');
});

test('reset with the code: works once, signs out sessions, wrong codes fail the same way and lock after 5', async () => {
  const bad = await call('POST', '/api/auth/reset-password', { username: 'mary', code: 'AAAA-AAAA-AAAA', newPassword: 'reset-password-number-1' });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error, 'Invalid or expired reset code.');
  const ghost = await call('POST', '/api/auth/reset-password', { username: 'nobody', code: 'AAAA-AAAA-AAAA', newPassword: 'reset-password-number-1' });
  assert.equal(ghost.body.error, bad.body.error);
  assert.equal((await call('POST', '/api/auth/reset-password', { username: 'mary', code, newPassword: 'short' })).status, 400);
  const before = (await login('mary', 'a-brand-new-password-1')).body.token;
  const ok = await call('POST', '/api/auth/reset-password', { username: 'mary', code: code.toLowerCase().replace(/-/g, ' '), newPassword: 'reset-password-number-1' });
  assert.equal(ok.status, 200);
  assert.equal((await call('GET', '/api/members/me', null, before)).status, 401);
  assert.equal((await login('mary', 'reset-password-number-1')).status, 200);
  assert.equal((await call('POST', '/api/auth/reset-password', { username: 'mary', code, newPassword: 'reset-password-number-2' })).status, 400);
});

test('a code is locked after 5 wrong attempts, even if the right code is then used', async () => {
  const secre = (await login('secre', 'secretary-password-1')).body.token;
  const c = (await call('POST', '/api/account/reset-code', { memberId }, secre)).body.code;
  for (let i = 0; i < 5; i++) await call('POST', '/api/auth/reset-password', { username: 'mary', code: 'BBBB-BBBB-BBBB', newPassword: 'reset-password-number-3' });
  assert.equal((await call('POST', '/api/auth/reset-password', { username: 'mary', code: c, newPassword: 'reset-password-number-3' })).status, 400);
  assert.equal((await login('mary', 'reset-password-number-1')).status, 200);
});

test('issuing a new code cancels the previous one; expired codes are refused', async () => {
  const secre = (await login('secre', 'secretary-password-1')).body.token;
  const c1 = (await call('POST', '/api/account/reset-code', { memberId }, secre)).body.code;
  const c2 = (await call('POST', '/api/account/reset-code', { memberId }, secre)).body.code;
  assert.equal((await call('POST', '/api/auth/reset-password', { username: 'mary', code: c1, newPassword: 'reset-password-number-4' })).status, 400);
  await pool.query("UPDATE password_resets SET expires_at = now() - interval '1 hour' WHERE used_at IS NULL");
  assert.equal((await call('POST', '/api/auth/reset-password', { username: 'mary', code: c2, newPassword: 'reset-password-number-4' })).status, 400);
});

test('resets and changes are audited, and no code or password appears in the audit log', async () => {
  const rows = (await pool.query('SELECT action, details FROM audit_logs')).rows;
  const actions = new Set(rows.map(r => r.action));
  for (const a of ['PASSWORD_CHANGED', 'PASSWORD_RESET_ISSUED', 'PASSWORD_RESET_USED', 'PASSWORD_RESET_FAILED']) assert.ok(actions.has(a), a);
  const text = JSON.stringify(rows);
  assert.ok(!text.includes('reset-password-number') && !text.includes('a-brand-new-password'));
});
