// Creates the dedicated database `alnoor_cbo` and its own limited login `alnoor_app`, then writes .env.
// Usage: npm run provision -- <postgres-superuser-password> [host] [port]
// Safe to re-run: it keeps the existing JWT secret and backs up any existing .env.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Client } = require('pg');

const DB = 'alnoor_cbo';
const APP_USER = 'alnoor_app';
const [superPassword, host = 'localhost', port = '5432'] = process.argv.slice(2);

async function main() {
  if (superPassword === undefined) throw new Error('Usage: npm run provision -- <postgres-superuser-password> [host] [port]');
  const admin = new Client({ host, port: Number(port), user: 'postgres', password: superPassword, database: 'postgres' });
  await admin.connect();
  const appPassword = crypto.randomBytes(24).toString('hex'); // hex only: safe to embed in SQL and URLs
  const role = await admin.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [APP_USER]);
  // NOSUPERUSER NOCREATEDB NOCREATEROLE: the application login can do nothing outside its own database.
  await admin.query(`${role.rows.length ? 'ALTER' : 'CREATE'} ROLE ${APP_USER} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '${appPassword}'`);
  const db = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [DB]);
  if (!db.rows.length) await admin.query(`CREATE DATABASE ${DB} OWNER ${APP_USER}`);
  await admin.query(`REVOKE ALL ON DATABASE ${DB} FROM PUBLIC`);
  await admin.query(`GRANT ALL ON DATABASE ${DB} TO ${APP_USER}`);
  await admin.end();

  const target = path.join(__dirname, '..', '.env');
  let jwt = crypto.randomBytes(48).toString('hex');
  if (fs.existsSync(target)) {
    const old = fs.readFileSync(target, 'utf8');
    const m = old.match(/^JWT_SECRET=(.+)$/m);
    if (m) jwt = m[1].trim();
    fs.copyFileSync(target, target + '.bak-' + new Date().toISOString().replace(/[:.]/g, '-'));
  }
  fs.writeFileSync(target, [
    'PORT=3000',
    `DATABASE_URL=postgres://${APP_USER}:${appPassword}@${host}:${port}/${DB}`,
    `JWT_SECRET=${jwt}`,
    'JWT_EXPIRES_IN=8h', '',
  ].join('\n'), { mode: 0o600 });
  console.log(`Database "${DB}" and login "${APP_USER}" are ready. .env updated.`);
  console.log('Next: npm run migrate, then npm run create-admin, then npm start.');
}
main().catch(e => { console.error('Provisioning failed:', e.message); process.exit(1); });
