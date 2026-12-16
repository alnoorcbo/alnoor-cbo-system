const express = require('express');
const { audit } = require('../audit');
const { str, isDate, toCents, withDates } = require('../validate');
const { requirePermission } = require('../middleware');

const PROJECT_STATUSES = ['proposed', 'upcoming', 'current', 'completed', 'cancelled'];
const COLS = `p.id, p.title, p.description, p.status, p.location, p.start_date AS "startDate", p.end_date AS "endDate",
  p.budget_cents AS "budgetCents", p.created_at AS "createdAt", p.updated_at AS "updatedAt"`;

// Reads the fields an officer may send. Returns { values, errors }; only fields that were sent are included.
function readFields(b, { creating }) {
  const values = {}; const errors = [];
  const has = k => Object.prototype.hasOwnProperty.call(b, k);
  if (creating || has('title')) {
    const t = str(b.title, { min: 3, max: 160 });
    if (!t) errors.push('title must be 3-160 characters'); else values.title = t;
  }
  if (has('description')) {
    if (b.description === null || b.description === '') values.description = null;
    else if (typeof b.description === 'string' && b.description.trim().length <= 4000) values.description = b.description.trim();
    else errors.push('description must be at most 4000 characters');
  }
  if (has('status')) {
    if (!PROJECT_STATUSES.includes(b.status)) errors.push('status must be one of: ' + PROJECT_STATUSES.join(', ')); else values.status = b.status;
  }
  if (has('location')) {
    if (b.location === null || b.location === '') values.location = null;
    else { const l = str(b.location, { max: 160 }); if (!l) errors.push('location is too long'); else values.location = l; }
  }
  for (const [k, col] of [['startDate', 'start_date'], ['endDate', 'end_date']]) {
    if (has(k)) {
      if (b[k] === null || b[k] === '') values[col] = null;
      else if (!isDate(b[k])) errors.push(k + ' must be YYYY-MM-DD'); else values[col] = b[k];
    }
  }
  if (has('budget')) {
    if (b.budget === null || b.budget === '') values.budget_cents = null;
    else { const c = toCents(b.budget); if (c === null) errors.push('budget must be an amount in shillings, for example 25000'); else values.budget_cents = c; }
  }
  return { values, errors };
}

module.exports = function projectRoutes(pool) {
  const router = express.Router();
  const manage = requirePermission(pool, 'projects.manage');

  // Every active member can read the projects.
  router.get('/', async (req, res, next) => {
    try {
      const r = await pool.query(`SELECT ${COLS} FROM projects p ORDER BY p.id DESC`);
      res.json(r.rows.map(withDates));
    } catch (err) { next(err); }
  });

  router.get('/:id', async (req, res, next) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid id.' });
      const p = await pool.query(`SELECT ${COLS} FROM projects p WHERE p.id = $1`, [id]);
      if (!p.rows[0]) return res.status(404).json({ error: 'Project not found.' });
      const u = await pool.query(
        `SELECT pu.id, pu.note, pu.created_at AS "createdAt", us.username AS "postedBy"
         FROM project_updates pu JOIN users us ON us.id = pu.posted_by WHERE pu.project_id = $1 ORDER BY pu.id DESC`, [id]);
      res.json({ project: withDates(p.rows[0]), updates: u.rows });
    } catch (err) { next(err); }
  });

  router.post('/', manage, async (req, res, next) => {
    try {
      const { values, errors } = readFields(req.body || {}, { creating: true });
      if (values.start_date && values.end_date && values.end_date < values.start_date) errors.push('endDate cannot be before startDate');
      if (errors.length) return res.status(400).json({ error: 'Invalid project.', details: errors });
      const r = await pool.query(
        `INSERT INTO projects (title, description, status, location, start_date, end_date, budget_cents, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [values.title, values.description || null, values.status || 'proposed', values.location || null,
         values.start_date || null, values.end_date || null, values.budget_cents || null, req.user.id]);
      await audit(pool, req.user.id, 'PROJECT_CREATED', 'project', r.rows[0].id, { title: values.title, status: values.status || 'proposed' });
      res.status(201).json({ id: r.rows[0].id });
    } catch (err) { next(err); }
  });

  // Projects are never deleted. A project that will not go ahead is marked "cancelled" and stays on record.
  router.patch('/:id', manage, async (req, res, next) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid id.' });
      const cur = await pool.query('SELECT status, start_date, end_date FROM projects WHERE id = $1', [id]);
      if (!cur.rows[0]) return res.status(404).json({ error: 'Project not found.' });
      const { values, errors } = readFields(req.body || {}, { creating: false });
      if (!Object.keys(values).length && !errors.length) errors.push('nothing to change');
      const toStr = v => (v instanceof Date ? v.toISOString().slice(0, 10) : v);
      const s = 'start_date' in values ? values.start_date : toStr(cur.rows[0].start_date);
      const e = 'end_date' in values ? values.end_date : toStr(cur.rows[0].end_date);
      if (s && e && e < s) errors.push('endDate cannot be before startDate');
      if (errors.length) return res.status(400).json({ error: 'Invalid project.', details: errors });
      const cols = Object.keys(values);
      const sets = cols.map((c, i) => `${c} = $${i + 1}`).concat('updated_at = now()');
      await pool.query(`UPDATE projects SET ${sets.join(', ')} WHERE id = $${cols.length + 1}`, [...cols.map(c => values[c]), id]);
      await audit(pool, req.user.id, 'PROJECT_UPDATED', 'project', id, { changed: cols, oldStatus: cur.rows[0].status, newStatus: values.status || cur.rows[0].status });
      res.json({ ok: true });
    } catch (err) { next(err); }
  });

  // A dated progress note that every member can read.
  router.post('/:id/updates', manage, async (req, res, next) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid id.' });
      const note = str(req.body && req.body.note, { min: 3, max: 2000 });
      if (!note) return res.status(400).json({ error: 'Write the update (3-2000 characters).' });
      const p = await pool.query('SELECT 1 FROM projects WHERE id = $1', [id]);
      if (!p.rows[0]) return res.status(404).json({ error: 'Project not found.' });
      const r = await pool.query('INSERT INTO project_updates (project_id, note, posted_by) VALUES ($1,$2,$3) RETURNING id', [id, note, req.user.id]);
      await audit(pool, req.user.id, 'PROJECT_UPDATE_POSTED', 'project', id, { updateId: r.rows[0].id });
      res.status(201).json({ id: r.rows[0].id });
    } catch (err) { next(err); }
  });

  return router;
};
