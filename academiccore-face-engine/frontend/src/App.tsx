import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppLayout } from './components/layout/AppLayout';
import { SessionAuthProvider } from './context/SessionAuthContext';
import { useBackendHealth } from './hooks/useBackendHealth';
import { DashboardPage } from './pages/DashboardPage';
import { StudentRegistrationPage } from './pages/StudentRegistrationPage';
import { FaceRecognitionPage } from './pages/FaceRecognitionPage';
import { AttendancePage } from './pages/AttendancePage';
import { SettingsPage } from './pages/SettingsPage';

export const App: React.FC = () => {
  const { state, data, error, lastCheckedAt, refresh } = useBackendHealth();
  const healthSnapshot = { state, data, error, lastCheckedAt };

  return (
    <SessionAuthProvider>
      <BrowserRouter>
        <AppLayout connectionState={state}>
          <Routes>
            <Route
              path="/"
              element={
                <DashboardPage health={healthSnapshot} onRefreshHealth={refresh} />
              }
            />
            <Route path="/registration" element={<StudentRegistrationPage />} />
            <Route path="/recognition" element={<FaceRecognitionPage />} />
            <Route path="/attendance" element={<AttendancePage />} />
            <Route
              path="/settings"
              element={
                <SettingsPage health={healthSnapshot} onRefreshHealth={refresh} />
              }
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </AppLayout>
      </BrowserRouter>
    </SessionAuthProvider>
  );
};

export default App;
