import React from 'react';
import { Link } from 'react-router-dom';
import { Menu, User } from 'lucide-react';
import { useSessionAuth } from '../../context/SessionAuthContext';
import { ConnectionState } from '../../types/api';
import { StatusBadge } from '../common/StatusBadge';

interface HeaderProps {
  connectionState: ConnectionState;
  onOpenMenu: () => void;
}

export const Header: React.FC<HeaderProps> = ({ connectionState, onOpenMenu }) => {
  const { identity } = useSessionAuth();
  const badge =
    connectionState === 'connected'
      ? { variant: 'ok' as const, label: 'Backend Connected' }
      : connectionState === 'loading'
      ? { variant: 'warn' as const, label: 'Checking Service' }
      : { variant: 'error' as const, label: 'Backend Disconnected' };

  return (
    <header className="top-header">
      <div className="header-left">
        <button
          type="button"
          className="mobile-menu-btn"
          onClick={onOpenMenu}
          aria-label="Open navigation menu"
        >
          <Menu size={18} />
        </button>
        <div>
          <p className="header-title">AcademicCore Face Engine</p>
          <p className="header-subtitle">Attendance Biometric Service Console</p>
        </div>
      </div>

      <div className="header-right">
        <StatusBadge variant={badge.variant} label={badge.label} />
        <Link
          to="/settings"
          className="profile-pill"
          style={{ textDecoration: 'none', color: 'inherit' }}
          title={identity ? `Verified ${identity.role} (${identity.user_id})` : 'Sign in with Bearer JWT in Settings'}
        >
          <User size={15} />
          <span>{identity ? `${identity.role}: ${identity.user_id}` : 'Unauthenticated'}</span>
        </Link>
      </div>
    </header>
  );
};
