require('../src/db'); // registers the DATE type parser used by the app
// Test database: real PostgreSQL when TEST_DATABASE_URL is set, otherwise the in-memory emulator.
async function makePool() {
  if (process.env.TEST_DATABASE_URL) {
    const { Pool } = require('pg');
    const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    return pool;
  }
  const { newDb } = require('pg-mem');
  const { Pool } = newDb().adapters.createPg();
  return new Pool();
}
module.exports = { makePool };
