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
      const r = await pool.query('SELECT id, username, role, is_active, token_version FROM users WHERE id = $1', [payload.sub]);
      const user = r.rows[0];
      if (!user || !user.is_active || (payload.tv || 0) !== user.token_version) return res.status(401).json({ error: 'Account not available.' });
      req.user = { id: user.id, username: user.username, role: user.role };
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

module.exports = { authenticate, requirePermission };
