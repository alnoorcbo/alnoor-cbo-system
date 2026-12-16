require('dotenv').config();

function load(env = process.env) {
  const secret = env.JWT_SECRET || '';
  if (secret.length < 32) {
    throw new Error('JWT_SECRET must be set and at least 32 characters. Run: npm run setup');
  }
  return {
    port: parseInt(env.PORT || '3000', 10),
    jwtSecret: secret,
    jwtExpiresIn: env.JWT_EXPIRES_IN || '8h',
    databaseUrl: env.DATABASE_URL || '',
    corsOrigin: env.CORS_ORIGIN || false,
    trustProxy: env.TRUST_PROXY ? parseInt(env.TRUST_PROXY, 10) : false,
  };
}

module.exports = { load };
