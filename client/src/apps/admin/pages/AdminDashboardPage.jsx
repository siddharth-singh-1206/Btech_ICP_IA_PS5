import { useCallback, useEffect, useMemo, useState } from 'react';
import LocationMap from '../../captain/components/LocationMap';
import { adminApi } from '../services/adminApi';
import { connectAdminSocket } from '../services/adminSocket';

const settingFields = [
  ['baseFare', 'Base fare'],
  ['perKmFare', 'Per kilometre'],
  ['perMinuteFare', 'Per minute'],
  ['minimumFare', 'Minimum fare'],
  ['captainSharePercentage', 'Captain share (%)'],
  ['surgeCap', 'Surge cap'],
  ['cancellationFee', 'Cancellation fee'],
];

export default function AdminDashboardPage() {
  const [stats, setStats] = useState(null);
  const [live, setLive] = useState({ captains: [], rides: null, rideDataAvailable: false });
  const [captains, setCaptains] = useState([]);
  const [settings, setSettings] = useState(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [approvalFilter, setApprovalFilter] = useState('PENDING');
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [socketError, setSocketError] = useState('');
  const [notice, setNotice] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [selectedCaptain, setSelectedCaptain] = useState(null);
  const [rejectReasonById, setRejectReasonById] = useState({});

  const refresh = useCallback(async () => {
    setError('');
    try {
      const [nextStats, nextLive, nextCaptains, nextSettings] = await Promise.all([
        adminApi.stats(),
        adminApi.live(statusFilter),
        adminApi.captains(approvalFilter),
        adminApi.settings(),
      ]);
      setStats(nextStats);
      setLive(nextLive);
      setCaptains(nextCaptains.captains || []);
      setSettings(nextSettings.settings);
    } catch (requestError) {
      setError(requestError.message);
    }
  }, [approvalFilter, statusFilter]);

  useEffect(() => { refresh(); }, [refresh]);

  useEffect(() => {
    const socket = connectAdminSocket();
    const handleLiveEvent = (event = {}) => {
      if (event.type === 'CAPTAIN_LOCATION' && event.data?.captainId) {
        const { captainId, lat, lng } = event.data;
        setLive((current) => {
          return {
            ...current,
            captains: current.captains.map((captain) => captain.id === captainId
              ? { ...captain, location: { type: 'Point', coordinates: [lng, lat] }, lastLocationAt: event.timestamp }
              : captain),
          };
        });
      } else {
        refresh();
      }
    };
    const handleConnectError = () => setSocketError('Live updates could not authenticate. Check the admin session and reconnect.');
    const handleConnect = () => setSocketError('');
    const handleDisconnect = () => setSocketError('Live updates disconnected. Reconnecting…');

    socket.on('admin:live', handleLiveEvent);
    socket.on('connect_error', handleConnectError);
    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    const timer = window.setInterval(refresh, 15000);
    return () => {
      window.clearInterval(timer);
      socket.off('admin:live', handleLiveEvent);
      socket.off('connect_error', handleConnectError);
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.disconnect();
    };
  }, [refresh]);

  async function captainAction(captain, action) {
    setNotice('');
    setError('');
    try {
      if (action === 'approve' || action === 'reject') {
        const reason = action === 'reject' ? rejectReasonById[captain.id] || '' : undefined;
        await adminApi.updateApproval(
          captain.id,
          action === 'approve' ? 'APPROVED' : 'REJECTED',
          reason
        );
      } else {
        await adminApi.setBlocked(captain.id, action === 'block');
      }
      const message = {
        approve: 'approved',
        reject: 'rejected',
        block: 'blocked',
        unblock: 'unblocked',
      }[action];
      setNotice(`Captain ${message}.`);
      if (selectedCaptain?.id === captain.id) setSelectedCaptain(null);
      await refresh();
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  async function inspectCaptain(captain) {
    setError('');
    try {
      const result = await adminApi.captainDetail(captain.id);
      setSelectedCaptain(result.captain || captain);
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  async function saveSettings(event) {
    event.preventDefault();
    setNotice('');
    setError('');
    setSavingSettings(true);
    try {
      const payload = Object.fromEntries(settingFields.map(([key]) => [key, Number(settings[key])]));
      const result = await adminApi.updateSettings(payload);
      setSettings(result.settings);
      setNotice('Pricing settings saved.');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSavingSettings(false);
    }
  }

  const filteredCaptains = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return captains;
    return captains.filter((captain) =>
      [captain.name, captain.email, captain.phone, captain.vehicleNumber]
        .some((value) => String(value || '').toLowerCase().includes(needle))
    );
  }, [captains, search]);

  const kpis = [
    ['Active rides', stats?.activeRides, 'activeRides'],
    ['Online captains', stats?.onlineCaptains, 'onlineCaptains'],
    ['Average match time', stats?.averageMatchTime == null ? null : `${stats.averageMatchTime} sec`, 'averageMatchTime'],
    ['Cancellations', stats?.cancellations, 'cancellations'],
  ];
  const points = (live.captains || []).flatMap((captain) => {
    const coordinates = captain.location?.coordinates;
    if (!Array.isArray(coordinates) || coordinates.length !== 2 || coordinates.every((coordinate) => coordinate === 0)) return [];
    return [{
      latitude: coordinates[1],
      longitude: coordinates[0],
      title: captain.name || 'Captain',
      subtitle: `${captain.status} · ${captain.approvalStatus}`,
    }];
  });

  return (
    <main className="mx-auto max-w-[1400px] space-y-6 px-4 py-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm font-bold uppercase tracking-widest text-gray-500">Rapido-lite · Operations</p>
          <h1 className="text-3xl font-black text-[#111111]">Admin dashboard</h1>
        </div>
        <button onClick={refresh} className="rounded-xl border border-gray-300 bg-white px-4 py-2 font-bold">Refresh</button>
      </header>
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {socketError && <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{socketError}</p>}
      {notice && <p role="status" className="rounded-xl bg-green-50 p-3 text-sm text-green-800">{notice}</p>}

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {kpis.map(([label, value, metric]) => (
          <article key={label} className="rounded-2xl bg-white p-5 shadow-sm">
            <p className="text-sm font-semibold text-gray-500">{label}</p>
            <p className="mt-2 text-3xl font-black">{value ?? '—'}</p>
            {stats?.unavailableMetrics?.includes(metric) && <p className="mt-1 text-xs text-amber-800">Ride metrics unavailable</p>}
          </article>
        ))}
      </section>

      <div className="grid gap-6 xl:grid-cols-[1.4fr_1fr]">
        {selectedCaptain && (
        <section className="rounded-2xl border border-gray-300 bg-white p-5 shadow-md space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-black">Application Review: {selectedCaptain.name || selectedCaptain.id}</h2>
            <button onClick={() => setSelectedCaptain(null)} className="rounded-lg border border-gray-300 px-3 py-1 text-xs font-bold">Close</button>
          </div>
          <p className="text-sm text-gray-700">{selectedCaptain.email} · {selectedCaptain.phone}</p>
          <p className="text-sm text-gray-700">
            Vehicle: {selectedCaptain.vehicleNumber} · {selectedCaptain.vehicleModel} ({selectedCaptain.vehicleColour})
          </p>
          <p className="text-xs text-gray-500">
            Submitted: {selectedCaptain.createdAt ? new Date(selectedCaptain.createdAt).toLocaleString() : '—'}
            {selectedCaptain.reviewedAt ? ` · Reviewed: ${new Date(selectedCaptain.reviewedAt).toLocaleString()}` : ''}
          </p>
          {selectedCaptain.drivingLicence?.dataUrl && (
            <div className="space-y-1">
              <p className="text-xs font-bold uppercase text-gray-500">
                Driving Licence ({selectedCaptain.drivingLicence.fileName})
              </p>
              {selectedCaptain.drivingLicence.contentType?.startsWith('image/') ? (
                <img src={selectedCaptain.drivingLicence.dataUrl} alt="Driving licence" className="max-h-64 rounded-xl border border-gray-200" />
              ) : (
                <a href={selectedCaptain.drivingLicence.dataUrl} download={selectedCaptain.drivingLicence.fileName || 'licence.pdf'} className="inline-block rounded-lg bg-[#FFD400] px-3 py-1.5 text-xs font-bold">
                  Download Document
                </a>
              )}
            </div>
          )}
        </section>
      )}

      <section className="rounded-2xl bg-white p-5 shadow-sm">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-black">Live operations</h2>
              <p className="text-sm text-gray-500">Captain positions refresh live and every 15 seconds.</p>
            </div>
            <label className="text-sm font-bold">Captain status
              <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="ml-2 rounded-lg border border-gray-300 p-2">
                <option value="">All statuses</option>
                <option value="ONLINE">Online</option>
                <option value="OFFLINE">Offline</option>
                <option value="ON_TRIP">On trip</option>
              </select>
            </label>
          </div>
          <LocationMap points={points} className="h-[360px] w-full" />
          {!live.rideDataAvailable && (
            <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
              {live.unavailableReason || 'Ride details are unavailable until Person 2 provides the ride API/model.'}
            </p>
          )}
          {live.rideDataAvailable && !live.rides?.length && <p className="mt-3 text-sm text-gray-500">No active rides.</p>}
          {live.rides?.map((ride) => (
            <div key={ride.id || ride._id} className="mt-3 rounded-xl bg-gray-50 p-3 text-sm">
              <strong>Ride {ride.id || ride._id}</strong> · {ride.status}
            </div>
          ))}
        </section>

        {selectedCaptain && (
        <section className="rounded-2xl border border-gray-300 bg-white p-5 shadow-md space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-black">Application Review: {selectedCaptain.name || selectedCaptain.id}</h2>
            <button onClick={() => setSelectedCaptain(null)} className="rounded-lg border border-gray-300 px-3 py-1 text-xs font-bold">Close</button>
          </div>
          <p className="text-sm text-gray-700">{selectedCaptain.email} · {selectedCaptain.phone}</p>
          <p className="text-sm text-gray-700">
            Vehicle: {selectedCaptain.vehicleNumber} · {selectedCaptain.vehicleModel} ({selectedCaptain.vehicleColour})
          </p>
          <p className="text-xs text-gray-500">
            Submitted: {selectedCaptain.createdAt ? new Date(selectedCaptain.createdAt).toLocaleString() : '—'}
            {selectedCaptain.reviewedAt ? ` · Reviewed: ${new Date(selectedCaptain.reviewedAt).toLocaleString()}` : ''}
          </p>
          {selectedCaptain.drivingLicence?.dataUrl && (
            <div className="space-y-1">
              <p className="text-xs font-bold uppercase text-gray-500">
                Driving Licence ({selectedCaptain.drivingLicence.fileName})
              </p>
              {selectedCaptain.drivingLicence.contentType?.startsWith('image/') ? (
                <img src={selectedCaptain.drivingLicence.dataUrl} alt="Driving licence" className="max-h-64 rounded-xl border border-gray-200" />
              ) : (
                <a href={selectedCaptain.drivingLicence.dataUrl} download={selectedCaptain.drivingLicence.fileName || 'licence.pdf'} className="inline-block rounded-lg bg-[#FFD400] px-3 py-1.5 text-xs font-bold">
                  Download Document
                </a>
              )}
            </div>
          )}
        </section>
      )}

      <section className="rounded-2xl bg-white p-5 shadow-sm">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-black">Captain management</h2>
            <select value={approvalFilter} onChange={(event) => setApprovalFilter(event.target.value)} className="rounded-lg border border-gray-300 p-2 text-sm">
              <option value="PENDING">Pending</option>
              <option value="APPROVED">Approved</option>
              <option value="REJECTED">Rejected</option>
              <option value="BLOCKED">Blocked</option>
              <option value="">All applications</option>
            </select>
          </div>
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name, email, phone, vehicle"
            className="mb-3 min-h-11 w-full rounded-lg border border-gray-300 px-3 text-sm" />
          <div className="max-h-[520px] space-y-3 overflow-y-auto">
            {filteredCaptains.map((captain) => {
              const approvalStatus = captain.isBlocked ? 'BLOCKED' : captain.approvalStatus;
              return (
              <article key={captain.id} className="rounded-xl border border-gray-200 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="font-black">{captain.name || 'Captain'}</h3>
                    <p className="text-sm text-gray-600">{captain.email} · {captain.phone}</p>
                    <p className="mt-2 text-xs text-gray-500">
                      {captain.vehicleNumber} · {captain.vehicleModel} · {captain.vehicleColour}
                    </p>
                    <p className="mt-1 text-xs text-gray-500">Availability: {captain.status}</p>
                    {captain.rejectionReason && (
                      <p className="mt-1 text-xs text-red-600">Reason: {captain.rejectionReason}</p>
                    )}
                  </div>
                  <span className="rounded-full bg-gray-100 px-2.5 py-1 text-xs font-bold">{approvalStatus}</span>
                </div>
                {captain.approvalStatus === 'PENDING' && (
                  <input
                    type="text"
                    value={rejectReasonById[captain.id] || ''}
                    onChange={(e) => setRejectReasonById({ ...rejectReasonById, [captain.id]: e.target.value })}
                    placeholder="Optional rejection reason"
                    className="mt-2.5 min-h-9 w-full rounded-lg border border-gray-300 px-2.5 text-xs"
                  />
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  <button onClick={() => inspectCaptain(captain)} className="rounded-lg border border-gray-300 px-3 py-2 text-sm font-bold">Review</button>
                  {!captain.isBlocked && captain.approvalStatus !== 'APPROVED' && (
                    <button onClick={() => captainAction(captain, 'approve')} className="rounded-lg bg-green-600 px-3 py-2 text-sm font-bold text-white">Approve</button>
                  )}
                  {captain.approvalStatus === 'PENDING' && (
                    <button onClick={() => captainAction(captain, 'reject')} className="rounded-lg border border-gray-300 px-3 py-2 text-sm font-bold">Reject</button>
                  )}
                  {captain.approvalStatus === 'APPROVED' && !captain.isBlocked && (
                    <button onClick={() => captainAction(captain, 'block')} className="rounded-lg bg-red-600 px-3 py-2 text-sm font-bold text-white">Block</button>
                  )}
                  {captain.isBlocked && (
                    <button onClick={() => captainAction(captain, 'unblock')} className="rounded-lg bg-green-600 px-3 py-2 text-sm font-bold text-white">Unblock</button>
                  )}
                </div>
              </article>
              );
            })}
            {!filteredCaptains.length && <p className="rounded-xl bg-gray-50 p-4 text-sm text-gray-500">No captains match this filter.</p>}
          </div>
        </section>
      </div>

      {selectedCaptain && (
        <section className="rounded-2xl border border-gray-300 bg-white p-5 shadow-md space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-black">Application Review: {selectedCaptain.name || selectedCaptain.id}</h2>
            <button onClick={() => setSelectedCaptain(null)} className="rounded-lg border border-gray-300 px-3 py-1 text-xs font-bold">Close</button>
          </div>
          <p className="text-sm text-gray-700">{selectedCaptain.email} · {selectedCaptain.phone}</p>
          <p className="text-sm text-gray-700">
            Vehicle: {selectedCaptain.vehicleNumber} · {selectedCaptain.vehicleModel} ({selectedCaptain.vehicleColour})
          </p>
          <p className="text-xs text-gray-500">
            Submitted: {selectedCaptain.createdAt ? new Date(selectedCaptain.createdAt).toLocaleString() : '—'}
            {selectedCaptain.reviewedAt ? ` · Reviewed: ${new Date(selectedCaptain.reviewedAt).toLocaleString()}` : ''}
          </p>
          {selectedCaptain.drivingLicence?.dataUrl && (
            <div className="space-y-1">
              <p className="text-xs font-bold uppercase text-gray-500">
                Driving Licence ({selectedCaptain.drivingLicence.fileName})
              </p>
              {selectedCaptain.drivingLicence.contentType?.startsWith('image/') ? (
                <img src={selectedCaptain.drivingLicence.dataUrl} alt="Driving licence" className="max-h-64 rounded-xl border border-gray-200" />
              ) : (
                <a href={selectedCaptain.drivingLicence.dataUrl} download={selectedCaptain.drivingLicence.fileName || 'licence.pdf'} className="inline-block rounded-lg bg-[#FFD400] px-3 py-1.5 text-xs font-bold">
                  Download Document
                </a>
              )}
            </div>
          )}
        </section>
      )}

      <section className="rounded-2xl bg-white p-5 shadow-sm">
        <h2 className="mb-4 text-xl font-black">Pricing settings</h2>
        {settings && (
          <form onSubmit={saveSettings} className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {settingFields.map(([key, label]) => (
              <label key={key} className="text-sm font-bold">{label}
                <input type="number" min="0" step="0.01" value={settings[key] ?? ''} required
                  onChange={(event) => setSettings({ ...settings, [key]: event.target.value })}
                  className="mt-1 block min-h-11 w-full rounded-lg border border-gray-300 px-3 font-normal" />
              </label>
            ))}
            <button disabled={savingSettings} className="min-h-11 rounded-xl bg-[#FFD400] px-5 font-black disabled:opacity-60">
              {savingSettings ? 'Saving…' : 'Save pricing'}
            </button>
          </form>
        )}
        {!settings && !error && <p className="text-sm text-gray-500">Loading settings…</p>}
      </section>
    </main>
  );
}
