const jwt = require('jsonwebtoken');

const { hasPermission } = require('./permissions');

function authenticate(pool, config) {
  return async (req, res, next) => {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) return res.status(401).json({ error: 'Authentication required.' });
    let payload;
    try {
      payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
    } catch {
      return res.status(401).json({ error: 'Invalid or expired token.' });
    }
    try {
      // Role and active state always come from the database, never from the token.
      const r = await pool.query(
        `SELECT u.id, u.username, u.role, u.is_active, u.token_version, m.status AS member_status
         FROM users u LEFT JOIN members m ON m.user_id = u.id WHERE u.id = $1`, [payload.sub]);
      const user = r.rows[0];
      if (!user || !user.is_active || user.member_status === 'banned' || (payload.tv || 0) !== user.token_version) return res.status(401).json({ error: 'Account not available.' });
      req.user = { id: user.id, username: user.username, role: user.role, memberStatus: user.member_status || null };
      next();
    } catch (err) {
      next(err);
    }
  };
}

// Authorization is looked up in the database on every request, so a permission change takes effect immediately.
function requirePermission(pool, permission) {
  return async (req, res, next) => {
    try {
      if (!req.user || !(await hasPermission(pool, req.user.role, permission))) {
        return res.status(403).json({ error: 'You do not have permission to do this.' });
      }
      next();
    } catch (err) { next(err); }
  };
}

// Only ACTIVE members may use the system's data. Pending, rejected, suspended, inactive and exited
// members can see their own status, change their password and read the constitution, and nothing else.
function requireActive(req, res, next) {
  if (req.user && req.user.memberStatus === 'active') return next();
  res.status(403).json({ error: 'Your membership is not active.', status: req.user ? req.user.memberStatus : null });
}

module.exports = { authenticate, requirePermission, requireActive };
