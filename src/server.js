const config = require('./config').load();
const { createPool } = require('./db');
const { runMigrations } = require('./migrate');
const { createApp } = require('./app');

(async () => {
  const pool = createPool(config.databaseUrl);
  const applied = await runMigrations(pool);
  if (applied.length) console.log('Applied migrations:', applied.join(', '));
  createApp(pool, config).listen(config.port, () => {
    console.log(`Al-Noor CBO running at http://localhost:${config.port}`);
  });
})().catch(err => { console.error('Startup failed:', err.message); process.exit(1); });
