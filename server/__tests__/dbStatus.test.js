const test = require('node:test');
const assert = require('node:assert');
const express = require('express');
const { checkDbStatus, getConnectionStateLabel, validateMongoUri, testMongoUri } = require('../config/db');
const { signToken } = require('../controllers/authController');
const { users, seed } = require('../dataAccess');
const routes = require('../routes');

test('getConnectionStateLabel maps mongoose readyState values accurately', () => {
  assert.strictEqual(getConnectionStateLabel(0), 'disconnected');
  assert.strictEqual(getConnectionStateLabel(1), 'connected');
  assert.strictEqual(getConnectionStateLabel(2), 'connecting');
  assert.strictEqual(getConnectionStateLabel(3), 'disconnecting');
  assert.strictEqual(getConnectionStateLabel(99), 'unknown');
});

test('validateMongoUri accepts mongodb/mongodb+srv and rejects malformed URIs', () => {
  assert.strictEqual(validateMongoUri('').valid, false);
  assert.strictEqual(validateMongoUri('http://localhost:27017').valid, false);
  assert.strictEqual(validateMongoUri('mongodb://127.0.0.1:27017/bhudan').valid, true);
  assert.strictEqual(validateMongoUri('  mongodb+srv://user:pass@cluster.mongodb.net/bhudan  ').uri, 'mongodb+srv://user:pass@cluster.mongodb.net/bhudan');
});

test('testMongoUri cleanly rejects invalid URIs without touching active store', async () => {
  const res = await testMongoUri('invalid-uri');
  assert.strictEqual(res.ok, false);
  assert.ok(res.error);
});

test('checkDbStatus returns safe structured diagnostics without exposing credentials', async () => {
  const status = await checkDbStatus({ ping: false, reconnect: false });
  assert.strictEqual(typeof status.connected, 'boolean');
  assert.ok(['mongodb', 'in_memory_fallback'].includes(status.mode));
  assert.ok(typeof status.state === 'string');
  assert.strictEqual(typeof status.readyState, 'number');
  assert.strictEqual(typeof status.uriConfigured, 'boolean');
  assert.strictEqual(typeof status.backupConfigured, 'boolean');
  assert.ok(status.checkedAt, 'checkedAt ISO timestamp should be present');
  assert.strictEqual(JSON.stringify(status).includes('mongodb://'), false);
});

test('DB URI test endpoint requires strict admin authentication and validates payload', async () => {
  await seed();
  const adminUser = await users.findByField('email', 'admin@bhudan.gov.in');
  const viewerUser = await users.findByField('email', 'viewer@bhudan.gov.in');
  assert.ok(adminUser && viewerUser, 'Seeded admin and viewer users should exist');

  const app = express();
  app.use(express.json());
  app.use(routes);

  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });

  try {
    const base = `http://127.0.0.1:${server.address().port}`;

    // 1. Unauthenticated request rejected with 401 (no guest admin fallback)
    const noAuth = await fetch(`${base}/api/db/test-uri`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uri: 'bad' }),
    });
    assert.strictEqual(noAuth.status, 401);

    // 2. Viewer token rejected with 403
    const viewerToken = signToken(viewerUser);
    const viewerRes = await fetch(`${base}/api/db/test-uri`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${viewerToken}` },
      body: JSON.stringify({ uri: 'bad' }),
    });
    assert.strictEqual(viewerRes.status, 403);

    // 3. Admin token reaches validation (returns 400 for malformed URI)
    const adminToken = signToken(adminUser);
    const adminRes = await fetch(`${base}/api/db/test-uri`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ uri: 'bad-uri' }),
    });
    assert.strictEqual(adminRes.status, 400);
    const body = await adminRes.json();
    assert.strictEqual(body.success, false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
