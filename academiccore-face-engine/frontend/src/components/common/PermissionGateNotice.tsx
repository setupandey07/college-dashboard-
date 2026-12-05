import React from 'react';
import { Link } from 'react-router-dom';
import { Lock, ShieldCheck } from 'lucide-react';
import { useSessionAuth } from '../../context/SessionAuthContext';

interface PermissionGateNoticeProps {
  requiredPermission: string;
  workflowLabel: string;
}

export const PermissionGateNotice: React.FC<PermissionGateNoticeProps> = ({
  requiredPermission,
  workflowLabel
}) => {
  const { identity, hasPermission } = useSessionAuth();
  const allowed = hasPermission(requiredPermission);

  return (
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '0.75rem',
        padding: '0.75rem 1rem',
        marginBottom: '1rem',
        borderRadius: '10px',
        background: allowed ? 'var(--status-ok-bg)' : 'var(--status-warn-bg)',
        border: `1px solid ${allowed ? 'var(--status-ok-border)' : 'var(--status-warn-border)'}`,
        color: allowed ? 'var(--status-ok-text)' : 'var(--status-warn-text)',
        fontSize: '0.875rem'
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
        {allowed ? <ShieldCheck size={16} /> : <Lock size={16} />}
        <span>
          {allowed
            ? `Verified role ${identity?.role} holds server permission '${requiredPermission}' for ${workflowLabel}.`
            : identity
            ? `Session role ${identity.role} lacks permission '${requiredPermission}'. Server requests to ${workflowLabel} will return HTTP 403.`
            : `Not signed in. Server requires Bearer authentication and '${requiredPermission}' for ${workflowLabel}.`}
        </span>
      </div>
      <Link to="/settings" style={{ color: 'inherit', fontWeight: 600 }}>
        Manage Session
      </Link>
    </div>
  );
};
