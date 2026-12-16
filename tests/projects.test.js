const test = require('node:test');
const assert = require('node:assert/strict');
const { makePool } = require('./helpers');
const { runMigrations } = require('../src/migrate');
const { createApp } = require('../src/app');
const { createOfficer } = require('../scripts/create-admin');

const config = { jwtSecret: 'p'.repeat(40), jwtExpiresIn: '1h', corsOrigin: false };
let pool, server, base, chair, member, pendingTok;
const PW = n => 'long-enough-password-' + n;
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from('Constitution. '.repeat(40))]);

async function call(method, path, body, token) {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let json = null; try { json = await res.json(); } catch { /* none */ }
  return { status: res.status, body: json };
}
async function upload(token, buf, name = 'constitution') {
  const res = await fetch(base + '/api/constitution', { method: 'POST', body: buf, headers: { 'Content-Type': 'application/octet-stream',
    'X-Title': encodeURIComponent('Constitution'), 'X-Version-Label': encodeURIComponent('v' + Math.random()), 'X-File-Name': encodeURIComponent(name), Authorization: 'Bearer ' + token } });
  let json = null; try { json = await res.json(); } catch { /* none */ }
  return { status: res.status, body: json };
}
const login = n => call('POST', '/api/auth/login', { username: n, password: PW(n) });

test.before(async () => {
  pool = await makePool(); await runMigrations(pool);
  server = createApp(pool, config, { rateLimits: false }).listen(0);
  base = 'http://127.0.0.1:' + server.address().port;
  await createOfficer(pool, { username: 'chair', email: 'chair@example.com', password: PW('chair'), firstName: 'C', lastName: 'P', phone: '0700000001', role: 'Chairperson' });
  chair = (await login('chair')).body.token;
  assert.equal((await upload(chair, PDF)).status, 201);
  const cur = (await call('GET', '/api/constitution/current')).body.current;
  const reg = async (n, phone) => call('POST', '/api/auth/register', { username: n, email: n + '@example.com', password: PW(n), firstName: n, lastName: 'T', phoneNumber: phone, acceptConstitution: true, constitutionVersionId: cur.id });
  await reg('mem', '0711000001');
  const p = await reg('pend', '0711000002');
  pendingTok = p.body.token;
  const list = (await call('GET', '/api/members', null, chair)).body;
  const m = list.find(x => x.firstName === 'mem');
  assert.equal((await call('POST', '/api/members/' + m.id + '/approve', { feeReceived: true }, chair)).status, 200);
  member = (await login('mem')).body.token;
});
test.after(async () => { server.close(); await pool.end(); });

test('constitution upload accepts Word .docx and old .doc, rejects other files', async () => {
  const docx = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('word/document.xml body')]);
  const doc = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.from('legacy word body')]);
  const otherZip = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('xl/workbook.xml')]);
  assert.equal((await upload(chair, docx, 'cbo')).status, 201);
  const cur = (await call('GET', '/api/constitution/current')).body.current;
  assert.equal(cur.mimeType, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.match(cur.fileName, /\.docx$/);
  assert.equal((await upload(chair, doc, 'old')).status, 201);
  assert.equal((await call('GET', '/api/constitution/current')).body.current.mimeType, 'application/msword');
  assert.equal((await upload(chair, otherZip)).status, 400);
  assert.equal((await upload(chair, Buffer.from('MZ not a document'))).status, 400);
  assert.equal((await upload(member, docx)).status, 403);
  // Publishing a new version asks everyone to agree again; accept so later tests are unaffected.
  const c = (await call('GET', '/api/constitution/current')).body.current;
  assert.equal((await call('POST', '/api/constitution/accept', { versionId: c.id }, member)).status, 200);
});

test('anyone logged-in and active can read projects; pending applicants cannot', async () => {
  assert.equal((await call('GET', '/api/projects')).status, 401);
  assert.equal((await call('GET', '/api/projects', null, pendingTok)).status, 403);
  const r = await call('GET', '/api/projects', null, member);
  assert.equal(r.status, 200); assert.deepEqual(r.body, []);
});

test('only people with projects.manage can publish; input is validated', async () => {
  const good = { title: 'Borehole for the community', description: 'Drill and equip a borehole.', status: 'proposed', location: 'Komorock North', startDate: '2026-12-01', endDate: '2027-03-31', budget: '250000.50' };
  assert.equal((await call('POST', '/api/projects', good, member)).status, 403);
  assert.equal((await call('POST', '/api/projects', good)).status, 401);
  for (const bad of [{ ...good, title: 'ab' }, { ...good, status: 'secret' }, { ...good, endDate: '2026-11-30' }, { ...good, budget: '-5' }, { ...good, startDate: '2026-13-40' }]) {
    assert.equal((await call('POST', '/api/projects', bad, chair)).status, 400, JSON.stringify(bad));
  }
  const ok = await call('POST', '/api/projects', good, chair);
  assert.equal(ok.status, 201);
  const p = (await call('GET', '/api/projects/' + ok.body.id, null, member)).body.project;
  assert.equal(p.title, good.title);
  assert.equal(p.startDate, '2026-12-01'); // a calendar date never shifts with the server's timezone
  assert.equal(p.endDate, '2027-03-31');
  assert.equal(Number(p.budgetCents), 25000050);
});

test('a project moves through stages, gets progress updates, and is never deleted', async () => {
  const id = (await call('POST', '/api/projects', { title: 'Tree planting day', status: 'upcoming' }, chair)).body.id;
  assert.equal((await call('PATCH', '/api/projects/' + id, { status: 'current' }, member)).status, 403);
  assert.equal((await call('PATCH', '/api/projects/' + id, { status: 'current', location: 'Njiru' }, chair)).status, 200);
  assert.equal((await call('PATCH', '/api/projects/' + id, { status: 'nonsense' }, chair)).status, 400);
  assert.equal((await call('PATCH', '/api/projects/' + id, {}, chair)).status, 400);
  assert.equal((await call('PATCH', '/api/projects/99999', { status: 'current' }, chair)).status, 404);
  assert.equal((await call('POST', '/api/projects/' + id + '/updates', { note: 'Seedlings delivered.' }, member)).status, 403);
  assert.equal((await call('POST', '/api/projects/' + id + '/updates', { note: 'x' }, chair)).status, 400);
  assert.equal((await call('POST', '/api/projects/' + id + '/updates', { note: 'Seedlings delivered.' }, chair)).status, 201);
  const d = (await call('GET', '/api/projects/' + id, null, member)).body;
  assert.equal(d.project.status, 'current'); assert.equal(d.project.location, 'Njiru');
  assert.equal(d.updates.length, 1); assert.equal(d.updates[0].postedBy, 'chair');
  assert.equal((await call('PATCH', '/api/projects/' + id, { status: 'cancelled' }, chair)).status, 200);
  assert.equal((await call('DELETE', '/api/projects/' + id, null, chair)).status, 404);
  assert.equal((await call('GET', '/api/projects/' + id, null, member)).body.project.status, 'cancelled');
  const log = (await call('GET', '/api/audit', null, chair)).body.map(a => a.action);
  for (const a of ['PROJECT_CREATED', 'PROJECT_UPDATED', 'PROJECT_UPDATE_POSTED']) assert.ok(log.includes(a), a);
});

test('the permission can be taken away from a role', async () => {
  await pool.query("DELETE FROM role_permissions WHERE role = 'Treasurer' AND permission = 'projects.manage'");
  await createOfficer(pool, { username: 'treas', email: 'treas@example.com', password: PW('treas'), firstName: 'T', lastName: 'R', phone: '0700000002', role: 'Treasurer' });
  const t = (await login('treas')).body.token;
  assert.equal((await call('POST', '/api/projects', { title: 'Not allowed' }, t)).status, 403);
});

test('the member list tells officers each member\'s role, so the appointment form can offer only eligible members', async () => {
  const list = (await call('GET', '/api/members?status=active', null, chair)).body;
  const m = list.find(x => x.firstName === 'mem');
  assert.equal(m.role, 'Ordinary Member');
  assert.ok(list.some(x => x.role === 'Chairperson'));
  assert.equal((await call('GET', '/api/members', null, member)).status, 403);
});
