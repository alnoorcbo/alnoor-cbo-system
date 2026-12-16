const express = require('express');
const { audit } = require('../audit');
const { requirePermission } = require('../middleware');
const { PERMISSIONS, OFFICE_ROLES } = require('../permissions');

module.exports = function permissionRoutes(pool) {
  const router = express.Router();

  router.get('/', requirePermission(pool, 'permissions.manage'), async (req, res, next) => {
    try {
      const r = await pool.query('SELECT role, permission FROM role_permissions ORDER BY role, permission');
      const roles = {};
      for (const role of OFFICE_ROLES) roles[role] = [];
      for (const row of r.rows) if (roles[row.role]) roles[row.role].push(row.permission);
      res.json({ permissions: Object.entries(PERMISSIONS).map(([key, description]) => ({ key, description })), roles });
    } catch (err) { next(err); }
  });

  router.put('/:role', requirePermission(pool, 'permissions.manage'), async (req, res, next) => {
    const role = req.params.role;
    const list = req.body && req.body.permissions;
    if (!OFFICE_ROLES.includes(role)) return res.status(400).json({ error: 'Only officer roles can be configured.' });
    if (!Array.isArray(list) || list.some(p => !(p in PERMISSIONS))) return res.status(400).json({ error: 'permissions must be a list of known permission keys.' });
    const wanted = [...new Set(list)];
    try {
      // Lock-out guard, checked before anything changes: someone active must always be able to manage permissions.
      if (!wanted.includes('permissions.manage')) {
        const g = await pool.query(
          `SELECT COUNT(*) AS n FROM users u JOIN role_permissions rp ON rp.role = u.role AND rp.permission = 'permissions.manage'
           WHERE u.is_active = true AND u.role <> $1`, [role]);
        if (Number(g.rows[0].n) === 0) return res.status(409).json({ error: 'That change would leave nobody able to manage permissions.' });
      }
    } catch (err) { return next(err); }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const before = (await client.query('SELECT permission FROM role_permissions WHERE role = $1 ORDER BY permission', [role])).rows.map(x => x.permission);
      await client.query('DELETE FROM role_permissions WHERE role = $1', [role]);
      for (const p of wanted) await client.query('INSERT INTO role_permissions (role, permission) VALUES ($1,$2)', [role, p]);
      await audit(client, req.user.id, 'PERMISSIONS_CHANGED', 'role', null, { role, before, after: wanted.sort() });
      await client.query('COMMIT');
      res.json({ role, permissions: wanted.sort() });
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch { /* ignore */ }
      next(err);
    } finally { client.release(); }
  });

  return router;
};
