const fs = require('fs');
const path = require('path');

async function runMigrations(pool, dir = path.join(__dirname, '..', 'migrations')) {
  try {
    await pool.query('SELECT 1 FROM schema_migrations LIMIT 1');
  } catch {
    await pool.query(
      'CREATE TABLE schema_migrations (name VARCHAR(100) PRIMARY KEY, applied_at TIMESTAMP NOT NULL DEFAULT now())'
    );
  }
  const done = new Set((await pool.query('SELECT name FROM schema_migrations')).rows.map(r => r.name));
  const files = fs.readdirSync(dir).filter(f => /^\d+_.+\.sql$/.test(f)).sort();
  const applied = [];
  for (const file of files) {
    if (done.has(file)) continue;
    const sql = fs.readFileSync(path.join(dir, file), 'utf8');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
      await client.query('COMMIT');
      applied.push(file);
    } catch (err) {
      await client.query('ROLLBACK');
      throw new Error(`Migration ${file} failed: ${err.message}`);
    } finally {
      client.release();
    }
  }
  return applied;
}

module.exports = { runMigrations };

if (require.main === module) {
  const config = require('./config');
  require('dotenv').config();
  const { createPool } = require('./db');
  const pool = createPool(process.env.DATABASE_URL);
  runMigrations(pool)
    .then(a => { console.log(a.length ? 'Applied: ' + a.join(', ') : 'Database already up to date.'); return pool.end(); })
    .catch(e => { console.error(e.message); process.exit(1); });
}
