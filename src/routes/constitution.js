const express = require('express');
const crypto = require('crypto');
const { audit } = require('../audit');
const { str } = require('../validate');
const { requirePermission } = require('../middleware');

const MAX_BYTES = 10 * 1024 * 1024;
const META = `id, version_label AS "versionLabel", title, file_name AS "fileName", mime_type AS "mimeType", size_bytes AS "sizeBytes",
  sha256, is_current AS "isCurrent", created_at AS "createdAt"`;

// The kind of file is decided from its first bytes, never from the name the browser sends.
function sniff(buf) {
  if (buf.length > 5 && buf.slice(0, 5).toString('latin1') === '%PDF-') return { mime: 'application/pdf', ext: '.pdf' };
  if (buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04 && buf.includes('word/document.xml')) {
    return { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ext: '.docx' };
  }
  if (buf.length > 8 && buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0 && buf[4] === 0xa1 && buf[5] === 0xb1 && buf[6] === 0x1a && buf[7] === 0xe1) {
    return { mime: 'application/msword', ext: '.doc' };
  }
  return null;
}

function sendFile(res, row) {
  const isPdf = row.mime_type === 'application/pdf';
  res.set({
    'Content-Type': row.mime_type,
    'Content-Length': String(row.size_bytes),
    'Content-Disposition': `${isPdf ? 'inline' : 'attachment'}; filename="${row.file_name.replace(/[^A-Za-z0-9._-]/g, '_')}"`,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-cache',
  });
  res.end(row.content);
}

module.exports = function constitutionRoutes(pool) {
  // Public: an applicant must be able to read the constitution before agreeing to it.
  const open = express.Router();
  open.get('/current', async (req, res, next) => {
    try {
      const r = await pool.query(`SELECT ${META} FROM constitution_versions WHERE is_current = TRUE`);
      res.json({ current: r.rows[0] || null });
    } catch (err) { next(err); }
  });
  open.get('/current/file', async (req, res, next) => {
    try {
      const r = await pool.query('SELECT file_name, mime_type, size_bytes, content FROM constitution_versions WHERE is_current = TRUE');
      if (!r.rows[0]) return res.status(404).json({ error: 'The constitution has not been published yet.' });
      sendFile(res, r.rows[0]);
    } catch (err) { next(err); }
  });

  // Logged-in routes.
  const authed = express.Router();
  const manage = requirePermission(pool, 'constitution.manage');

  authed.post('/accept', async (req, res, next) => {
    try {
      const c = await pool.query('SELECT id FROM constitution_versions WHERE is_current = TRUE');
      if (!c.rows[0] || Number(req.body && req.body.versionId) !== c.rows[0].id) {
        return res.status(409).json({ error: 'That is not the current version of the constitution. Reload the page.' });
      }
      const ex = await pool.query('SELECT 1 FROM constitution_acceptances WHERE user_id = $1 AND version_id = $2', [req.user.id, c.rows[0].id]);
      if (!ex.rows.length) {
        await pool.query('INSERT INTO constitution_acceptances (user_id, version_id, ip_address) VALUES ($1,$2,$3)', [req.user.id, c.rows[0].id, String(req.ip || '').slice(0, 60)]);
        await audit(pool, req.user.id, 'CONSTITUTION_ACCEPTED', 'constitution', c.rows[0].id, null);
      }
      res.json({ ok: true });
    } catch (err) { next(err); }
  });

  // The file is sent as raw bytes. Headers carry the text fields.
  authed.post('/', manage, express.raw({ type: () => true, limit: MAX_BYTES + 1024 }), async (req, res, next) => {
    try {
      const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const dec = v => { try { return decodeURIComponent(String(v || '')); } catch { return ''; } };
      const title = str(dec(req.headers['x-title']), { min: 3, max: 120 });
      const label = str(dec(req.headers['x-version-label']), { min: 1, max: 40 });
      const fileName = str(dec(req.headers['x-file-name']), { min: 1, max: 160 }) || 'constitution';
      const errors = [];
      if (!title) errors.push('a title is required');
      if (!label) errors.push('a version label is required (for example "2026 edition")');
      if (!buf.length) errors.push('no file was received');
      if (buf.length > MAX_BYTES) return res.status(413).json({ error: 'The file is larger than 10 MB.' });
      const kind = buf.length ? sniff(buf) : null;
      if (buf.length && !kind) errors.push('only PDF and Word (.doc or .docx) files are accepted');
      if (errors.length) return res.status(400).json({ error: 'Invalid upload.', details: errors });

      const safeName = fileName.replace(/[^A-Za-z0-9._ -]/g, '_').replace(/\.(pdf|docx?)$/i, '') + kind.ext;
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('UPDATE constitution_versions SET is_current = FALSE WHERE is_current = TRUE');
        const ins = await client.query(
          `INSERT INTO constitution_versions (version_label, title, file_name, mime_type, size_bytes, sha256, content, is_current, uploaded_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,TRUE,$8) RETURNING id`,
          [label, title, safeName, kind.mime, buf.length, crypto.createHash('sha256').update(buf).digest('hex'), buf, req.user.id]);
        await audit(client, req.user.id, 'CONSTITUTION_PUBLISHED', 'constitution', ins.rows[0].id, { label, title, bytes: buf.length });
        await client.query('COMMIT');
        res.status(201).json({ id: ins.rows[0].id });
      } catch (err) { try { await client.query('ROLLBACK'); } catch { /* ignore */ } throw err; } finally { client.release(); }
    } catch (err) { next(err); }
  });

  // Every version ever published, with how many members have agreed to each. Old versions are never deleted.
  authed.get('/', manage, async (req, res, next) => {
    try {
      const r = await pool.query(`SELECT ${META} FROM constitution_versions ORDER BY id DESC`);
      const a = await pool.query('SELECT version_id, COUNT(*) AS n FROM constitution_acceptances GROUP BY version_id');
      const counts = new Map(a.rows.map(x => [x.version_id, Number(x.n)]));
      res.json(r.rows.map(x => ({ ...x, accepted: counts.get(x.id) || 0 })));
    } catch (err) { next(err); }
  });

  authed.get('/:id/file', manage, async (req, res, next) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid id.' });
      const r = await pool.query('SELECT file_name, mime_type, size_bytes, content FROM constitution_versions WHERE id = $1', [id]);
      if (!r.rows[0]) return res.status(404).json({ error: 'Not found.' });
      sendFile(res, r.rows[0]);
    } catch (err) { next(err); }
  });

  return { open, authed };
};
