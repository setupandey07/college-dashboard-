import React from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertCircle,
  ArrowRight,
  CalendarCheck,
  Clock,
  RefreshCw,
  ScanFace,
  Server,
  UserPlus,
  Users
} from 'lucide-react';
import { BackendHealthSnapshot } from '../types/api';
import { PageHeader } from '../components/common/PageHeader';
import { StatusBadge } from '../components/common/StatusBadge';
import { EmptyState } from '../components/common/EmptyState';
import { getApiBaseUrl } from '../utils/env';

interface DashboardPageProps {
  health: BackendHealthSnapshot;
  onRefreshHealth: () => void;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({
  health,
  onRefreshHealth
}) => {
  const isConnected = health.state === 'connected';
  const isLoading = health.state === 'loading';

  const serviceStatusText = isLoading
    ? 'Checking...'
    : isConnected
    ? 'Operational'
    : 'Unavailable';

  const connectionStatusText = isLoading
    ? 'Connecting...'
    : isConnected
    ? 'Connected'
    : 'Disconnected';

  const statusBadge = isConnected
    ? { variant: 'ok' as const, label: 'Online' }
    : isLoading
    ? { variant: 'warn' as const, label: 'Checking' }
    : { variant: 'error' as const, label: 'Disconnected' };

  return (
    <>
      <PageHeader
        title="Overview"
        description="Monitor Face Engine API connectivity, module readiness, and planned biometric workflows."
        actions={
          <button
            type="button"
            className="btn btn-primary"
            onClick={onRefreshHealth}
            disabled={isLoading}
          >
            <RefreshCw size={15} />
            <span>{isLoading ? 'Checking...' : 'Check Backend Health'}</span>
          </button>
        }
      />

      {/* Key Metrics */}
      <section className="metrics-grid" aria-label="Service overview metrics">
        <div className="metric-card">
          <div className="metric-top">
            <span className="metric-label">Face Engine Service</span>
            <div className="metric-icon">
              <Server size={17} />
            </div>
          </div>
          <div className="metric-value">{serviceStatusText}</div>
          <div className="metric-note">
            {health.data ? `${health.data.service} v${health.data.version}` : 'Awaiting health response'}
          </div>
        </div>

        <div className="metric-card">
          <div className="metric-top">
            <span className="metric-label">Backend Connection</span>
            <div className="metric-icon">
              <Activity size={17} />
            </div>
          </div>
          <div className="metric-value">{connectionStatusText}</div>
          <div className="metric-note mono">{getApiBaseUrl()}/health</div>
        </div>

        <div className="metric-card">
          <div className="metric-top">
            <span className="metric-label">Registered Students</span>
            <div className="metric-icon">
              <Users size={17} />
            </div>
          </div>
          <div className="metric-value">—</div>
          <div className="metric-note">Registration not implemented yet</div>
        </div>

        <div className="metric-card">
          <div className="metric-top">
            <span className="metric-label">Attendance Records</span>
            <div className="metric-icon">
              <CalendarCheck size={17} />
            </div>
          </div>
          <div className="metric-value">—</div>
          <div className="metric-note">Attendance module not implemented yet</div>
        </div>
      </section>

      {/* Main Grid: Backend Health + Quick Navigation */}
      <div className="two-col-grid">
        <section className="card" aria-label="Backend Health">
          <div className="card-header">
            <h3 className="card-title">
              <Activity size={17} />
              <span>Backend Health</span>
            </h3>
            <StatusBadge variant={statusBadge.variant} label={statusBadge.label} />
          </div>

          {health.state === 'disconnected' && health.error && (
            <div className="alert-error" role="alert" style={{ marginBottom: 14 }}>
              <AlertCircle size={17} style={{ flexShrink: 0, marginTop: 1 }} />
              <div>
                <strong>Connection Error:</strong> {health.error}
              </div>
            </div>
          )}

          <div className="detail-list">
            <div className="detail-row">
              <span className="detail-key">Health Endpoint</span>
              <span className="detail-value mono">{getApiBaseUrl()}/health</span>
            </div>
            <div className="detail-row">
              <span className="detail-key">API Status</span>
              <span className="detail-value">
                {health.data ? health.data.status.toUpperCase() : isLoading ? 'Checking...' : 'Unavailable'}
              </span>
            </div>
            <div className="detail-row">
              <span className="detail-key">Service Identifier</span>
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
              <span className="detail-key">Last Checked</span>
              <span className="detail-value mono">
                {health.lastCheckedAt || 'Pending'}
              </span>
            </div>
          </div>
        </section>

        <section className="card" aria-label="Quick Navigation">
          <div className="card-header">
            <h3 className="card-title">
              <ScanFace size={17} />
              <span>Quick Navigation</span>
            </h3>
          </div>

          <div className="quick-nav-grid">
            <Link to="/registration" className="quick-nav-card">
              <strong>
                <span>Student Registration</span>
                <ArrowRight size={15} />
              </strong>
              <span>Planned biometric face enrollment and image quality checks.</span>
            </Link>

            <Link to="/recognition" className="quick-nav-card">
              <strong>
                <span>Face Recognition</span>
                <ArrowRight size={15} />
              </strong>
              <span>Planned classroom group-photo face matching pipeline.</span>
            </Link>

            <Link to="/attendance" className="quick-nav-card">
              <strong>
                <span>Attendance</span>
                <ArrowRight size={15} />
              </strong>
              <span>Planned attendance session drafts and faculty verification.</span>
            </Link>

            <Link to="/settings" className="quick-nav-card">
              <strong>
                <span>Settings</span>
                <ArrowRight size={15} />
              </strong>
              <span>Inspect API target URL, timeout, and service status.</span>
            </Link>
          </div>
        </section>
      </div>

      {/* System Status & Recent Activity */}
      <div className="two-col-grid">
        <section className="card" aria-label="System Status">
          <div className="card-header">
            <h3 className="card-title">
              <Server size={17} />
              <span>System Status</span>
            </h3>
          </div>

          <div className="detail-list">
            <div className="detail-row">
              <span className="detail-key">FastAPI Foundation (v1)</span>
              <StatusBadge
                variant={isConnected ? 'ok' : isLoading ? 'warn' : 'error'}
                label={isConnected ? 'Active' : isLoading ? 'Checking' : 'Offline'}
              />
            </div>
            <div className="detail-row">
              <span className="detail-key">Student Face Registration</span>
              <StatusBadge variant="neutral" label="Planned" showDot={false} />
            </div>
            <div className="detail-row">
              <span className="detail-key">Face Detection & Recognition Engine</span>
              <StatusBadge variant="neutral" label="Planned" showDot={false} />
            </div>
            <div className="detail-row">
              <span className="detail-key">Attendance & AcademicCore Sync</span>
              <StatusBadge variant="neutral" label="Planned" showDot={false} />
            </div>
          </div>
        </section>

        <section className="card" aria-label="Recent Activity">
          <div className="card-header">
            <h3 className="card-title">
              <Clock size={17} />
              <span>Recent Activity</span>
            </h3>
          </div>

          <EmptyState
            icon={UserPlus}
            title="No Recent Activity"
            description="No student enrollments, face recognition runs, or attendance sessions have been recorded yet. Activity logs will appear here once biometric modules are implemented."
          />
        </section>
      </div>
    </>
  );
};
