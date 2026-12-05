import React, { useState } from 'react';
import { ConnectionState } from '../../types/api';
import { Header } from './Header';
import { Sidebar } from './Sidebar';

interface AppLayoutProps {
  connectionState: ConnectionState;
  children: React.ReactNode;
}

export const AppLayout: React.FC<AppLayoutProps> = ({ connectionState, children }) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <div className="app-shell">
      <Sidebar isOpen={mobileMenuOpen} onClose={() => setMobileMenuOpen(false)} />
      <div className="main-column">
        <Header
          connectionState={connectionState}
          onOpenMenu={() => setMobileMenuOpen(true)}
        />
        <main className="page-content">{children}</main>
      </div>
    </div>
  );
};
