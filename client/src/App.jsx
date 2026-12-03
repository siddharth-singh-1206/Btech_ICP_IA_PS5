import React, { useState } from 'react';
import { Link, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { authApi, clearAuthSession, getStoredUser, setAuthSession } from './services/api.js';
import CaptainOnboardingPage from './apps/captain/pages/CaptainOnboardingPage.jsx';
import CaptainHomePage from './apps/captain/pages/CaptainHomePage.jsx';
import CaptainActiveRidePage from './apps/captain/pages/CaptainActiveRidePage.jsx';
import CaptainEarningsPage from './apps/captain/pages/CaptainEarningsPage.jsx';
import AdminDashboardPage from './apps/admin/pages/AdminDashboardPage.jsx';
import RiderHome from './apps/rider/pages/RiderHome.jsx';
import FareEstimate from './apps/rider/pages/FareEstimate.jsx';
import ActiveRide from './apps/rider/pages/ActiveRide.jsx';
import RiderHistory from './apps/rider/pages/RiderHistory.jsx';
import RiderWallet from './apps/rider/pages/RiderWallet.jsx';
import TrackTrip from './apps/rider/pages/TrackTrip.jsx';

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
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 px-4 py-3 font-sans">
        <nav className="flex flex-wrap items-center gap-4 text-sm">
          <strong>Rapido-Lite</strong>
          <Link to="/rider">Rider</Link>
          <Link to="/history">History</Link>
          <Link to="/wallet">Wallet</Link>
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
          path="/"
          element={
            <ProtectedRoute user={user} allowedRoles={['RIDER', 'ADMIN']}>
              <RiderHome />
            </ProtectedRoute>
          }
        />
        <Route
          path="/rider"
          element={
            <ProtectedRoute user={user} allowedRoles={['RIDER', 'ADMIN']}>
              <RiderHome />
            </ProtectedRoute>
          }
        />
        <Route
          path="/ride/estimate"
          element={
            <ProtectedRoute user={user} allowedRoles={['RIDER', 'ADMIN']}>
              <FareEstimate />
            </ProtectedRoute>
          }
        />
        <Route
          path="/ride/:id"
          element={
            <ProtectedRoute user={user} allowedRoles={['RIDER', 'ADMIN']}>
              <ActiveRide />
            </ProtectedRoute>
          }
        />
        <Route
          path="/history"
          element={
            <ProtectedRoute user={user} allowedRoles={['RIDER', 'ADMIN']}>
              <RiderHistory />
            </ProtectedRoute>
          }
        />
        <Route
          path="/wallet"
          element={
            <ProtectedRoute user={user} allowedRoles={['RIDER', 'ADMIN']}>
              <RiderWallet />
            </ProtectedRoute>
          }
        />
        <Route path="/track/:token" element={<TrackTrip />} />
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
