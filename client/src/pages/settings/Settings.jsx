import { useState } from 'react';
import { healthApi } from '../../services/api';
import { Card, Badge } from '../../components/ui';
import DbStatusCard from '../../components/ui/DbStatusCard';

export default function Settings() {
  const [health, setHealth] = useState(null);
  const [healthError, setHealthError] = useState('');
  const [checkingHealth, setCheckingHealth] = useState(false);

  const checkApiHealth = async () => {
    setCheckingHealth(true);
    setHealthError('');
    try {
      const res = await healthApi.check();
      setHealth(res);
    } catch (err) {
      setHealth(null);
      setHealthError(err?.response?.data?.message || err?.message || 'Backend API health check failed.');
    } finally {
      setCheckingHealth(false);
    }
  };

  return (
    <div className="space-y-5 max-w-4xl">
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
        <div className="flex items-center gap-2">
          <span className="text-xl">⚙️</span>
          <h2 className="text-xl font-bold text-slate-800">System Settings &amp; Database Diagnostics</h2>
        </div>
        <p className="text-xs text-slate-500 mt-0.5">
          Check whether MongoDB Atlas is connected, test live ping latency, or inspect backend connectivity.
        </p>
      </div>

      <DbStatusCard />

      <Card
        title="Backend API Health Check"
        subtitle="Verify Express API reachability and active storage mode"
        right={
          health ? (
            <Badge tone="green">API Online</Badge>
          ) : healthError ? (
            <Badge tone="red">API Error</Badge>
          ) : null
        }
      >
        <div className="space-y-3">
          {healthError && (
            <div className="text-xs bg-red-50 text-red-700 border border-red-200 rounded-lg px-3 py-2">
              {healthError}
            </div>
          )}

          {health && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-lg p-3">
              <div>
                <span className="text-slate-400 uppercase font-semibold block">API Status</span>
                <span className="font-semibold text-slate-800">{health.status}</span>
              </div>
              <div>
                <span className="text-slate-400 uppercase font-semibold block">Database Mode</span>
                <span className="font-semibold text-slate-800">{health.database}</span>
              </div>
              <div>
                <span className="text-slate-400 uppercase font-semibold block">Server Time</span>
                <span className="font-semibold text-slate-800">
                  {health.time ? new Date(health.time).toLocaleTimeString() : '—'}
                </span>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={checkApiHealth}
            disabled={checkingHealth}
            className="btn btn-outline text-xs"
          >
            {checkingHealth ? 'Checking API…' : '📡 Ping Backend /api/health'}
          </button>
        </div>
      </Card>
    </div>
  );
}
