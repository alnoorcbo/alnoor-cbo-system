// Creates .env with a random JWT secret. Usage: node scripts/setup-env.js <postgres-password> [db-name] [db-user] [host] [port]
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const [password, db = 'alnoorcbo', user = 'postgres', host = 'localhost', port = '5432'] = process.argv.slice(2);
const target = path.join(__dirname, '..', '.env');
if (fs.existsSync(target)) { console.log('.env already exists. Leaving it unchanged.'); process.exit(0); }
if (!password) { console.error('Usage: npm run setup -- <postgres-password> [db-name]'); process.exit(1); }

const url = `postgres://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${db}`;
fs.writeFileSync(target, [
  `PORT=3000`,
  `DATABASE_URL=${url}`,
  `JWT_SECRET=${crypto.randomBytes(48).toString('hex')}`,
  `JWT_EXPIRES_IN=8h`,
  ``,
].join('\n'), { mode: 0o600 });
console.log('Created .env. Next: create the database "' + db + '", then run: npm run migrate');
