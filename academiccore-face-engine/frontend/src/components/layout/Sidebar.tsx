import React from 'react';
import { NavLink } from 'react-router-dom';
import {
  LayoutDashboard,
  Lock,
  UserPlus,
  ScanFace,
  CalendarCheck,
  Settings,
  ShieldCheck
} from 'lucide-react';
import { useSessionAuth } from '../../context/SessionAuthContext';

interface SidebarProps {
  isOpen: boolean;
  onClose: () => void;
}

const navItems = [
  { to: '/', label: 'Overview', icon: LayoutDashboard, end: true, requiredPermission: null },
  { to: '/registration', label: 'Student Registration', icon: UserPlus, end: false, requiredPermission: 'face:embedding' },
  { to: '/recognition', label: 'Face Recognition', icon: ScanFace, end: false, requiredPermission: 'group:analyze' },
  { to: '/attendance', label: 'Attendance', icon: CalendarCheck, end: false, requiredPermission: 'attendance:self_read' },
  { to: '/settings', label: 'Settings', icon: Settings, end: false, requiredPermission: null }
];

export const Sidebar: React.FC<SidebarProps> = ({ isOpen, onClose }) => {
  const { hasPermission } = useSessionAuth();
  return (
    <>
      <div
        className={`sidebar-backdrop ${isOpen ? 'open' : ''}`}
        onClick={onClose}
        aria-hidden="true"
      />
      <aside className={`sidebar ${isOpen ? 'open' : ''}`} aria-label="Primary Navigation">
        <div>
          <div className="sidebar-brand">
            <div className="brand-mark">
              <ShieldCheck size={20} />
            </div>
            <div>
              <h1 className="brand-title">AcademicCore</h1>
              <p className="brand-subtitle">Face Recognition Engine</p>
            </div>
          </div>

          <nav className="sidebar-nav">
            <div className="nav-section-label">Workspace</div>
            {navItems.map(item => {
              const Icon = item.icon;
              const locked = Boolean(item.requiredPermission && !hasPermission(item.requiredPermission));
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onClick={onClose}
                  className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
                >
                  <Icon size={17} />
                  <span style={{ flex: 1 }}>{item.label}</span>
                  {locked && <Lock size={13} aria-label="Requires permission" />}
                </NavLink>
              );
            })}
          </nav>
        </div>

        <div className="sidebar-footer">
          <strong>Phase 1 Foundation</strong>
          <span>Isolated service architecture</span>
        </div>
      </aside>
    </>
  );
};
