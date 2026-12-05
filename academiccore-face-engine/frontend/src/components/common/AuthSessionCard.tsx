import React, { useState } from 'react';
import { KeyRound, LogOut, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useSessionAuth } from '../../context/SessionAuthContext';
import { StatusBadge } from './StatusBadge';

export const AuthSessionCard: React.FC = () => {
  const { authState, identity, authError, verifyAndSetToken, clearSession } = useSessionAuth();
  const [tokenInput, setTokenInput] = useState('');

  const handleSubmit = async (evt: React.FormEvent) => {
    evt.preventDefault();
    await verifyAndSetToken(tokenInput);
    setTokenInput('');
  };

  const badge =
    authState === 'authenticated' && identity
      ? { variant: 'ok' as const, label: `${identity.role} Verified` }
      : authState === 'verifying'
      ? { variant: 'warn' as const, label: 'Verifying Token' }
      : authState === 'error'
      ? { variant: 'error' as const, label: 'Verification Failed' }
      : { variant: 'neutral' as const, label: 'Unauthenticated' };

  return (
    <section className="card" aria-label="Authentication and RBAC Session">
      <div className="card-header">
        <h3 className="card-title">
          <KeyRound size={17} />
          <span>Authentication Session</span>
        </h3>
        <StatusBadge variant={badge.variant} label={badge.label} />
      </div>

      <p style={{ marginTop: 0, marginBottom: '0.85rem', fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
        Submit an AcademicCore Bearer JWT to verify identity and RBAC permissions via{' '}
        <code>GET /api/v1/auth/me</code>. Frontend role hints are display conveniences only; every protected
        endpoint enforces authorization server-side.
      </p>

      <form onSubmit={handleSubmit} style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
        <input
          type="password"
          value={tokenInput}
          onChange={e => setTokenInput(e.target.value)}
          placeholder="Paste signed Bearer JWT..."
          aria-label="Signed Bearer JWT"
          style={{
            flex: '1 1 260px',
            padding: '0.55rem 0.75rem',
            borderRadius: '8px',
            border: '1px solid var(--border-strong)',
            fontSize: '0.875rem'
          }}
        />
        <button
          type="submit"
          className="btn btn-primary"
          disabled={authState === 'verifying'}
        >
          <ShieldCheck size={15} />
          <span>{authState === 'verifying' ? 'Verifying...' : 'Verify Session'}</span>
        </button>
        {identity && (
          <button
            type="button"
            className="btn"
            onClick={clearSession}
            style={{ border: '1px solid var(--border-strong)', background: 'var(--bg-subtle)' }}
          >
            <LogOut size={15} />
            <span>Sign Out</span>
          </button>
        )}
      </form>

      {authError && (
        <div
          role="alert"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            padding: '0.6rem 0.8rem',
            borderRadius: '8px',
            background: 'var(--status-err-bg)',
            border: '1px solid var(--status-err-border)',
            color: 'var(--status-err-text)',
            fontSize: '0.85rem',
            marginBottom: '0.85rem'
          }}
        >
          <ShieldAlert size={16} />
          <span>{authError}</span>
        </div>
      )}

      {identity && (
        <div className="detail-list">
          <div className="detail-row">
            <span className="detail-key">User ID</span>
            <span className="detail-value mono">{identity.user_id}</span>
          </div>
          <div className="detail-row">
            <span className="detail-key">Verified Role</span>
            <span className="detail-value mono">{identity.role}</span>
          </div>
          <div className="detail-row">
            <span className="detail-key">Department / Sections</span>
            <span className="detail-value mono">
              {identity.department_id || 'none'} / {identity.assigned_section_ids.join(', ') || 'none'}
            </span>
          </div>
          <div className="detail-row">
            <span className="detail-key">Server Permissions</span>
            <span className="detail-value mono">{identity.permissions.join(', ') || 'none'}</span>
          </div>
        </div>
      )}
    </section>
  );
};
