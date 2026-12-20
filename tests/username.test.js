const test = require('node:test');
const assert = require('node:assert/strict');
const { makePool } = require('./helpers');
const { runMigrations } = require('../src/migrate');
const { createApp } = require('../src/app');
const { createOfficer } = require('../scripts/create-admin');

const config = { jwtSecret: 'u'.repeat(40), jwtExpiresIn: '1h', corsOrigin: false };
let pool, server, base, cur;
const PW = 'long-enough-password-1';
async function call(method, path, body, token) {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let json = null; try { json = await res.json(); } catch { /* none */ }
  return { status: res.status, body: json };
}
let n = 0;
const reg = extra => call('POST', '/api/auth/register', { email: 'x' + (++n) + '@example.com', password: PW, firstName: 'A', lastName: 'B', phoneNumber: '07' + String(20000000 + n), acceptConstitution: true, constitutionVersionId: cur, ...extra });

test.before(async () => {
  pool = await makePool(); await runMigrations(pool);
  server = createApp(pool, config, { rateLimits: false }).listen(0);
  base = 'http://127.0.0.1:' + server.address().port;
  await createOfficer(pool, { username: 'chair', email: 'chair@example.com', password: PW, firstName: 'C', lastName: 'P', phone: '0700000001', role: 'Chairperson' });
  const t = (await call('POST', '/api/auth/login', { username: 'chair', password: PW })).body.token;
  const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from('Constitution. '.repeat(40))]);
  assert.equal((await fetch(base + '/api/constitution', { method: 'POST', body: pdf, headers: { 'Content-Type': 'application/octet-stream', 'X-Title': 'Our constitution', 'X-Version-Label': 'v1', 'X-File-Name': 'c.pdf', Authorization: 'Bearer ' + t } })).status, 201);
  cur = (await call('GET', '/api/constitution/current')).body.current.id;
});
test.after(async () => { server.close(); await pool.end(); });

test('a login name is required, and an email address or odd characters are refused with a clear message', async () => {
  const none = await reg({});
  assert.equal(none.status, 400); assert.match(none.body.details.join(' '), /choose a login name/);
  const email = await reg({ username: 'william@gmail.com' });             // what a phone's autofill does
  assert.equal(email.status, 400); assert.match(email.body.details.join(' '), /cannot be an email/);
  assert.equal((await reg({ username: 'ab' })).status, 400);
  assert.equal((await reg({ username: 'peter!kamau' })).status, 400);
});

test('spaces and hyphens become dots; a name that is taken is refused; no half-created account is left behind', async () => {
  const ok = await reg({ username: 'Peter Kamau-Njoroge' });
  assert.equal(ok.status, 201); assert.equal(ok.body.user.username, 'Peter.Kamau.Njoroge');
  assert.equal((await reg({ username: 'Peter.Kamau.Njoroge' })).status, 409);
  const count = Number((await pool.query("SELECT COUNT(*) AS n FROM users WHERE username = 'Peter.Kamau.Njoroge'")).rows[0].n);
  assert.equal(count, 1);
});

test('a member can log in with the login name or with the email', async () => {
  const email = 'login.test@example.com';
  assert.equal((await reg({ username: 'login.test', email })).status, 201);
  assert.equal((await call('POST', '/api/auth/login', { username: 'login.test', password: PW })).status, 200);
  assert.equal((await call('POST', '/api/auth/login', { username: 'Login.Test@Example.com', password: PW })).status, 200);
});
