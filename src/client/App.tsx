import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppProvider, useApp } from './context/AppContext';
import { Layout } from './components/Layout';
import { LoginPage } from './pages/LoginPage';
import { ForceChangeCredentialsPage } from './pages/ForceChangeCredentialsPage';
import { TaskHallPage } from './pages/TaskHallPage';
import { MyWorkspacePage } from './pages/MyWorkspacePage';
import { AdminTasksPage } from './pages/admin/AdminTasksPage';
import { AdminReviewPage } from './pages/admin/AdminReviewPage';
import { AdminSubsidiesPage } from './pages/admin/AdminSubsidiesPage';
import { AdminSettingsPage } from './pages/admin/AdminSettingsPage';

function RequireAuthGuard({ children }: { children: React.ReactNode }) {
  const { user, loading } = useApp();
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-sm text-slate-500">
        正在验证登录状态...
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  if (user.mustChangeCredentials) {
    return <Navigate to="/force-change-credentials" replace />;
  }
  return <>{children}</>;
}

function RequireAdminGuard({ children }: { children: React.ReactNode }) {
  const { user, loading } = useApp();
  if (loading) return null;
  if (!user) return <Navigate to="/login" replace />;
  if (user.mustChangeCredentials) {
    return <Navigate to="/force-change-credentials" replace />;
  }
  if (!user.isAdmin) return <Navigate to="/" replace />;
  return <>{children}</>;
}

export function App() {
  return (
    <AppProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route
            path="/force-change-credentials"
            element={<ForceChangeCredentialsPage />}
          />
          <Route path="/account/security" element={<ForceChangeCredentialsPage />} />
          <Route
            element={
              <RequireAuthGuard>
                <Layout />
              </RequireAuthGuard>
            }
          >
            <Route index element={<TaskHallPage />} />
            <Route path="workspace" element={<MyWorkspacePage />} />
            <Route
              path="admin/tasks"
              element={
                <RequireAdminGuard>
                  <AdminTasksPage />
                </RequireAdminGuard>
              }
            />
            <Route
              path="admin/reviews"
              element={
                <RequireAdminGuard>
                  <AdminReviewPage />
                </RequireAdminGuard>
              }
            />
            <Route
              path="admin/subsidies"
              element={
                <RequireAdminGuard>
                  <AdminSubsidiesPage />
                </RequireAdminGuard>
              }
            />
            <Route
              path="admin/settings"
              element={
                <RequireAdminGuard>
                  <AdminSettingsPage />
                </RequireAdminGuard>
              }
            />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AppProvider>
  );
}
