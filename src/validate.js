const ROLES = ['Chairperson', 'Assistant Chairperson', 'Secretary', 'Treasurer', 'Organizing Secretary', 'Ordinary Member'];
const STATUSES = ['pending', 'active', 'inactive', 'suspended', 'exited'];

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

module.exports = { ROLES, STATUSES, str, isDate, toCents };
