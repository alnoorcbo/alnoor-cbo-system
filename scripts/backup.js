// Makes a compressed database backup file in ./backups using pg_dump.
// Usage: npm run backup        (needs pg_dump installed; set PGDUMP to its full path if it is not on PATH)
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL is not set.'); process.exit(1); }
const dir = path.join(__dirname, '..', 'backups');
fs.mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const file = path.join(dir, `alnoor-cbo-${stamp}.dump`);
const r = spawnSync(process.env.PGDUMP || 'pg_dump', ['--format=custom', '--no-owner', '--no-privileges', '--file', file, url.replace(/([?&])sslmode=[^&]*&?/, '$1')], {
  stdio: 'inherit', env: { ...process.env, PGSSLMODE: process.env.DATABASE_SSL ? 'require' : 'prefer' } });
if (r.error || r.status !== 0) { console.error('Backup failed.', r.error ? r.error.message : ''); process.exit(1); }
console.log('Backup written:', file, `(${(fs.statSync(file).size / 1024).toFixed(0)} KB)`);
console.log('Keep a copy somewhere other than this computer. Restore steps: docs/HANDOVER.md');
