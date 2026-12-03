import React, { useState } from 'react';
import { Link, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { authApi, clearAuthSession, getStoredUser, setAuthSession } from './services/api.js';
import CaptainOnboardingPage from './apps/captain/pages/CaptainOnboardingPage.jsx';
import CaptainHomePage from './apps/captain/pages/CaptainHomePage.jsx';
import CaptainActiveRidePage from './apps/captain/pages/CaptainActiveRidePage.jsx';
import CaptainEarningsPage from './apps/captain/pages/CaptainEarningsPage.jsx';
import AdminDashboardPage from './apps/admin/pages/AdminDashboardPage.jsx';

function LoginPage({ onAuth }) {
  const navigate = useNavigate();
  const [email, setEmail] = useState('rider@rapido.local');
  const [password, setPassword] = useState('Rider@123');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await authApi.login({ email, password });
      setAuthSession(res.data.token, res.data.user);
      onAuth(res.data.user);
      const role = res.data.user.role;
      navigate(role === 'CAPTAIN' ? '/captain' : role === 'ADMIN' ? '/admin' : '/rider');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={{ maxWidth: 420, margin: '40px auto', fontFamily: 'system-ui, sans-serif' }}>
      <h2>Rapido-Lite Login</h2>
      <form onSubmit={handleSubmit} style={{ display: 'grid', gap: 12 }}>
        <input
          type="email"
          placeholder="Email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        <input
          type="password"
          placeholder="Password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
        {error && <div style={{ color: '#b91c1c', fontSize: 14 }}>{error}</div>}
        <button type="submit" disabled={loading}>
          {loading ? 'Signing in...' : 'Sign In'}
        </button>
      </form>
    </div>
  );
}

function ModulePlaceholder({ title, owner, description }) {
  return (
    <div style={{ maxWidth: 720, margin: '32px auto', padding: 20, border: '1px solid #e5e7eb', borderRadius: 8, fontFamily: 'system-ui, sans-serif' }}>
      <h2>{title}</h2>
      <p><strong>Module Owner:</strong> {owner}</p>
      <p>{description}</p>
    </div>
  );
}

function ProtectedRoute({ user, allowedRoles, children }) {
  if (!user) return <Navigate to="/login" replace />;
  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return <Navigate to="/login" replace />;
  }
  return children;
}

export default function App() {
  const [user, setUser] = useState(() => getStoredUser());

  function handleLogout() {
    clearAuthSession();
    setUser(null);
  }

  return (
    <div>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 24px', borderBottom: '1px solid #e5e7eb', fontFamily: 'system-ui, sans-serif' }}>
        <nav style={{ display: 'flex', gap: 16 }}>
          <strong>Rapido-Lite</strong>
          <Link to="/rider">Rider</Link>
          <Link to="/captain">Captain</Link>
          <Link to="/captain/onboard">Apply as captain</Link>
          <Link to="/admin">Admin</Link>
        </nav>
        <div>
          {user ? (
            <span style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
              <span>{user.name} ({user.role})</span>
              <button onClick={handleLogout}>Logout</button>
            </span>
          ) : (
            <Link to="/login">Login</Link>
          )}
        </div>
      </header>

      <Routes>
        <Route path="/login" element={<LoginPage onAuth={setUser} />} />
        <Route path="/captain/onboard" element={<CaptainOnboardingPage onAuth={setUser} user={user} />} />
        <Route
          path="/rider"
          element={
            <ProtectedRoute user={user} allowedRoles={['RIDER', 'ADMIN']}>
              <ModulePlaceholder
                title="Rider Application"
                owner="Person 3"
                description="Waiting for Person 3's Rider & Map components. Shared API client and Socket.io contracts are ready."
              />
            </ProtectedRoute>
          }
        />
        <Route
          path="/captain"
          element={
            <ProtectedRoute user={user} allowedRoles={['CAPTAIN', 'ADMIN']}>
              <CaptainHomePage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/captain/ride/:id"
          element={
            <ProtectedRoute user={user} allowedRoles={['CAPTAIN', 'ADMIN']}>
              <CaptainActiveRidePage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/captain/earnings"
          element={
            <ProtectedRoute user={user} allowedRoles={['CAPTAIN', 'ADMIN']}>
              <CaptainEarningsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin"
          element={
            <ProtectedRoute user={user} allowedRoles={['ADMIN']}>
              <AdminDashboardPage />
            </ProtectedRoute>
          }
        />
        <Route path="*" element={<Navigate to={user ? '/rider' : '/login'} replace />} />
      </Routes>
    </div>
  );
}
