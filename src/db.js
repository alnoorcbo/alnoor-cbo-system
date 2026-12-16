const { Pool, types } = require('pg');

// A DATE column is a calendar day, not a moment in time. Return it as 'YYYY-MM-DD' text so that no timezone
// (e.g. Kenya, UTC+3) can shift it to the previous day.
types.setTypeParser(1082, v => v);

// DATABASE_SSL: "require" = encrypted connection (hosted databases such as Supabase);
//               "verify"  = encrypted and the server certificate is verified;
//               unset     = plain connection (local development).
function buildPoolConfig(databaseUrl, env = process.env) {
  if (!databaseUrl) throw new Error('DATABASE_URL is not set. Run: npm run setup');
  const mode = String(env.DATABASE_SSL || '').toLowerCase();
  const cfg = { connectionString: databaseUrl.replace(/([?&])sslmode=[^&]*&?/, '$1').replace(/[?&]$/, ''), max: parseInt(env.DATABASE_POOL_MAX || '5', 10) };
  if (mode === 'require') cfg.ssl = { rejectUnauthorized: false };
  else if (mode === 'verify') cfg.ssl = { rejectUnauthorized: true };
  else if (mode) throw new Error('DATABASE_SSL must be "require", "verify" or empty.');
  return cfg;
}

function createPool(databaseUrl, env = process.env) {
  return new Pool(buildPoolConfig(databaseUrl, env));
}

module.exports = { createPool, buildPoolConfig };
