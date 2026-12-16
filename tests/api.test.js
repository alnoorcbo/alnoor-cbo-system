const test = require('node:test');
const assert = require('node:assert/strict');
const { makePool, publishConstitution, withAcceptance } = require('./helpers');
const { runMigrations } = require('../src/migrate');
const { createApp } = require('../src/app');
const { createOfficer } = require('../scripts/create-admin');

const config = { jwtSecret: 'x'.repeat(40), jwtExpiresIn: '1h', corsOrigin: false };
let pool, server, base;

async function call(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(withAcceptance(path, body)) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch { /* none */ }
  return { status: res.status, body: json };
}

const reg = (n, extra = {}) => ({
  username: 'user' + n, email: `user${n}@example.com`, password: 'a-very-long-password-' + n,
  firstName: 'First' + n, lastName: 'Last' + n, phoneNumber: '0712345' + String(n).padStart(3, '0'), ...extra,
});

test.before(async () => {
  pool = await makePool();
  await runMigrations(pool);
  await publishConstitution(pool);
  server = createApp(pool, config, { rateLimits: false }).listen(0);
  base = 'http://127.0.0.1:' + server.address().port;
});
test.after(async () => { server.close(); await pool.end(); });

test('migrations are idempotent', async () => {
  assert.deepEqual(await runMigrations(pool), []);
});

test('registration creates a pending ordinary member linked by user_id, in one transaction', async () => {
  const r = await call('POST', '/api/auth/register', reg(1));
  assert.equal(r.status, 201);
  assert.equal(r.body.user.role, 'Ordinary Member');
  assert.equal(r.body.status, 'pending');
  const me = await call('GET', '/api/members/me', null, r.body.token);
  assert.equal(me.status, 200);
  assert.equal(me.body.status, 'pending');
  assert.match(me.body.anNumber, /^AN\d{4}$/);
  const link = await pool.query('SELECT user_id FROM members WHERE id = $1', [r.body.memberId]);
  assert.equal(link.rows[0].user_id, r.body.user.id);
});

test('registration cannot choose a role', async () => {
  const r = await call('POST', '/api/auth/register', reg(2, { role: 'Chairperson' }));
  assert.equal(r.status, 201);
  assert.equal(r.body.user.role, 'Ordinary Member');
});

test('registration validation rejects bad input', async () => {
  assert.equal((await call('POST', '/api/auth/register', reg(3, { password: 'short' }))).status, 400);
  assert.equal((await call('POST', '/api/auth/register', reg(3, { email: 'nope' }))).status, 400);
  assert.equal((await call('POST', '/api/auth/register', reg(3, { phoneNumber: undefined }))).status, 400);
});

test('duplicate registration is rejected and leaves no half-created rows', async () => {
  const before = (await pool.query('SELECT COUNT(*) AS n FROM members')).rows[0].n;
  const r = await call('POST', '/api/auth/register', reg(1));
  assert.equal(r.status, 409);
  const after = (await pool.query('SELECT COUNT(*) AS n FROM members')).rows[0].n;
  assert.equal(after, before);
});

test('password is stored hashed, never in plain text', async () => {
  const r = await pool.query("SELECT password_hash FROM users WHERE username = 'user1'");
  assert.match(r.rows[0].password_hash, /^\$2[aby]\$/);
  assert.ok(!r.rows[0].password_hash.includes('a-very-long-password'));
});

test('login works with correct password and fails with wrong or unknown credentials', async () => {
  const ok = await call('POST', '/api/auth/login', { username: 'user1', password: 'a-very-long-password-1' });
  assert.equal(ok.status, 200);
  assert.ok(ok.body.token);
  assert.equal((await call('POST', '/api/auth/login', { username: 'user1', password: 'wrong-wrong-wrong' })).status, 401);
  assert.equal((await call('POST', '/api/auth/login', { username: 'ghost', password: 'wrong-wrong-wrong' })).status, 401);
});

test('protected routes need a valid token', async () => {
  assert.equal((await call('GET', '/api/members/me')).status, 401);
  assert.equal((await call('GET', '/api/members/me', null, 'garbage')).status, 401);
});

test('member A cannot read member B, and gets the same 404 as a missing member', async () => {
  await pool.query("UPDATE members SET status = 'active' WHERE user_id IN (SELECT id FROM users WHERE username IN ('user1','user2'))");
  const a = await call('POST', '/api/auth/login', { username: 'user1', password: 'a-very-long-password-1' });
  const b = await call('POST', '/api/auth/login', { username: 'user2', password: 'a-very-long-password-2' });
  const bMe = await call('GET', '/api/members/me', null, b.body.token);
  const cross = await call('GET', '/api/members/' + bMe.body.id, null, a.body.token);
  const missing = await call('GET', '/api/members/99999', null, a.body.token);
  assert.equal(cross.status, 404);
  assert.equal(missing.status, 404);
  assert.equal((await call('GET', '/api/members', null, a.body.token)).status, 403);
  await pool.query("UPDATE members SET status = 'pending' WHERE user_id IN (SELECT id FROM users WHERE username IN ('user1','user2'))");
});

let chair, treasurer, memberToken, memberId;
test('officers can be created and log in', async () => {
  await createOfficer(pool, { username: 'chair', email: 'chair@example.com', password: 'chairperson-password-1', firstName: 'Cha', lastName: 'Ir', phone: '0700000001', role: 'Chairperson' });
  await createOfficer(pool, { username: 'treas', email: 'treas@example.com', password: 'treasurer-password-1', firstName: 'Tre', lastName: 'As', phone: '0700000002', role: 'Treasurer' });
  chair = (await call('POST', '/api/auth/login', { username: 'chair', password: 'chairperson-password-1' })).body.token;
  treasurer = (await call('POST', '/api/auth/login', { username: 'treas', password: 'treasurer-password-1' })).body.token;
  const m = await call('POST', '/api/auth/login', { username: 'user1', password: 'a-very-long-password-1' });
  memberToken = m.body.token;
  memberId = (await call('GET', '/api/members/me', null, memberToken)).body.id;
  assert.ok(chair && treasurer && memberToken);
});

test('only member administrators can change status, and history is recorded', async () => {
  assert.equal((await call('PATCH', `/api/members/${memberId}/status`, { status: 'active' }, memberToken)).status, 403);
  assert.equal((await call('PATCH', `/api/members/${memberId}/status`, { status: 'active' }, treasurer)).status, 403);
  assert.equal((await call('PATCH', `/api/members/${memberId}/status`, { status: 'bogus' }, chair)).status, 400);
  assert.equal((await call('PATCH', `/api/members/${memberId}/status`, { status: 'active' }, chair)).status, 409); // approving goes through /approve
  assert.equal((await call('POST', `/api/members/${memberId}/approve`, {}, chair)).status, 400); // fee must be confirmed or waived
  const ok = await call('POST', `/api/members/${memberId}/approve`, { feeReceived: true, note: 'Approved at meeting' }, chair);
  assert.equal(ok.status, 200);
  const hist = await call('GET', `/api/members/${memberId}/history`, null, chair);
  assert.equal(hist.body.length, 2);
  assert.equal(hist.body[1].newStatus, 'active');
});

test('contributions: only finance roles record; amounts validated; pending members refused', async () => {
  const pending = (await call('GET', '/api/members/me', null, (await call('POST', '/api/auth/login', { username: 'user2', password: 'a-very-long-password-2' })).body.token)).body.id;
  const body = { memberId, amount: '30', category: 'daily', contributionDate: '2026-12-01', paymentReference: 'QWE123' };
  assert.equal((await call('POST', '/api/contributions', body, memberToken)).status, 403);
  assert.equal((await call('POST', '/api/contributions', { ...body, amount: '-5' }, treasurer)).status, 400);
  { const { category, ...noKind } = body; assert.equal((await call('POST', '/api/contributions', noKind, treasurer)).status, 400); } // the kind must always be stated
  assert.equal((await call('POST', '/api/contributions', { ...body, category: 'pocket money' }, treasurer)).status, 400);
  assert.equal((await call('POST', '/api/contributions', { ...body, amount: '1.234' }, treasurer)).status, 400);
  assert.equal((await call('POST', '/api/contributions', { ...body, memberId: pending }, treasurer)).status, 409);
  const ok = await call('POST', '/api/contributions', body, treasurer);
  assert.equal(ok.status, 201);
  assert.equal(ok.body.amountCents, 3000);
  const dupRef = await call('POST', '/api/contributions', body, treasurer);
  assert.equal(dupRef.status, 409);
});

test('member sees only own contributions; summary shows totals only', async () => {
  const mine = await call('GET', '/api/contributions/me', null, memberToken);
  assert.equal(mine.body.totalCents, 3000);
  const other = await call('POST', '/api/auth/login', { username: 'user2', password: 'a-very-long-password-2' });
  assert.equal((await call('GET', '/api/contributions/me', null, other.body.token)).body.entries.length, 0);
  assert.equal((await call('GET', `/api/contributions/member/${memberId}`, null, memberToken)).status, 403);
  assert.equal((await call('GET', '/api/contributions/summary', null, memberToken)).status, 403);
  const s = await call('GET', '/api/contributions/summary', null, treasurer);
  assert.deepEqual(Object.keys(s.body).sort(), ['entries', 'totalCents']);
});

test('corrections are reversal entries; nothing is edited or deleted; no double reversal', async () => {
  const list = await call('GET', `/api/contributions/member/${memberId}`, null, treasurer);
  const id = list.body[0].id;
  assert.equal((await call('POST', `/api/contributions/${id}/reverse`, {}, treasurer)).status, 400);
  const rev = await call('POST', `/api/contributions/${id}/reverse`, { reason: 'Entered twice' }, treasurer);
  assert.equal(rev.status, 201);
  assert.equal((await call('POST', `/api/contributions/${id}/reverse`, { reason: 'Again' }, treasurer)).status, 409);
  const mine = await call('GET', '/api/contributions/me', null, memberToken);
  assert.equal(mine.body.entries.length, 2);
  assert.equal(mine.body.totalCents, 0);
});

test('sensitive actions are audited', async () => {
  const r = await pool.query('SELECT action FROM audit_logs');
  const actions = new Set(r.rows.map(x => x.action));
  for (const a of ['REGISTER', 'LOGIN', 'LOGIN_FAILED', 'MEMBER_APPROVED', 'CONTRIBUTION_RECORDED', 'CONTRIBUTION_REVERSED']) {
    assert.ok(actions.has(a), 'missing audit action ' + a);
  }
});

test('a deactivated account loses access immediately', async () => {
  await pool.query("UPDATE users SET is_active = false WHERE username = 'user2'");
  const t = (await call('POST', '/api/auth/login', { username: 'user2', password: 'a-very-long-password-2' }));
  assert.equal(t.status, 401);
});

test('unknown API paths return JSON 404 and bad JSON returns 400', async () => {
  assert.equal((await call('GET', '/api/nothing')).status, 404);
  const res = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad' });
  assert.equal(res.status, 400);
});

test('frontend shell and PWA files are served, and the service worker never caches the API', async () => {
  for (const p of ['/', '/app.js', '/style.css', '/manifest.json', '/service-worker.js', '/icon.svg']) {
    assert.equal((await fetch(base + p)).status, 200, p);
  }
  const sw = await (await fetch(base + '/service-worker.js')).text();
  assert.ok(sw.includes("startsWith('/api/')"));
});

test('database connection settings: SSL modes are explicit and sslmode in the URL cannot override them', () => {
  const { buildPoolConfig } = require('../src/db');
  const url = 'postgres://u:p@host:5432/db?sslmode=require';
  assert.equal(buildPoolConfig(url, {}).ssl, undefined);
  assert.deepEqual(buildPoolConfig(url, { DATABASE_SSL: 'require' }).ssl, { rejectUnauthorized: false });
  assert.deepEqual(buildPoolConfig(url, { DATABASE_SSL: 'verify' }).ssl, { rejectUnauthorized: true });
  assert.ok(!buildPoolConfig(url, {}).connectionString.includes('sslmode'));
  assert.throws(() => buildPoolConfig(url, { DATABASE_SSL: 'maybe' }));
  assert.throws(() => buildPoolConfig('', {}));
});

test('active members see the group total (and nothing individual); pending members do not', async () => {
  const active = await call('GET', '/api/contributions/group-total', null, memberToken);
  assert.equal(active.status, 200);
  assert.deepEqual(Object.keys(active.body), ['totalCents']);
  const summary = await call('GET', '/api/contributions/summary', null, treasurer);
  assert.equal(active.body.totalCents, summary.body.totalCents);
  const pendingReg = await call('POST', '/api/auth/register', reg(50));
  assert.equal((await call('GET', '/api/contributions/group-total', null, pendingReg.body.token)).status, 403);
  assert.equal((await call('GET', '/api/contributions/group-total')).status, 401);
  assert.equal((await call('GET', `/api/contributions/member/${memberId}`, null, memberToken)).status, 403);
});

test('calendar dates are returned exactly as entered, whatever the server timezone', async () => {
  const mine = await call('GET', '/api/contributions/me', null, memberToken);
  assert.ok(mine.body.entries.length > 0);
  for (const e of mine.body.entries) assert.match(e.contributionDate, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(mine.body.entries.some(e => e.contributionDate === '2026-12-01'));
});
