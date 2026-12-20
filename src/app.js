const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const { authenticate, requireActive } = require('./middleware');

function createApp(pool, config, { rateLimits = true } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('config', config);
  if (config.trustProxy) app.set('trust proxy', config.trustProxy); // behind a hosting provider's proxy
  app.use(helmet());
  if (config.corsOrigin) app.use(cors({ origin: config.corsOrigin }));
  app.use(express.json({ limit: '50kb' }));

  if (rateLimits) {
    app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, limit: 100, standardHeaders: true, legacyHeaders: false }));
  }

  // Nothing under /api is ever stored by a browser or a shared computer's cache.
  app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  const auth = authenticate(pool, config);
  const constitution = require('./routes/constitution')(pool);
  app.get('/api/health', (req, res) => res.json({ ok: true }));
  app.use('/api/constitution', rateLimits ? rateLimit({ windowMs: 15 * 60 * 1000, limit: 120, standardHeaders: true, legacyHeaders: false }) : (q, r, n) => n());
  app.use('/api/constitution', constitution.open);
  app.use('/api/auth', require('./routes/auth')(pool, config));
  app.use('/api/members', auth, require('./routes/members')(pool));
  app.use('/api/constitution', auth, constitution.authed);
  app.use('/api/contributions', auth, (req, res, next) => (req.path === '/me' ? next() : requireActive(req, res, next)), require('./routes/contributions')(pool));
  app.use('/api/account', auth, require('./routes/account')(pool));
  app.use('/api/income', auth, requireActive, require('./routes/income')(pool));
  app.use('/api/projects', auth, requireActive, require('./routes/projects')(pool));
  app.use('/api/offices', auth, requireActive, require('./routes/offices')(pool));
  app.use('/api/permissions', auth, requireActive, require('./routes/permissions')(pool));
  app.use('/api/audit', auth, requireActive, require('./routes/audit')(pool));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

  app.use(express.static(path.join(__dirname, '..', 'public')));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON.' });
    if (err && err.type === 'entity.too.large') return res.status(413).json({ error: 'That upload is too large.' });
    console.error(err);
    res.status(500).json({ error: 'Internal server error.' });
  });
  return app;
}

module.exports = { createApp };
