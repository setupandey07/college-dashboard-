import React from 'react';
import { RefreshCw, Settings as SettingsIcon, ShieldCheck } from 'lucide-react';
import { BackendHealthSnapshot } from '../types/api';
import { AuthSessionCard } from '../components/common/AuthSessionCard';
import { PageHeader } from '../components/common/PageHeader';
import { StatusBadge } from '../components/common/StatusBadge';
import { getApiBaseUrl, getApiTimeoutMs, getAppEnvironmentMode } from '../utils/env';

interface SettingsPageProps {
  health: BackendHealthSnapshot;
  onRefreshHealth: () => void;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({
  health,
  onRefreshHealth
}) => {
  const isConnected = health.state === 'connected';
  const isLoading = health.state === 'loading';

  return (
    <>
      <PageHeader
        title="Settings"
        description="Runtime configuration and connectivity status for the isolated Face Engine frontend and backend."
        actions={
          <button
            type="button"
            className="btn btn-primary"
            onClick={onRefreshHealth}
            disabled={isLoading}
          >
            <RefreshCw size={15} />
            <span>{isLoading ? 'Refreshing...' : 'Verify Connection'}</span>
          </button>
        }
      />

      <div style={{ marginBottom: '1rem' }}>
        <AuthSessionCard />
      </div>

      <div className="two-col-grid">
        <section className="card" aria-label="Frontend Configuration">
          <div className="card-header">
            <h3 className="card-title">
              <SettingsIcon size={17} />
              <span>Frontend Configuration</span>
            </h3>
            <StatusBadge variant="ok" label="Configured" />
          </div>

          <div className="detail-list">
            <div className="detail-row">
              <span className="detail-key">API Base URL</span>
              <span className="detail-value mono">{getApiBaseUrl()}</span>
            </div>
            <div className="detail-row">
              <span className="detail-key">Request Timeout</span>
              <span className="detail-value mono">{getApiTimeoutMs()} ms</span>
            </div>
            <div className="detail-row">
              <span className="detail-key">Runtime Mode</span>
              <span className="detail-value mono">{getAppEnvironmentMode()}</span>
            </div>
            <div className="detail-row">
              <span className="detail-key">Credentials Stored in Frontend</span>
              <span className="detail-value">None (Zero-secret client)</span>
            </div>
          </div>
        </section>

        <section className="card" aria-label="Backend Service Status">
          <div className="card-header">
            <h3 className="card-title">
              <ShieldCheck size={17} />
              <span>Backend Service Status</span>
            </h3>
            <StatusBadge
              variant={isConnected ? 'ok' : isLoading ? 'warn' : 'error'}
              label={isConnected ? 'Connected' : isLoading ? 'Checking' : 'Disconnected'}
            />
          </div>

          <div className="detail-list">
            <div className="detail-row">
              <span className="detail-key">Service Name</span>
              <span className="detail-value mono">
                {health.data ? health.data.service : '—'}
              </span>
            </div>
            <div className="detail-row">
              <span className="detail-key">Service Version</span>
              <span className="detail-value mono">
                {health.data ? health.data.version : '—'}
              </span>
            </div>
            <div className="detail-row">
              <span className="detail-key">Health State</span>
              <span className="detail-value">
                {health.data ? 'OK' : isLoading ? 'Checking...' : 'Unavailable'}
              </span>
            </div>
            <div className="detail-row">
              <span className="detail-key">Firebase Integration</span>
              <span className="detail-value">Disabled in Phase 1</span>
            </div>
          </div>
        </section>
      </div>
    </>
  );
};
