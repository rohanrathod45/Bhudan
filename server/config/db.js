const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const RECONNECT_COOLDOWN_MS = 60000;
let isConnecting = false;
let lastFailureAt = 0;
let lastErrorMessage = null;
let activeSource = null; // 'primary' | 'backup' | 'custom' | null

// Attach connection lifecycle events
mongoose.connection.on('connected', () => {
  lastFailureAt = 0;
  lastErrorMessage = null;
  console.log('[db] MongoDB connected successfully.');
});
mongoose.connection.on('error', (err) => {
  lastErrorMessage = err.message;
  console.error('[db] MongoDB error:', err.message);
});
mongoose.connection.on('disconnected', () => {
  console.warn('[db] MongoDB disconnected.');
});

/**
 * Validate MongoDB connection string format.
 */
function validateMongoUri(uri) {
  if (typeof uri !== 'string') return { valid: false, message: 'MongoDB URI must be a string.' };
  const trimmed = uri.trim();
  if (!trimmed) return { valid: false, message: 'MongoDB URI is required.' };
  if (!/^mongodb(\+srv)?:\/\/.+/i.test(trimmed)) {
    return { valid: false, message: 'URI must start with mongodb:// or mongodb+srv://' };
  }
  return { valid: true, uri: trimmed };
}

function getConfiguredUris() {
  const list = [];
  const primary = (process.env.MONGO_URI || '').trim();
  const backup = (process.env.MONGO_URI_BACKUP || '').trim();
  if (primary) list.push({ label: 'primary', uri: primary });
  if (backup && backup !== primary) list.push({ label: 'backup', uri: backup });
  return list;
}

function buildConnectOptions(timeoutMs = 15000) {
  const opts = {
    serverSelectionTimeoutMS: timeoutMs,
    socketTimeoutMS: 45000,
    maxPoolSize: 10,
  };
  if (process.env.MONGO_DB_NAME && process.env.MONGO_DB_NAME.trim()) {
    opts.dbName = process.env.MONGO_DB_NAME.trim();
  }
  return opts;
}

/**
 * Connect to MongoDB Atlas (tries primary MONGO_URI, then optional MONGO_URI_BACKUP).
 */
async function connectDB() {
  if (mongoose.connection.readyState === 1) return true;
  if (isConnecting) {
    return ensureDB();
  }

  const candidates = getConfiguredUris();
  if (candidates.length === 0) {
    lastErrorMessage = 'No MONGO_URI configured.';
    activeSource = null;
    console.log('[db] No MONGO_URI configured — running in in-memory fallback store.');
    return false;
  }

  isConnecting = true;
  let lastErr = null;

  for (const { label, uri } of candidates) {
    try {
      const conn = await mongoose.connect(uri, buildConnectOptions(15000));
      console.log(`[db] MongoDB ready (${label}) on host: ${conn.connection.host}`);
      isConnecting = false;
      lastFailureAt = 0;
      lastErrorMessage = null;
      activeSource = label;
      return true;
    } catch (err) {
      lastErr = err;
      console.warn(`[db] MongoDB ${label} connection failed:`, err.message);
      if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect().catch(() => {});
      }
    }
  }

  isConnecting = false;
  lastFailureAt = Date.now();
  activeSource = null;
  lastErrorMessage = lastErr ? lastErr.message : 'Unable to connect to MongoDB.';
  console.warn('[db] All MongoDB URIs failed, fallback to in-memory store:', lastErrorMessage);
  return false;
}

/**
 * Ensure the database connection is ready before servicing requests.
 * If connecting, awaits resolution instead of immediately failing.
 * After a failed attempt, backs off for RECONNECT_COOLDOWN_MS so fallback mode stays responsive.
 */
async function ensureDB() {
  if (mongoose.connection.readyState === 1) return true;
  if (mongoose.connection.readyState === 2 || isConnecting) {
    return new Promise((resolve) => {
      const onConnect = () => {
        cleanup();
        resolve(true);
      };
      const onError = () => {
        cleanup();
        resolve(false);
      };
      const timeout = setTimeout(() => {
        cleanup();
        resolve(mongoose.connection.readyState === 1);
      }, 10000);

      function cleanup() {
        clearTimeout(timeout);
        mongoose.connection.removeListener('connected', onConnect);
        mongoose.connection.removeListener('error', onError);
      }

      mongoose.connection.once('connected', onConnect);
      mongoose.connection.once('error', onError);
    });
  }
  if (lastFailureAt > 0 && Date.now() - lastFailureAt < RECONNECT_COOLDOWN_MS) {
    return false;
  }
  return connectDB();
}

function getConnectionStateLabel(readyState = mongoose.connection.readyState) {
  const states = {
    0: 'disconnected',
    1: 'connected',
    2: 'connecting',
    3: 'disconnecting',
  };
  return states[readyState] || 'unknown';
}

/**
 * Check whether MongoDB is currently connected (optionally pinging or triggering a fresh reconnect).
 * Never exposes credentials or raw connection URIs.
 */
async function checkDbStatus({ ping = false, reconnect = false } = {}) {
  if (reconnect && mongoose.connection.readyState !== 1) {
    lastFailureAt = 0;
    await connectDB();
  }

  const readyState = mongoose.connection.readyState;
  let pingOk = readyState === 1;
  let latencyMs = null;

  if (readyState === 1 && ping && mongoose.connection.db) {
    const start = Date.now();
    try {
      await mongoose.connection.db.admin().ping();
      latencyMs = Date.now() - start;
      pingOk = true;
    } catch (err) {
      pingOk = false;
      lastErrorMessage = err.message;
    }
  }

  const connected = readyState === 1 && pingOk;
  return {
    connected,
    mode: connected ? 'mongodb' : 'in_memory_fallback',
    state: getConnectionStateLabel(readyState),
    readyState,
    activeSource: connected ? activeSource : null,
    host: mongoose.connection.host || null,
    databaseName: mongoose.connection.name || null,
    latencyMs,
    uriConfigured: getConfiguredUris().length > 0,
    backupConfigured: Boolean((process.env.MONGO_URI_BACKUP || '').trim()),
    usingCustomEnvUri: Boolean((process.env.MONGO_URI || '').trim()),
    lastError: connected ? null : lastErrorMessage,
    checkedAt: new Date().toISOString(),
  };
}

/**
 * Test a candidate MongoDB URI in an isolated connection without altering the active database.
 */
async function testMongoUri(rawUri) {
  const check = validateMongoUri(rawUri);
  if (!check.valid) return { ok: false, error: check.message };

  let tempConn = null;
  const start = Date.now();
  try {
    tempConn = await mongoose.createConnection(check.uri, buildConnectOptions(10000)).asPromise();
    await tempConn.db.admin().ping();
    const latencyMs = Date.now() - start;
    return {
      ok: true,
      host: tempConn.host || null,
      databaseName: tempConn.name || null,
      latencyMs,
    };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    if (tempConn) {
      await tempConn.close().catch(() => {});
    }
  }
}

function persistMongoUriToEnv(uri) {
  const envPath = path.join(__dirname, '..', '.env');
  try {
    let content = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
    if (/^MONGO_URI=.*$/m.test(content)) {
      content = content.replace(/^MONGO_URI=.*$/m, `MONGO_URI=${uri}`);
    } else {
      const prefix = content && !content.endsWith('\n') ? '\n' : '';
      content = `${content}${prefix}MONGO_URI=${uri}\n`;
    }
    fs.writeFileSync(envPath, content, 'utf8');
    return { persisted: true };
  } catch (err) {
    return { persisted: false, reason: err.message };
  }
}

/**
 * Test, switch active Mongoose connection to a new MongoDB URI, and optionally save to server/.env.
 */
async function switchMongoUri(rawUri, { persistToEnv = false } = {}) {
  const testResult = await testMongoUri(rawUri);
  if (!testResult.ok) {
    return { ok: false, error: testResult.error };
  }

  const trimmed = rawUri.trim();
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect().catch(() => {});
  }

  process.env.MONGO_URI = trimmed;
  lastFailureAt = 0;
  lastErrorMessage = null;

  const connected = await connectDB();
  if (!connected) {
    return { ok: false, error: lastErrorMessage || 'Failed to switch MongoDB connection.' };
  }
  activeSource = 'primary';

  let persistResult = { persisted: false };
  if (persistToEnv) {
    persistResult = persistMongoUriToEnv(trimmed);
  }

  return {
    ok: true,
    persistedToEnv: persistResult.persisted,
    persistError: persistResult.reason || null,
    status: await checkDbStatus({ ping: true }),
  };
}

module.exports = {
  connectDB,
  ensureDB,
  checkDbStatus,
  testMongoUri,
  switchMongoUri,
  validateMongoUri,
  getConnectionStateLabel,
  isMongooseReady: () => mongoose.connection.readyState === 1,
};
