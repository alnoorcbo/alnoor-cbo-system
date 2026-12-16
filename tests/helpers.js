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

// Registration now requires agreeing to a published constitution. Tests publish a small one directly,
// and registrations that say nothing about it get the agreement added automatically.
let cvId = null;
async function publishConstitution(pool) {
  const u = await pool.query("INSERT INTO users (username, email, password_hash, is_active) VALUES ('seed.uploader','seed@example.invalid','x',FALSE) RETURNING id");
  const r = await pool.query(
    `INSERT INTO constitution_versions (version_label, title, file_name, mime_type, size_bytes, sha256, content, is_current, uploaded_by)
     VALUES ('test', 'Test constitution', 'c.pdf', 'application/pdf', 8, 'x', $1, TRUE, $2) RETURNING id`, [Buffer.from('%PDF-1.4\n'), u.rows[0].id]);
  cvId = r.rows[0].id;
  return cvId;
}
function withAcceptance(path, body) {
  if (path === '/api/auth/register' && body && body.acceptConstitution === undefined && cvId) return { ...body, acceptConstitution: true, constitutionVersionId: cvId };
  return body;
}
module.exports = { makePool, publishConstitution, withAcceptance };
