const test = require('node:test');
const assert = require('node:assert/strict');
const { makePool, publishConstitution, withAcceptance } = require('./helpers');
const { runMigrations } = require('../src/migrate');
const { createApp } = require('../src/app');
const { createOfficer } = require('../scripts/create-admin');

const config = { jwtSecret: 'y'.repeat(40), jwtExpiresIn: '1h', corsOrigin: false };
let pool, server, base;
let phoneSeq = 0;
const PW = n => 'long-enough-password-' + n;

async function call(method, path, body, token) {
  const res = await fetch(base + path, {
    method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(withAcceptance(path, body)) : undefined });
  let json = null; try { json = await res.json(); } catch { /* none */ }
  return { status: res.status, body: json };
}
const login = async n => (await call('POST', '/api/auth/login', { username: n, password: PW(n) })).body.token;
async function newMember(n, chairToken) {
  const r = await call('POST', '/api/auth/register', { username: n, email: n + '@example.com', password: PW(n), firstName: n, lastName: 'T', phoneNumber: '07' + String(10000000 + (++phoneSeq)) });
  const memberId = r.body.memberId;
  if (chairToken) await call('POST', `/api/members/${memberId}/approve`, { feeReceived: true }, chairToken);
  return { memberId, token: r.body.token };
}
const roleOf = async n => (await pool.query('SELECT role FROM users WHERE username = $1', [n])).rows[0].role;

test.before(async () => {
  pool = await makePool();
  await runMigrations(pool);
  await publishConstitution(pool);
  server = createApp(pool, config, { rateLimits: false }).listen(0);
  base = 'http://127.0.0.1:' + server.address().port;
  await createOfficer(pool, { username: 'chair', email: 'chair@example.com', password: PW('chair'), firstName: 'Chair', lastName: 'P', phone: '0700000001', role: 'Chairperson' });
});
test.after(async () => { server.close(); await pool.end(); });

let chair, mT, mS, mD, mE;
test('sole officer can appoint the first other officer (no one else exists to approve); nominating yourself is refused', async () => {
  chair = await login('chair');
  const own = (await call('GET', '/api/members/me', null, chair)).body.id;
  assert.equal((await call('POST', '/api/offices/transfers', { office: 'Treasurer', targetMemberId: own, reason: 'self' }, chair)).status, 403);
  mT = await newMember('treasa', chair); mS = await newMember('secra', chair); mD = await newMember('dave', chair); mE = await newMember('erin', chair);
  const r = await call('POST', '/api/offices/transfers', { office: 'Treasurer', targetMemberId: mT.memberId, reason: 'Elected at AGM' }, chair);
  assert.equal(r.status, 201);
  assert.equal(r.body.status, 'executed');
  assert.equal(await roleOf('treasa'), 'Treasurer');
});

test('ordinary members cannot propose; pending or non-active nominees are refused', async () => {
  const ordinary = await login('dave');
  assert.equal((await call('POST', '/api/offices/transfers', { office: 'Secretary', targetMemberId: mS.memberId, reason: 'x y z' }, ordinary)).status, 403);
  const pending = await newMember('pendy');
  assert.equal((await call('POST', '/api/offices/transfers', { office: 'Secretary', targetMemberId: pending.memberId, reason: 'x y z' }, chair)).status, 409);
});

test('with two officers, one approval from the other officer is needed; proposer cannot approve; duplicates refused', async () => {
  const prop = await call('POST', '/api/offices/transfers', { office: 'Secretary', targetMemberId: mS.memberId, reason: 'Elected at AGM' }, chair);
  assert.equal(prop.status, 201);
  assert.equal(prop.body.status, 'pending');
  assert.equal(prop.body.requiredApprovals, 1);
  assert.equal((await call('POST', '/api/offices/transfers', { office: 'Secretary', targetMemberId: mD.memberId, reason: 'again' }, chair)).status, 409);
  assert.equal((await call('POST', `/api/offices/transfers/${prop.body.id}/decision`, { decision: 'approve' }, chair)).status, 403);
  const treas = await login('treasa');
  const ok = await call('POST', `/api/offices/transfers/${prop.body.id}/decision`, { decision: 'approve' }, treas);
  assert.equal(ok.body.status, 'executed');
  assert.equal(await roleOf('secra'), 'Secretary');
  assert.equal((await call('POST', `/api/offices/transfers/${prop.body.id}/decision`, { decision: 'approve' }, treas)).status, 409);
});

test('final rejection: a transfer that can no longer reach its threshold is rejected, and changes nothing', async () => {
  const treas = await login('treasa');
  const p = await call('POST', '/api/offices/transfers', { office: 'Organizing Secretary', targetMemberId: mE.memberId, reason: 'Proposed by treasurer' }, treas);
  assert.equal(p.body.requiredApprovals, 2);
  const r1 = await call('POST', `/api/offices/transfers/${p.body.id}/decision`, { decision: 'reject' }, chair);
  assert.equal(r1.body.status, 'rejected');
  assert.equal(await roleOf('erin'), 'Ordinary Member');
});

test('chairperson succession: outgoing chair loses access at once, history stays intact, nominee gains it', async () => {
  const treas = await login('treasa');
  // A contribution recorded by the outgoing chairperson must survive the transition.
  await call('POST', '/api/contributions', { memberId: mD.memberId, amount: '30', category: 'monthly', contributionDate: '2026-12-01', paymentReference: 'SUCC1' }, chair);
  const p = await call('POST', '/api/offices/transfers', { office: 'Chairperson', targetMemberId: mD.memberId, reason: 'Chairperson resigned' }, treas);
  assert.equal(p.body.requiredApprovals, 2);
  const secra = await login('secra');
  assert.equal((await call('POST', `/api/offices/transfers/${p.body.id}/decision`, { decision: 'approve' }, secra)).body.status, 'pending');
  const done = await call('POST', `/api/offices/transfers/${p.body.id}/decision`, { decision: 'approve' }, chair);
  assert.equal(done.body.status, 'executed');
  assert.equal(await roleOf('chair'), 'Ordinary Member');
  assert.equal(await roleOf('dave'), 'Chairperson');
  assert.equal((await call('GET', '/api/members', null, chair)).status, 403);
  assert.equal((await call('GET', '/api/members', null, await login('dave'))).status, 200);
  const kept = await pool.query("SELECT COUNT(*) AS n FROM contributions WHERE payment_reference = 'SUCC1'");
  assert.equal(Number(kept.rows[0].n), 1);
  const acts = (await pool.query("SELECT action FROM audit_logs WHERE action LIKE 'OFFICE_TRANSFER%'")).rows.map(x => x.action);
  for (const a of ['OFFICE_TRANSFER_PROPOSED', 'OFFICE_TRANSFER_APPROVE', 'OFFICE_TRANSFER_EXECUTED', 'OFFICE_TRANSFER_REJECTED_FINAL']) assert.ok(acts.includes(a), a);
});

test('offices overview shows current holders', async () => {
  const dave = await login('dave');
  const o = await call('GET', '/api/offices', null, dave);
  assert.equal(o.status, 200);
  const offices = o.body.holders.map(h => h.office).sort();
  assert.deepEqual(offices, ['Chairperson', 'Secretary', 'Treasurer']);
});

test('permissions are configurable, take effect immediately and are audited', async () => {
  const dave = await login('dave');
  const treas = await login('treasa');
  assert.equal((await call('GET', '/api/permissions', null, treas)).status, 403);
  const m = await call('GET', '/api/permissions', null, dave);
  assert.equal(m.status, 200);
  assert.ok(m.body.roles['Treasurer'].includes('contributions.record'));
  assert.equal((await call('PATCH', `/api/members/${mE.memberId}/status`, { status: 'inactive' }, treas)).status, 403);
  const next = [...m.body.roles['Treasurer'], 'members.change_status'];
  assert.equal((await call('PUT', '/api/permissions/Treasurer', { permissions: next }, dave)).status, 200);
  assert.equal((await call('PATCH', `/api/members/${mE.memberId}/status`, { status: 'inactive' }, treas)).status, 200);
  assert.equal((await call('PUT', '/api/permissions/Treasurer', { permissions: ['nonsense'] }, dave)).status, 400);
  assert.equal((await call('PUT', '/api/permissions/Ordinary Member', { permissions: [] }, dave)).status, 400);
  const log = await call('GET', '/api/audit?limit=5', null, dave);
  assert.equal(log.status, 200);
  assert.equal((await call('GET', '/api/audit', null, treas)).status, 403);
});

test('cannot remove the last ability to manage permissions', async () => {
  const dave = await login('dave');
  const m = await call('GET', '/api/permissions', null, dave);
  const without = m.body.roles['Chairperson'].filter(p => p !== 'permissions.manage');
  const r = await call('PUT', '/api/permissions/Chairperson', { permissions: without }, dave);
  assert.equal(r.status, 409);
  const still = await call('GET', '/api/permissions', null, dave);
  assert.equal(still.status, 200);
});

test('/members/me reports the permissions of the role', async () => {
  const me = await call('GET', '/api/members/me', null, await login('dave'));
  assert.ok(me.body.permissions.includes('offices.approve'));
});
