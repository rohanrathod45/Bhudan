const express = require('express');
const authRoutes = require('./authRoutes');
const dataRoutes = require('./dataRoutes');
const analysisRoutes = require('./analysisRoutes');
const relocationRoutes = require('./relocationRoutes');
const userRoutes = require('./userRoutes');
const liveRoutes = require('./liveRoutes');

const { isMongooseReady, checkDbStatus, testMongoUri, switchMongoUri } = require('../config/db');
const { requireStrictAuth, authorize } = require('../middleware/auth');
const { seed } = require('../dataAccess');

const router = express.Router();

const getHealthStatus = (req, res) =>
  res.json({
    success: true,
    status: 'ok',
    connected: isMongooseReady(),
    database: isMongooseReady() ? 'mongodb_connected' : 'in_memory_demo',
    time: new Date().toISOString(),
  });

router.get('/health', getHealthStatus);
router.get('/api/health', getHealthStatus);

router.get('/api/db/status', async (req, res) => {
  const status = await checkDbStatus({ ping: true });
  return res.json({ success: true, ...status });
});

router.post('/api/db/check', async (req, res) => {
  const status = await checkDbStatus({ ping: true, reconnect: true });
  return res.json({ success: true, ...status });
});

router.post('/api/db/test-uri', requireStrictAuth, authorize('admin'), async (req, res) => {
  const { uri } = req.body || {};
  const result = await testMongoUri(uri);
  if (!result.ok) {
    return res.status(400).json({ success: false, message: result.error });
  }
  return res.json({ success: true, ...result });
});

router.post('/api/db/connect', requireStrictAuth, authorize('admin'), async (req, res) => {
  const { uri, persistToEnv = true } = req.body || {};
  const result = await switchMongoUri(uri, { persistToEnv: Boolean(persistToEnv) });
  if (!result.ok) {
    return res.status(400).json({ success: false, message: result.error });
  }
  if (process.env.DEMO_SEED !== 'false') {
    try {
      await seed();
    } catch (err) {
      console.warn('[db] seed after switch warning:', err.message);
    }
  }
  return res.json({ success: true, ...result });
});

router.use('/api/auth', authRoutes);
router.use('/api', dataRoutes);
router.use('/api/analysis', analysisRoutes);
router.use('/api/relocation', relocationRoutes);
router.use('/api/users', userRoutes);
router.use('/api/live', liveRoutes);

module.exports = router;