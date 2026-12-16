const ROLES = ['Chairperson', 'Assistant Chairperson', 'Secretary', 'Treasurer', 'Organizing Secretary', 'Ordinary Member'];
const STATUSES = ['pending', 'active', 'inactive', 'suspended', 'exited', 'rejected', 'banned'];
const REJECT_CODES = { fee_not_paid: 'Registration fee not paid', not_a_member: 'Not recognised as one of our members', other: 'Other reason' };

function str(v, { min = 1, max = 255 } = {}) {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t.length >= min && t.length <= max ? t : null;
}

function isDate(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(v + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

// Parses an amount in shillings (max 2 decimals) into integer cents. Returns null if invalid.
function toCents(v) {
  const s = typeof v === 'number' ? String(v) : v;
  if (typeof s !== 'string' || !/^\d{1,9}(\.\d{1,2})?$/.test(s.trim())) return null;
  const cents = Math.round(parseFloat(s) * 100);
  return cents > 0 ? cents : null;
}

// A calendar date must never be shifted by the server's timezone. The database driver is set to return DATE
// columns as 'YYYY-MM-DD' text; this keeps the same guarantee if a driver (e.g. the test emulator) hands back a Date at UTC midnight.
function dateOnly(v) {
  if (!(v instanceof Date)) return v;
  const p = n => String(n).padStart(2, '0');
  return `${v.getUTCFullYear()}-${p(v.getUTCMonth() + 1)}-${p(v.getUTCDate())}`;
}
function withDates(row) {
  if (!row) return row;
  const out = { ...row };
  if (out.contributionDate !== undefined) out.contributionDate = dateOnly(out.contributionDate);
  if (out.dateOfBirth !== undefined) out.dateOfBirth = dateOnly(out.dateOfBirth);
  if (out.startDate !== undefined) out.startDate = dateOnly(out.startDate);
  if (out.endDate !== undefined) out.endDate = dateOnly(out.endDate);
  return out;
}

// Phone numbers are compared in one form so 0712 345 678, +254712345678 and 712345678 are the same number.
function normPhone(v) {
  let d = String(v || '').replace(/\D/g, '');
  if (d.startsWith('254')) return d;
  if (d.startsWith('0')) d = d.slice(1);
  return d.length === 9 ? '254' + d : d;
}

module.exports = { ROLES, STATUSES, REJECT_CODES, normPhone, str, isDate, toCents, dateOnly, withDates };
