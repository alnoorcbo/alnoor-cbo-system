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
const reg = extra => call('POST', '/api/auth/register', { email: 'x@example.com', password: PW, firstName: 'A', lastName: 'B', phoneNumber: '07' + String(20000000 + (++n)), acceptConstitution: true, constitutionVersionId: cur, ...extra });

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

test('the username is optional: it is made from the email, and is always unique', async () => {
  const a = await reg({ email: 'William.Mugo199@gmail.com' });
  assert.equal(a.status, 201); assert.equal(a.body.user.username, 'william.mugo199');
  const b = await reg({ email: 'william.mugo199@yahoo.com' });          // same start, different person
  assert.equal(b.status, 201); assert.notEqual(b.body.user.username, 'william.mugo199'); assert.match(b.body.user.username, /^william\.mugo199\d{3}$/);
  const c = await reg({ email: 'a@example.org' });                      // very short start
  assert.equal(c.status, 201); assert.ok(c.body.user.username.length >= 3);
});

test('a typed username is cleaned up, and an email or other bad characters are refused with a clear message', async () => {
  const ok = await reg({ email: 'p1@example.com', username: 'Peter Kamau-Njoroge' });
  assert.equal(ok.status, 201); assert.equal(ok.body.user.username, 'Peter.Kamau.Njoroge');
  const bad = await reg({ email: 'p2@example.com', username: 'peter@gmail.com' });
  assert.equal(bad.status, 400); assert.match(bad.body.details.join(' '), /leave it empty/);
  assert.equal((await reg({ email: 'p3@example.com', username: 'ab' })).status, 400);
  assert.equal((await reg({ email: 'p4@example.com', username: 'Peter.Kamau.Njoroge' })).status, 409); // already taken
});

test('a member can log in with the generated username or with the email', async () => {
  assert.equal((await call('POST', '/api/auth/login', { username: 'william.mugo199', password: PW })).status, 200);
  assert.equal((await call('POST', '/api/auth/login', { username: 'William.Mugo199@gmail.com', password: PW })).status, 200);
});
