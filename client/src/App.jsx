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
  const [mode, setMode] = useState('login');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState('RIDER');
  const [email, setEmail] = useState('rider');
  const [password, setPassword] = useState('rider');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res =
        mode === 'register'
          ? await authApi.register({ name, email, phone, password, role })
          : await authApi.login({ email, password });
      setAuthSession(res.data.token, res.data.user);
      onAuth(res.data.user);
      const userRole = res.data.user.role;
      navigate(userRole === 'CAPTAIN' ? '/captain' : userRole === 'ADMIN' ? '/admin' : '/rider');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={{ maxWidth: 420, margin: '40px auto', padding: '0 16px', fontFamily: 'system-ui, sans-serif' }}>
      <h2 style={{ fontSize: 22, fontWeight: 700, marginBottom: 12 }}>
        {mode === 'register' ? 'Create Rapido-Lite Account' : 'Rapido-Lite Login'}
      </h2>
      <form onSubmit={handleSubmit} style={{ display: 'grid', gap: 12 }}>
        {mode === 'register' && (
          <>
            <input
              type="text"
              placeholder="Full Name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              style={{ padding: '10px 12px', border: '1px solid #d4d4d4', borderRadius: 8 }}
            />
            <input
              type="tel"
              placeholder="Phone Number"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              required
              style={{ padding: '10px 12px', border: '1px solid #d4d4d4', borderRadius: 8 }}
            />
            <select
              value={role}
              onChange={(e) => setRole(e.target.value)}
              style={{ padding: '10px 12px', border: '1px solid #d4d4d4', borderRadius: 8 }}
            >
              <option value="RIDER">Rider</option>
              <option value="CAPTAIN">Captain</option>
            </select>
          </>
        )}
        <input
          type="text"
          placeholder="ID / Email (rider, captain, admin)"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          style={{ padding: '10px 12px', border: '1px solid #d4d4d4', borderRadius: 8 }}
        />
        <input
          type="password"
          placeholder="Password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          minLength={4}
          style={{ padding: '10px 12px', border: '1px solid #d4d4d4', borderRadius: 8 }}
        />
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" onClick={() => { setMode('login'); setEmail('rider'); setPassword('rider'); }} style={{ flex: 1, padding: '6px 8px', fontSize: 12, border: '1px solid #d4d4d4', borderRadius: 6, background: '#f9fafb', cursor: 'pointer' }}>Rider (rider/rider)</button>
          <button type="button" onClick={() => { setMode('login'); setEmail('captain'); setPassword('captain'); }} style={{ flex: 1, padding: '6px 8px', fontSize: 12, border: '1px solid #d4d4d4', borderRadius: 6, background: '#f9fafb', cursor: 'pointer' }}>Captain (captain/captain)</button>
          <button type="button" onClick={() => { setMode('login'); setEmail('admin'); setPassword('admin'); }} style={{ flex: 1, padding: '6px 8px', fontSize: 12, border: '1px solid #d4d4d4', borderRadius: 6, background: '#f9fafb', cursor: 'pointer' }}>Admin (admin/admin)</button>
        </div>
        {error && <div style={{ color: '#b91c1c', fontSize: 14 }}>{error}</div>}
        <button
          type="submit"
          disabled={loading}
          style={{ padding: '10px 16px', background: '#FFD400', color: '#111111', fontWeight: 700, borderRadius: 8, border: 'none', cursor: 'pointer' }}
        >
          {loading ? 'Please wait...' : mode === 'register' ? 'Register' : 'Sign In'}
        </button>
      </form>
      <button
        type="button"
        onClick={() => {
          setError('');
          setMode(mode === 'login' ? 'register' : 'login');
        }}
        style={{ marginTop: 12, background: 'none', border: 'none', color: '#2563EB', cursor: 'pointer', fontSize: 14, padding: 0 }}
      >
        {mode === 'login' ? 'Need an account? Register' : 'Already have an account? Sign In'}
      </button>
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
