const express = require('express');
const { requirePermission } = require('../middleware');

module.exports = function auditRoutes(pool) {
  const router = express.Router();
  router.get('/', requirePermission(pool, 'audit.view'), async (req, res, next) => {
    try {
      const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 500);
      const r = await pool.query(
        `SELECT a.id, a.action, a.target_type AS "targetType", a.target_id AS "targetId", a.details, a.created_at AS "createdAt", u.username AS actor
         FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id ORDER BY a.id DESC LIMIT $1`, [limit]);
      res.json(r.rows);
    } catch (err) { next(err); }
  });
  return router;
};
