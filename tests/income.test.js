const test = require('node:test');
const assert = require('node:assert/strict');
const { makePool } = require('./helpers');
const { runMigrations } = require('../src/migrate');
const { createApp } = require('../src/app');
const { createOfficer } = require('../scripts/create-admin');

const config = { jwtSecret: 'i'.repeat(40), jwtExpiresIn: '1h', corsOrigin: false };
let pool, server, base, chair, treas, sec, mem, mem2, memId, mem2Id, projectId;
const PW = n => 'long-enough-password-' + n;
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from('Constitution. '.repeat(40))]);

async function call(method, path, body, token) {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let json = null; try { json = await res.json(); } catch { /* none */ }
  return { status: res.status, body: json };
}
const login = n => call('POST', '/api/auth/login', { username: n, password: PW(n) });
const D = '2026-12-10';

test.before(async () => {
  pool = await makePool(); await runMigrations(pool);
  server = createApp(pool, config, { rateLimits: false }).listen(0);
  base = 'http://127.0.0.1:' + server.address().port;
  let ph = 700000000;
  for (const [u, role] of [['chair', 'Chairperson'], ['treas', 'Treasurer'], ['secr', 'Secretary']]) {
    await createOfficer(pool, { username: u, email: u + '@example.com', password: PW(u), firstName: u, lastName: 'X', phone: '0' + (++ph), role });
  }
  chair = (await login('chair')).body.token; treas = (await login('treas')).body.token; sec = (await login('secr')).body.token;
  const up = await fetch(base + '/api/constitution', { method: 'POST', body: PDF, headers: { 'Content-Type': 'application/octet-stream', 'X-Title': 'Our constitution', 'X-Version-Label': 'v1', 'X-File-Name': 'c.pdf', Authorization: 'Bearer ' + chair } });
  assert.equal(up.status, 201);
  const cur = (await call('GET', '/api/constitution/current')).body.current;
  for (const [n, phone] of [['mem', '0711000001'], ['mem2', '0711000002']]) {
    await call('POST', '/api/auth/register', { username: n, email: n + '@example.com', password: PW(n), firstName: n, lastName: 'T', phoneNumber: phone, acceptConstitution: true, constitutionVersionId: cur.id });
  }
  const list = (await call('GET', '/api/members', null, chair)).body;
  memId = list.find(x => x.firstName === 'mem').id; mem2Id = list.find(x => x.firstName === 'mem2').id;
  for (const id of [memId, mem2Id]) assert.equal((await call('POST', '/api/members/' + id + '/approve', { feeReceived: true }, chair)).status, 200);
  mem = (await login('mem')).body.token; mem2 = (await login('mem2')).body.token;
  projectId = (await call('POST', '/api/projects', { title: 'Poultry project', status: 'current' }, chair)).body.id;
});
test.after(async () => { server.close(); await pool.end(); });

test('each kind of income needs the details that make it traceable', async () => {
  const base_ = { amount: '1000', incomeDate: D };
  const bad = [
    { ...base_, sourceType: 'fine' },                                  // a fine must name a member
    { ...base_, sourceType: 'donation', purpose: 'education' },        // donor needed
    { ...base_, sourceType: 'grant', purpose: 'charity' },             // grantor needed
    { ...base_, sourceType: 'donation', sourceName: 'D' },             // purpose needed
    { ...base_, sourceType: 'grant', sourceName: 'G' },                // purpose needed
    { ...base_, sourceType: 'donation', sourceName: 'D', purpose: 'holiday' }, // unknown purpose
    { ...base_, sourceType: 'donation', sourceName: 'D', purpose: 'other' },   // 'other' must be explained
    { ...base_, sourceType: 'fine', memberId: memId, purpose: 'charity' },     // purpose is for donations and grants only
    { ...base_, sourceType: 'project_income' },                        // project needed
    { ...base_, sourceType: 'asset_income' },                          // asset needed
    { ...base_, sourceType: 'other' },                                 // note needed
    { ...base_, sourceType: 'bribe', sourceName: 'x' },                // unknown kind
    { amount: '-5', incomeDate: D, sourceType: 'grant', sourceName: 'G', purpose: 'health' },
    { amount: '10', incomeDate: '2026-02-30', sourceType: 'grant', sourceName: 'G', purpose: 'health' },
  ];
  for (const b of bad) assert.equal((await call('POST', '/api/income', b, treas)).status, 400, JSON.stringify(b));
  const good = [
    { ...base_, sourceType: 'fine', memberId: memId, notes: 'Late to meeting' },
    { ...base_, sourceType: 'donation', sourceName: 'Well-wisher', purpose: 'education' },
    { ...base_, sourceType: 'donation', memberId: mem2Id, purpose: 'community_uplift' },
    { ...base_, sourceType: 'grant', sourceName: 'County Youth Fund', purpose: 'education', amount: '50000', reference: 'GR-1' },
    { ...base_, sourceType: 'project_income', projectId, amount: '2500.50' },
    { ...base_, sourceType: 'asset_income', sourceName: 'Rental plot', amount: '8000' },
    { ...base_, sourceType: 'other', notes: 'Sale of old chairs', amount: '700' },
  ];
  for (const g of good) { const r = await call('POST', '/api/income', g, treas); assert.equal(r.status, 201, JSON.stringify(g) + ' => ' + JSON.stringify(r.body)); }
  assert.equal((await call('POST', '/api/income', { ...base_, sourceType: 'grant', sourceName: 'G', purpose: 'health', reference: 'GR-1' }, treas)).status, 409); // same reference twice
  assert.equal((await call('POST', '/api/income', { ...base_, sourceType: 'project_income', projectId: 99999 }, treas)).status, 404);
  assert.equal((await call('POST', '/api/income', { ...base_, sourceType: 'fine', memberId: 99999 }, treas)).status, 404);
});

test('only authorised roles can record or view; members see only their own entries', async () => {
  const entry = { amount: '300', incomeDate: D, sourceType: 'donation', sourceName: 'Anon', purpose: 'charity' };
  assert.equal((await call('POST', '/api/income', entry)).status, 401);
  assert.equal((await call('POST', '/api/income', entry, mem)).status, 403);
  assert.equal((await call('POST', '/api/income', entry, sec)).status, 403);      // Secretary may view, not record
  assert.equal((await call('GET', '/api/income', null, sec)).status, 200);
  assert.equal((await call('GET', '/api/income/summary', null, sec)).status, 200);
  assert.equal((await call('GET', '/api/income', null, mem)).status, 403);
  assert.equal((await call('GET', '/api/income/summary', null, mem)).status, 403);
  const mine = (await call('GET', '/api/income/me', null, mem)).body;               // the fine
  assert.equal(mine.length, 1); assert.equal(mine[0].sourceType, 'fine'); assert.equal(mine[0].incomeDate, D);
  const theirs = (await call('GET', '/api/income/me', null, mem2)).body;            // the donation
  assert.equal(theirs.length, 1); assert.equal(theirs[0].sourceType, 'donation');
  assert.equal(theirs[0].purpose, 'community_uplift');
});

test('summary adds up by kind and together with contributions', async () => {
  await call('POST', '/api/contributions', { memberId: memId, amount: '100', category: 'weekly', contributionDate: D }, treas);
  const s = (await call('GET', '/api/income/summary', null, treas)).body;
  assert.equal(s.byType.grant.totalCents, 5000000);
  assert.equal(s.byType.project_income.totalCents, 250050);
  assert.equal(s.byType.fine.totalCents, 100000);
  assert.equal(s.byType.donation.totalCents, 200000);
  assert.equal(s.byPurpose.education, 5100000);        // grant 50000 + donation 1000
  assert.equal(s.byPurpose.community_uplift, 100000);
  assert.equal(s.contributionsCents, 10000);
  assert.equal(s.otherIncomeCents, Object.values(s.byType).reduce((a, x) => a + x.totalCents, 0));
  assert.equal(s.allIncomeCents, s.otherIncomeCents + 10000);
});

test('mistakes are reversed, never edited or deleted', async () => {
  const all = (await call('GET', '/api/income?type=grant', null, treas)).body;
  const id = all[0].id;
  assert.equal((await call('POST', '/api/income/' + id + '/reverse', { reason: 'Wrong amount' }, sec)).status, 403);
  assert.equal((await call('POST', '/api/income/' + id + '/reverse', { reason: 'x' }, treas)).status, 400);
  assert.equal((await call('POST', '/api/income/' + id + '/reverse', { reason: 'Entered twice by mistake' }, treas)).status, 201);
  assert.equal((await call('POST', '/api/income/' + id + '/reverse', { reason: 'Again' }, treas)).status, 409);
  const s = (await call('GET', '/api/income/summary', null, treas)).body;
  assert.equal(s.byType.grant.totalCents, 0);
  assert.equal((await call('DELETE', '/api/income/' + id, null, treas)).status, 404);
  assert.equal((await call('PATCH', '/api/income/' + id, { amount: '1' }, treas)).status, 404);
  const rev = (await call('GET', '/api/income?type=grant', null, treas)).body.find(x => x.entryType === 'reversal');
  assert.equal(rev.reversesId, id);
  const log = (await call('GET', '/api/audit', null, chair)).body.map(a => a.action);
  assert.ok(log.includes('INCOME_RECORDED') && log.includes('INCOME_REVERSED'));
});
