import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { captainApi } from '../services/captainApi';

export default function CaptainActiveRidePage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [otp, setOtp] = useState('');
  const [ride, setRide] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [completed, setCompleted] = useState(false);

  useEffect(() => {
    let active = true;
    captainApi.ride(id)
      .then((result) => { if (active) setRide(result.ride || result); })
      .catch((requestError) => { if (active) setError(requestError.message); });
    return () => { active = false; };
  }, [id]);

  async function transition(action) {
    setError('');
    setBusy(true);
    try {
      const result = action === 'arrive'
        ? await captainApi.arrive(id)
        : action === 'start'
          ? await captainApi.start(id, otp)
          : await captainApi.complete(id);
      const updatedRide = result.ride || (result.status ? result : await captainApi.ride(id));
      setRide(updatedRide.ride || updatedRide);
      if (action === 'complete') setCompleted(true);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  const rideStatus = ride?.status;
  const canArrive = rideStatus === 'ASSIGNED';
  const canStart = rideStatus === 'ARRIVING';
  const canComplete = rideStatus === 'IN_PROGRESS';

  return (
    <main className="mx-auto max-w-xl space-y-4 px-4 py-6">
      <a href="/captain" className="text-sm font-bold underline">← Captain home</a>
      <h1 className="text-3xl font-black">Active ride</h1>
      <section className="space-y-4 rounded-3xl bg-white p-5">
        <p><span className="block text-xs font-bold uppercase text-gray-500">Ride</span><strong>{id}</strong></p>
        <p><span className="block text-xs font-bold uppercase text-gray-500">Pickup</span><strong>{ride?.pickup?.address || ride?.pickup?.name || 'Ride pickup'}</strong></p>
        <p><span className="block text-xs font-bold uppercase text-gray-500">Drop</span><strong>{ride?.drop?.address || ride?.drop?.name || 'Ride destination'}</strong></p>
        {(ride?.distanceKm || ride?.durationMin) && <p className="text-sm text-gray-600">Route: {ride.distanceKm ?? '—'} km · {ride.durationMin ?? '—'} min</p>}
        {ride?.fare != null && <p><span className="block text-xs font-bold uppercase text-gray-500">Fare</span><strong>₹{ride.fare}</strong></p>}
        {ride?.paymentStatus && <p><span className="block text-xs font-bold uppercase text-gray-500">Payment</span><strong>{ride.paymentStatus}</strong></p>}
        {ride?.rider?.name && <p><span className="block text-xs font-bold uppercase text-gray-500">Rider</span><strong>{ride.rider.name}</strong></p>}
        <p><span className="block text-xs font-bold uppercase text-gray-500">Ride status</span><strong>{rideStatus || 'Loading…'}</strong></p>
        <a target="_blank" rel="noreferrer" href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(ride?.pickup?.address || '')}`}
          className="block rounded-xl border border-gray-200 p-3 text-center font-bold">Navigate to pickup</a>
        {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        <button disabled={busy || !canArrive} onClick={() => transition('arrive')}
          className="min-h-12 w-full rounded-xl bg-[#FFD400] font-black text-[#111111] disabled:opacity-40">
          {rideStatus === 'ARRIVING' || rideStatus === 'IN_PROGRESS' || rideStatus === 'COMPLETED' ? 'Arrived at pickup' : 'Mark arrived at pickup'}
        </button>
        <label className="block text-sm font-bold">Rider OTP
          <input inputMode="numeric" autoComplete="one-time-code" value={otp} onChange={(event) => setOtp(event.target.value)}
            className="mt-1 block min-h-12 w-full rounded-xl border border-gray-300 px-3 text-lg tracking-[0.3em]" />
        </label>
        <button disabled={busy || !canStart || otp.trim().length < 4} onClick={() => transition('start')}
          className="min-h-12 w-full rounded-xl bg-[#111111] font-black text-white disabled:opacity-40">Verify OTP and start ride</button>
        <button disabled={busy || !canComplete} onClick={() => transition('complete')}
          className="min-h-12 w-full rounded-xl border-2 border-[#111111] font-black">Complete ride</button>
        {completed && (
          <div role="status" className="rounded-xl bg-green-50 p-4 text-green-900">
            <p className="font-black">Ride completed</p>
            <p>Final fare: {ride?.fare == null ? 'Provided by the ride service' : `₹${ride.fare}`}</p>
            {ride?.paymentStatus && <p>Payment: {ride.paymentStatus}</p>}
            <button type="button" onClick={() => navigate('/captain')} className="mt-2 font-bold underline">Return to captain home</button>
          </div>
        )}
      </section>
      <p className="text-xs text-gray-500">Ride state and fare are controlled by Person 2’s ride service.</p>
    </main>
  );
}
