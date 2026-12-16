const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const MIN = 12, MAX = 128;
const RULE = `password must be ${MIN}-${MAX} characters`;
const isValid = pw => typeof pw === 'string' && pw.length >= MIN && pw.length <= MAX;
// bcrypt only reads the first 72 bytes, so hash a fixed-length digest of the password instead.
const prehash = pw => crypto.createHash('sha256').update(pw, 'utf8').digest('base64');
const hashPassword = pw => bcrypt.hash(prehash(pw), 12);
const verifyPassword = (pw, hash) => bcrypt.compare(prehash(pw), hash);

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
function newResetCode() {
  const bytes = crypto.randomBytes(12);
  const chars = [...bytes].map(b => ALPHABET[b % ALPHABET.length]).join('');
  return chars.match(/.{4}/g).join('-');
}
const normalizeCode = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const hashCode = c => crypto.createHash('sha256').update(normalizeCode(c)).digest('hex');

module.exports = { isValid, RULE, hashPassword, verifyPassword, newResetCode, hashCode };
