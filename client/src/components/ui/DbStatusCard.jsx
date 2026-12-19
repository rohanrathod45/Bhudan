import { useCallback, useEffect, useState } from 'react';
import { dbApi, getConfiguredApiBase } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { Badge, Card } from './index';

const AUTO_CHECK_KEY = 'bhudan_db_autocheck';

function getStoredAutoCheck() {
  try {
    return localStorage.getItem(AUTO_CHECK_KEY) === 'true';
  } catch {
    return false;
  }
}

export function useDbStatus({ autoLoad = true } = {}) {
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(autoLoad);
  const [reconnecting, setReconnecting] = useState(false);
  const [error, setError] = useState('');
  const [autoCheck, setAutoCheck] = useState(getStoredAutoCheck);

  const checkStatus = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await dbApi.status();
      setStatus(data);
      return data;
    } catch (err) {
      setStatus(null);
      setError(err?.response?.data?.message || err?.message || 'Unable to reach backend server.');
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const reconnectAndCheck = useCallback(async () => {
    setReconnecting(true);
    setError('');
    try {
      const data = await dbApi.check();
      setStatus(data);
      return data;
    } catch (err) {
      setStatus(null);
      setError(err?.response?.data?.message || err?.message || 'Unable to reach backend server.');
      return null;
    } finally {
      setReconnecting(false);
    }
  }, []);

  const toggleAutoCheck = useCallback((nextVal) => {
    const val = typeof nextVal === 'boolean' ? nextVal : !autoCheck;
    setAutoCheck(val);
    try {
      localStorage.setItem(AUTO_CHECK_KEY, String(val));
    } catch {
      /* ignore storage errors */
    }
  }, [autoCheck]);

  useEffect(() => {
    if (autoLoad) checkStatus();
  }, [autoLoad, checkStatus]);

  useEffect(() => {
    if (!autoCheck) return undefined;
    const id = setInterval(() => {
      checkStatus();
    }, 30000);
    return () => clearInterval(id);
  }, [autoCheck, checkStatus]);

  return {
    status,
    loading,
    reconnecting,
    error,
    autoCheck,
    toggleAutoCheck,
    checkStatus,
    reconnectAndCheck,
  };
}

export default function DbStatusCard({ compact = false }) {
  const auth = useAuth();
  const isAdmin = auth?.role === 'admin';
  const {
    status,
    loading,
    reconnecting,
    error,
    autoCheck,
    toggleAutoCheck,
    checkStatus,
    reconnectAndCheck,
  } = useDbStatus({ autoLoad: true });

  const [newUri, setNewUri] = useState('');
  const [showUri, setShowUri] = useState(false);
  const [persistToEnv, setPersistToEnv] = useState(true);
  const [uriActionBusy, setUriActionBusy] = useState(false);
  const [uriFeedback, setUriFeedback] = useState(null);

  const handleTestUri = async () => {
    if (!newUri.trim()) {
      setUriFeedback({ ok: false, text: 'Please enter a MongoDB connection URI first.' });
      return;
    }
    setUriActionBusy(true);
    setUriFeedback(null);
    try {
      const res = await dbApi.testUri(newUri.trim());
      setUriFeedback({
        ok: true,
        text: `Reachable! Host: ${res.host || 'cluster'} · DB: ${res.databaseName || 'default'} · Ping: ${res.latencyMs} ms`,
      });
    } catch (err) {
      setUriFeedback({
        ok: false,
        text: err?.response?.data?.message || err?.message || 'Failed to reach MongoDB URI.',
      });
    } finally {
      setUriActionBusy(false);
    }
  };

  const handleSwitchUri = async (e) => {
    e.preventDefault();
    if (!newUri.trim()) {
      setUriFeedback({ ok: false, text: 'Please enter a MongoDB connection URI first.' });
      return;
    }
    setUriActionBusy(true);
    setUriFeedback(null);
    try {
      const res = await dbApi.connect(newUri.trim(), persistToEnv);
      setUriFeedback({
        ok: true,
        text: `Connected & initialized new database (${res.status?.host || 'MongoDB'})${
          res.persistedToEnv ? ' and saved to server/.env.' : '. Note: set MONGO_URI in your host env vars for cloud restarts.'
        }`,
      });
      setNewUri('');
      await checkStatus();
    } catch (err) {
      setUriFeedback({
        ok: false,
        text: err?.response?.data?.message || err?.message || 'Could not switch database.',
      });
    } finally {
      setUriActionBusy(false);
    }
  };

  const configuredApi = getConfiguredApiBase();
  const isBusy = loading || reconnecting;

  const badge = error
    ? { tone: 'red', label: 'Backend Unreachable' }
    : !status
    ? { tone: 'slate', label: isBusy ? 'Checking…' : 'Unknown' }
    : status.connected
    ? { tone: 'green', label: 'MongoDB Connected' }
    : { tone: 'yellow', label: 'In-Memory Fallback' };

  if (compact) {
    return (
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs space-y-2">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-slate-700">Database &amp; API Status:</span>
            <Badge tone={badge.tone}>{badge.label}</Badge>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={checkStatus}
              disabled={isBusy}
              className="px-2.5 py-1 rounded-md border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-medium transition disabled:opacity-50"
            >
              {loading ? 'Checking…' : 'Check DB'}
            </button>
            <button
              type="button"
              onClick={reconnectAndCheck}
              disabled={isBusy}
              className="px-2.5 py-1 rounded-md bg-brand-600 hover:bg-brand-700 text-white font-medium transition disabled:opacity-50"
            >
              {reconnecting ? 'Connecting…' : 'Reconnect'}
            </button>
          </div>
        </div>

        {error ? (
          <p className="text-red-600">{error}</p>
        ) : status ? (
          <div className="text-slate-500 flex flex-wrap gap-x-3 gap-y-1">
            <span>State: <strong className="text-slate-700">{status.state}</strong></span>
            {status.host && <span>Host: <strong className="text-slate-700">{status.host}</strong></span>}
            {typeof status.latencyMs === 'number' && (
              <span>Ping: <strong className="text-emerald-700">{status.latencyMs} ms</strong></span>
            )}
            {status.lastError && !status.connected && (
              <span className="text-amber-700 w-full">Note: {status.lastError}</span>
            )}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <Card
      title="Database Connection Diagnostics"
      subtitle="Live MongoDB Atlas ping, fallback status & backend API endpoint check"
      right={<Badge tone={badge.tone}>{badge.label}</Badge>}
    >
      <div className="space-y-4">
        {error && (
          <div className="text-sm bg-red-50 text-red-700 border border-red-200 rounded-lg px-3.5 py-2.5">
            {error}
          </div>
        )}

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
          <Metric label="Connection State" value={status?.state || (loading ? 'Checking…' : 'Unavailable')} />
          <Metric label="Storage Mode" value={status?.mode === 'mongodb' ? 'MongoDB Atlas' : status ? 'In-Memory Fallback' : '—'} />
          <Metric label="Ping Latency" value={typeof status?.latencyMs === 'number' ? `${status.latencyMs} ms` : '—'} />
          <Metric label="Database Name" value={status?.databaseName || '—'} />
        </div>

        <div className="grid md:grid-cols-2 gap-3 text-xs bg-slate-50 border border-slate-200/80 rounded-xl p-3.5">
          <div>
            <span className="text-slate-400 uppercase font-semibold block">MongoDB Host</span>
            <span className="text-slate-700 font-mono break-all">{status?.host || 'Not connected'}</span>
          </div>
          <div>
            <span className="text-slate-400 uppercase font-semibold block">Frontend API Target</span>
            <span className="text-slate-700 font-mono break-all">
              {configuredApi || 'Same Origin (/api dev proxy)'}
            </span>
          </div>
          <div>
            <span className="text-slate-400 uppercase font-semibold block">URI Configuration</span>
            <span className="text-slate-700">
              {status
                ? status.uriConfigured
                  ? `Primary MONGO_URI${status.backupConfigured ? ' + Backup Failover' : ''}${status.activeSource ? ` (active: ${status.activeSource})` : ''}`
                  : 'None configured (In-Memory Demo Mode)'
                : '—'}
            </span>
          </div>
          <div>
            <span className="text-slate-400 uppercase font-semibold block">Last Checked</span>
            <span className="text-slate-700">
              {status?.checkedAt ? new Date(status.checkedAt).toLocaleString() : '—'}
            </span>
          </div>
        </div>

        {status?.lastError && !status.connected && (
          <div className="text-xs bg-amber-50 text-amber-900 border border-amber-200 rounded-lg px-3.5 py-2.5">
            <strong>Fallback reason:</strong> {status.lastError}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoCheck}
              onChange={(e) => toggleAutoCheck(e.target.checked)}
              className="rounded border-slate-300 text-brand-600 focus:ring-brand-500"
            />
            <span>Auto-check DB connection every 30s</span>
          </label>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={checkStatus}
              disabled={isBusy}
              className="btn btn-outline text-xs"
            >
              {loading ? 'Checking…' : '🔍 Check DB Connection'}
            </button>
            <button
              type="button"
              onClick={reconnectAndCheck}
              disabled={isBusy}
              className="btn btn-primary text-xs"
            >
              {reconnecting ? 'Reconnecting…' : '🔄 Test & Reconnect MongoDB'}
            </button>
          </div>
        </div>

        {/* Admin: Connect / Switch to a New MongoDB Atlas URI */}
        {isAdmin && (
          <form onSubmit={handleSwitchUri} className="pt-4 border-t border-slate-200 space-y-3">
            <div>
              <h4 className="text-sm font-semibold text-slate-800">Connect / Switch MongoDB Atlas Database</h4>
              <p className="text-xs text-slate-500 mt-0.5">
                Paste a new <code className="bg-slate-100 px-1 rounded">mongodb+srv://...</code> URI to verify connectivity, switch live, and seed system collections.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <input
                  type={showUri ? 'text' : 'password'}
                  value={newUri}
                  onChange={(e) => setNewUri(e.target.value)}
                  placeholder="mongodb+srv://user:pass@cluster0.mongodb.net/bhudan?retryWrites=true&w=majority"
                  className="input pr-14 font-mono text-xs"
                  autoComplete="off"
                />
                <button
                  type="button"
                  onClick={() => setShowUri((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-medium text-slate-400 hover:text-slate-600"
                >
                  {showUri ? 'Hide' : 'Show'}
                </button>
              </div>
              <button
                type="button"
                onClick={handleTestUri}
                disabled={uriActionBusy}
                className="btn btn-outline text-xs whitespace-nowrap"
              >
                {uriActionBusy ? 'Testing…' : 'Test URI'}
              </button>
              <button
                type="submit"
                disabled={uriActionBusy}
                className="btn btn-primary text-xs whitespace-nowrap"
              >
                {uriActionBusy ? 'Connecting…' : 'Connect & Seed DB'}
              </button>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={persistToEnv}
                onChange={(e) => setPersistToEnv(e.target.checked)}
                className="rounded border-slate-300 text-brand-600 focus:ring-brand-500"
              />
              <span>Save MONGO_URI to <code className="bg-slate-100 px-1 rounded">server/.env</code> (for local restarts)</span>
            </label>

            {uriFeedback && (
              <div
                className={`text-xs rounded-lg px-3 py-2 border ${
                  uriFeedback.ok
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-red-50 text-red-700 border-red-200'
                }`}
              >
                {uriFeedback.text}
              </div>
            )}

            <div className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200/80 rounded-lg p-3 space-y-1">
              <div className="font-semibold text-slate-700">MongoDB Atlas Checklist:</div>
              <div>1. In Atlas <strong>Network Access</strong>, add IP <code className="bg-white px-1 border rounded">0.0.0.0/0</code> so Render/cloud hosts are not blocked.</div>
              <div>2. In <strong>Database Access</strong>, verify username/password and URL-encode special characters (e.g. <code className="bg-white px-1 border rounded">@</code> → <code className="bg-white px-1 border rounded">%40</code>).</div>
              <div>3. On cloud hosts (Render), also set <code className="bg-white px-1 border rounded">MONGO_URI</code> in your Render Environment tab.</div>
            </div>
          </form>
        )}
      </div>
    </Card>
  );
}

function Metric({ label, value }) {
  return (
    <div className="bg-slate-50 border border-slate-100 rounded-lg p-3">
      <div className="text-[10px] font-semibold uppercase text-slate-400">{label}</div>
      <div className="font-semibold text-slate-800 mt-0.5 truncate" title={String(value)}>
        {value}
      </div>
    </div>
  );
}
