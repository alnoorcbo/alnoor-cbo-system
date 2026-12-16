const test = require('node:test');
const assert = require('node:assert/strict');
const { makePool } = require('./helpers');
const { runMigrations } = require('../src/migrate');
const { createApp } = require('../src/app');
const { createOfficer } = require('../scripts/create-admin');

const config = { jwtSecret: 'g'.repeat(40), jwtExpiresIn: '1h', corsOrigin: false };
let pool, server, base, chair, sec;
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from('Constitution of the CBO. '.repeat(40))]);
const PDF2 = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.from('Amended constitution. '.repeat(40))]);
const PW = n => 'long-enough-password-' + n;

async function call(method, path, body, token) {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let json = null; try { json = await res.json(); } catch { /* none */ }
  return { status: res.status, body: json, headers: res.headers };
}
async function upload(token, buf, { title = 'Constitution', label = '2026 edition', name = 'constitution.pdf' } = {}) {
  const res = await fetch(base + '/api/constitution', { method: 'POST', body: buf,
    headers: { 'Content-Type': 'application/octet-stream', 'X-Title': encodeURIComponent(title), 'X-Version-Label': encodeURIComponent(label), 'X-File-Name': encodeURIComponent(name), ...(token ? { Authorization: 'Bearer ' + token } : {}) } });
  let json = null; try { json = await res.json(); } catch { /* none */ }
  return { status: res.status, body: json };
}
let seq = 0;
async function current() { return (await call('GET', '/api/constitution/current')).body.current; }
async function register(n, extra = {}) {
  const c = await current();
  return call('POST', '/api/auth/register', { username: n, email: n + '@example.com', password: PW(n), firstName: n, lastName: 'T',
    phoneNumber: '0711' + String(100000 + (++seq)), acceptConstitution: true, constitutionVersionId: c && c.id, ...extra });
}
const login = (n, p) => call('POST', '/api/auth/login', { username: n, password: p || PW(n) });

test.before(async () => {
  pool = await makePool(); await runMigrations(pool);
  server = createApp(pool, config, { rateLimits: false }).listen(0);
  base = 'http://127.0.0.1:' + server.address().port;
  await createOfficer(pool, { username: 'chair', email: 'chair@example.com', password: PW('chair'), firstName: 'C', lastName: 'P', phone: '0700000001', role: 'Chairperson' });
  await createOfficer(pool, { username: 'treas', email: 'treas@example.com', password: PW('treas'), firstName: 'T', lastName: 'R', phone: '0700000002', role: 'Treasurer' });
  chair = (await login('chair')).body.token;
  sec = (await login('treas')).body.token;
});
test.after(async () => { server.close(); await pool.end(); });

test('registration is closed until a constitution is published', async () => {
  assert.equal((await current()), null);
  assert.equal((await call('GET', '/api/constitution/current/file')).status, 404);
  const r = await call('POST', '/api/auth/register', { username: 'early', email: 'early@example.com', password: PW('early'), firstName: 'E', lastName: 'E', phoneNumber: '0799999999', acceptConstitution: true, constitutionVersionId: 1 });
  assert.equal(r.status, 503);
});

test('only an officer with constitution.manage can publish; files are checked by content, size and type', async () => {
  assert.equal((await upload(null, PDF)).status, 401);
  assert.equal((await upload(sec, PDF)).status, 403); // Treasurer has no constitution.manage
  assert.equal((await upload(chair, Buffer.from('just some text, not a document'))).status, 400);
  assert.equal((await upload(chair, Buffer.alloc(0))).status, 400);
  assert.equal((await upload(chair, PDF, { title: 'x' })).status, 400);
  assert.equal((await upload(chair, Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(11 * 1024 * 1024)]))).status, 413);
  assert.equal(Number((await pool.query('SELECT COUNT(*) AS n FROM constitution_versions')).rows[0].n), 0);
  const ok = await upload(chair, PDF);
  assert.equal(ok.status, 201);
  const cur = await current();
  assert.equal(cur.isCurrent, true);
  assert.equal(cur.mimeType, 'application/pdf');
  assert.equal(cur.sizeBytes, PDF.length);
});

test('anyone can read the current constitution before registering, and gets exactly the published bytes', async () => {
  const res = await fetch(base + '/api/constitution/current/file');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/pdf');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(Buffer.from(await res.arrayBuffer()).equals(PDF));
});

test('a word document is accepted by its content (zip header), and replaced versions are kept', async () => {
  const docx = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('word/document.xml'), Buffer.alloc(200, 7)]);
  assert.equal((await upload(chair, docx, { name: 'c.docx', label: 'draft' })).status, 201);
  assert.equal((await current()).mimeType, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.equal((await upload(chair, PDF, { label: '2026 edition' })).status, 201);
  const list = await call('GET', '/api/constitution', null, chair);
  assert.equal(list.body.length, 3);
  assert.equal(list.body.filter(v => v.isCurrent).length, 1);
  assert.equal((await call('GET', '/api/constitution', null, sec)).status, 403);
});

test('registration needs agreement to the CURRENT version', async () => {
  const c = await current();
  const base_ = { username: 'noagree', email: 'noagree@example.com', password: PW('noagree'), firstName: 'N', lastName: 'A', phoneNumber: '0712000001' };
  assert.equal((await call('POST', '/api/auth/register', base_)).status, 400);
  assert.equal((await call('POST', '/api/auth/register', { ...base_, acceptConstitution: false, constitutionVersionId: c.id })).status, 400);
  assert.equal((await call('POST', '/api/auth/register', { ...base_, acceptConstitution: 'yes', constitutionVersionId: c.id })).status, 400);
  assert.equal((await call('POST', '/api/auth/register', { ...base_, acceptConstitution: true, constitutionVersionId: c.id - 1 })).status, 400);
  assert.equal(Number((await pool.query("SELECT COUNT(*) AS n FROM users WHERE username = 'noagree'")).rows[0].n), 0);
  const ok = await register('alice');
  assert.equal(ok.status, 201);
  const row = await pool.query('SELECT version_id FROM constitution_acceptances a JOIN users u ON u.id = a.user_id WHERE u.username = $1', ['alice']);
  assert.equal(row.rows[0].version_id, c.id);
});

test('a pending applicant sees only their own status; every data route is closed to them', async () => {
  const t = (await login('alice')).body.token;
  const me = await call('GET', '/api/members/me', null, t);
  assert.equal(me.status, 200);
  assert.equal(me.body.status, 'pending');
  assert.equal(me.body.constitution.accepted, true);
  assert.equal(me.headers.get('cache-control'), 'no-store');
  for (const p of ['/api/members', '/api/members/1', '/api/contributions/group-total', '/api/contributions/summary', '/api/offices', '/api/permissions', '/api/audit']) {
    assert.equal((await call('GET', p, null, t)).status, 403, p);
  }
  assert.equal((await call('GET', '/api/contributions/me', null, t)).status, 200);
});

test('approval needs the registration fee confirmed, or waived in writing', async () => {
  const id = (await pool.query("SELECT m.id FROM members m JOIN users u ON u.id = m.user_id WHERE u.username = 'alice'")).rows[0].id;
  assert.equal((await call('POST', `/api/members/${id}/approve`, {}, chair)).status, 400);
  assert.equal((await call('POST', `/api/members/${id}/approve`, { waiveFee: true }, chair)).status, 400);
  assert.equal((await call('POST', `/api/members/${id}/approve`, { waiveFee: true, note: 'x' }, chair)).status, 400);
  assert.equal((await call('POST', `/api/members/${id}/approve`, { feeReceived: true }, sec)).status, 403); // Treasurer cannot approve
  const ok = await call('POST', `/api/members/${id}/approve`, { feeReceived: true, note: 'paid via M-Pesa' }, chair);
  assert.equal(ok.status, 200);
  const m = (await call('GET', '/api/members/' + id, null, chair)).body;
  assert.equal(m.status, 'active');
  assert.equal(m.registrationFeeReceived, true);
  assert.equal((await call('POST', `/api/members/${id}/approve`, { feeReceived: true }, chair)).status, 409);
  const t = (await login('alice')).body.token;
  assert.equal((await call('GET', '/api/contributions/group-total', null, t)).status, 200);

  await register('wendy');
  const w = (await pool.query("SELECT m.id FROM members m JOIN users u ON u.id = m.user_id WHERE u.username = 'wendy'")).rows[0].id;
  assert.equal((await call('POST', `/api/members/${w}/approve`, { waiveFee: true, note: 'Founding member, fee waived by the meeting' }, chair)).status, 200);
  assert.equal((await call('GET', '/api/members/' + w, null, chair)).body.registrationFeeReceived, false);
  const hist = (await call('GET', `/api/members/${w}/history`, null, chair)).body;
  assert.match(hist[hist.length - 1].reason, /fee waived/);
});

test('rejection needs a reason; the applicant sees it, is locked out of data, and can be reconsidered', async () => {
  await register('rob');
  const id = (await pool.query("SELECT m.id FROM members m JOIN users u ON u.id = m.user_id WHERE u.username = 'rob'")).rows[0].id;
  assert.equal((await call('POST', `/api/members/${id}/reject`, {}, chair)).status, 400);
  assert.equal((await call('POST', `/api/members/${id}/reject`, { code: 'bogus' }, chair)).status, 400);
  assert.equal((await call('POST', `/api/members/${id}/reject`, { code: 'other' }, chair)).status, 400);
  assert.equal((await call('POST', `/api/members/${id}/reject`, { code: 'fee_not_paid' }, sec)).status, 403);
  assert.equal((await call('POST', `/api/members/${id}/reject`, { code: 'fee_not_paid', note: 'Pay the fee and re-apply' }, chair)).status, 200);
  const t = (await login('rob')).body.token;
  const me = (await call('GET', '/api/members/me', null, t)).body;
  assert.equal(me.status, 'rejected');
  assert.equal(me.decisionCode, 'fee_not_paid');
  assert.equal((await call('GET', '/api/contributions/group-total', null, t)).status, 403);
  assert.equal((await call('POST', `/api/members/${id}/approve`, { feeReceived: true }, chair)).status, 409); // must be reconsidered first
  assert.equal((await call('PATCH', `/api/members/${id}/status`, { status: 'pending', reason: 'Fee paid' }, chair)).status, 200);
  assert.equal((await call('POST', `/api/members/${id}/approve`, { feeReceived: true }, chair)).status, 200);
});

test('officers cannot be rejected or banned, and nobody can act on their own membership', async () => {
  const own = (await call('GET', '/api/members/me', null, chair)).body.id;
  const treasId = (await pool.query("SELECT m.id FROM members m JOIN users u ON u.id = m.user_id WHERE u.username = 'treas'")).rows[0].id;
  assert.equal((await call('POST', `/api/members/${own}/ban`, { reason: 'trying to ban myself' }, chair)).status, 403);
  assert.equal((await call('POST', `/api/members/${treasId}/ban`, { reason: 'trying to ban an officer' }, chair)).status, 409);
  assert.equal((await call('PATCH', `/api/members/${treasId}/status`, { status: 'suspended' }, chair)).status, 409);
});

test('a ban signs the person out, blocks login, and stops re-registration by email or phone in any format', async () => {
  await register('bad', { phoneNumber: '0722 333 444', email: 'bad@example.com' });
  const id = (await pool.query("SELECT m.id FROM members m JOIN users u ON u.id = m.user_id WHERE u.username = 'bad'")).rows[0].id;
  await call('POST', `/api/members/${id}/approve`, { feeReceived: true }, chair);
  const t = (await login('bad')).body.token;
  assert.equal((await call('GET', '/api/members/me', null, t)).status, 200);
  assert.equal((await call('POST', `/api/members/${id}/ban`, {}, chair)).status, 400); // reason required
  assert.equal((await call('POST', `/api/members/${id}/ban`, { reason: 'Fraud reported to the meeting' }, chair)).status, 200);
  assert.equal((await call('GET', '/api/members/me', null, t)).status, 401); // existing session is dead
  const l = await login('bad');
  assert.equal(l.status, 403);
  assert.equal((await login('bad', 'wrong-password-123')).status, 401); // a stranger learns nothing
  const e = await register('bad2', { email: 'BAD@example.com', phoneNumber: '0733 000 111' });
  assert.equal(e.status, 403);
  const p = await register('bad3', { email: 'other@example.com', phoneNumber: '+254722333444' });
  assert.equal(p.status, 403);
  assert.equal(Number((await pool.query("SELECT COUNT(*) AS n FROM users WHERE username IN ('bad2','bad3')")).rows[0].n), 0);
  // lifting the ban returns them to "pending" for a fresh decision and removes the block
  assert.equal((await call('POST', `/api/members/${id}/unban`, { reason: 'Matter resolved' }, chair)).status, 200);
  const back = await login('bad');
  assert.equal(back.status, 200);
  assert.equal((await call('GET', '/api/members/me', null, back.body.token)).body.status, 'pending');
  assert.equal(Number((await pool.query('SELECT COUNT(*) AS n FROM blocked_identities')).rows[0].n), 0);
});

test('the same phone number cannot be registered twice, whatever its format', async () => {
  const r1 = await register('pp1', { phoneNumber: '0744 555 666' });
  assert.equal(r1.status, 201);
  assert.equal((await register('pp2', { phoneNumber: '+254744555666' })).status, 409);
  assert.equal((await register('pp3', { phoneNumber: '744555666' })).status, 409);
});

test('eight wrong passwords lock the account for a while; success resets the counter', async () => {
  await register('lock1');
  for (let i = 0; i < 7; i++) assert.equal((await login('lock1', 'wrong-password-' + i)).status, 401);
  assert.equal((await login('lock1')).status, 200); // 7 failures then a success resets the count
  for (let i = 0; i < 8; i++) assert.equal((await login('lock1', 'wrong-password-' + i)).status, 401);
  assert.equal((await login('lock1')).status, 429); // even the right password is refused while locked
  await pool.query("UPDATE users SET locked_until = now() - interval '1 minute' WHERE username = 'lock1'");
  assert.equal((await login('lock1')).status, 200);
});

test('publishing a new version asks existing members to agree again; accepting is recorded once', async () => {
  const t = (await login('alice')).body.token;
  assert.equal((await call('GET', '/api/members/me', null, t)).body.constitution.accepted, true);
  assert.equal((await upload(chair, PDF2, { title: 'Constitution', label: 'Amended 2027' })).status, 201);
  const me = (await call('GET', '/api/members/me', null, t)).body;
  assert.equal(me.constitution.accepted, false);
  assert.equal((await call('POST', '/api/constitution/accept', { versionId: me.constitution.id - 1 }, t)).status, 409);
  assert.equal((await call('POST', '/api/constitution/accept', { versionId: me.constitution.id }, t)).status, 200);
  assert.equal((await call('POST', '/api/constitution/accept', { versionId: me.constitution.id }, t)).status, 200);
  assert.equal((await call('GET', '/api/members/me', null, t)).body.constitution.accepted, true);
  const n = await pool.query('SELECT COUNT(*) AS n FROM constitution_acceptances a JOIN users u ON u.id = a.user_id WHERE u.username = $1 AND a.version_id = $2', ['alice', me.constitution.id]);
  assert.equal(Number(n.rows[0].n), 1);
  assert.equal((await call('POST', '/api/constitution/accept', { versionId: me.constitution.id })).status, 401);
  // older versions stay downloadable by the officers who manage the constitution
  const first = (await call('GET', '/api/constitution', null, chair)).body.slice(-1)[0];
  const f = await fetch(base + '/api/constitution/' + first.id + '/file', { headers: { Authorization: 'Bearer ' + chair } });
  assert.equal(f.status, 200);
  assert.equal((await fetch(base + '/api/constitution/' + first.id + '/file', { headers: { Authorization: 'Bearer ' + t } })).status, 403);
});

test('decisions and agreements are in the audit log, without any password or code', async () => {
  const actions = new Set((await pool.query('SELECT action FROM audit_logs')).rows.map(r => r.action));
  for (const a of ['REGISTER', 'MEMBER_APPROVED', 'MEMBER_REJECTED', 'MEMBER_BANNED', 'MEMBER_UNBANNED', 'MEMBER_RECONSIDERED', 'REGISTER_BLOCKED', 'LOGIN_LOCKED', 'LOGIN_BLOCKED_BANNED', 'CONSTITUTION_PUBLISHED', 'CONSTITUTION_ACCEPTED']) {
    assert.ok(actions.has(a), 'missing audit action ' + a);
  }
  const all = JSON.stringify((await pool.query('SELECT details FROM audit_logs')).rows);
  assert.ok(!all.includes('long-enough-password'));
});
