const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const { authenticate } = require('./middleware');

function createApp(pool, config, { rateLimits = true } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('config', config);
  if (config.trustProxy) app.set('trust proxy', config.trustProxy); // behind a hosting provider's proxy
  app.use(helmet());
  if (config.corsOrigin) app.use(cors({ origin: config.corsOrigin }));
  app.use(express.json({ limit: '50kb' }));

  if (rateLimits) {
    app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false }));
  }

  const auth = authenticate(pool, config);
  app.get('/api/health', (req, res) => res.json({ ok: true }));
  app.use('/api/auth', require('./routes/auth')(pool, config));
  app.use('/api/members', auth, require('./routes/members')(pool));
  app.use('/api/contributions', auth, require('./routes/contributions')(pool));
  app.use('/api/account', auth, require('./routes/account')(pool));
  app.use('/api/offices', auth, require('./routes/offices')(pool));
  app.use('/api/permissions', auth, require('./routes/permissions')(pool));
  app.use('/api/audit', auth, require('./routes/audit')(pool));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

  app.use(express.static(path.join(__dirname, '..', 'public')));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON.' });
    console.error(err);
    res.status(500).json({ error: 'Internal server error.' });
  });
  return app;
}

module.exports = { createApp };
