import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../../services/api.js';

export default function RiderHistory() {
  const [rides, setRides] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await api.get('/rides/history?limit=25');
        if (!cancelled) {
          setRides(res?.data?.rides || res?.data?.items || []);
        }
      } catch (err) {
        if (!cancelled) setError(err.message || 'Failed to load ride history');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="mx-auto max-w-3xl p-4 sm:p-6">
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-xl font-bold text-gray-900">Ride History</h1>
        <Link to="/rider" className="text-sm font-medium text-blue-600 hover:underline">
          Book a Ride
        </Link>
      </div>

      {loading && <p className="text-sm text-gray-500">Loading rides...</p>}
      {error && <div className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      {!loading && !error && rides.length === 0 && (
        <div className="rounded-lg border border-gray-200 bg-white p-6 text-center text-sm text-gray-500">
          No rides found yet.
        </div>
      )}

      <div className="space-y-3">
        {rides.map((ride) => (
          <div key={ride._id || ride.id} className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="rounded bg-gray-100 px-2 py-0.5 text-xs font-semibold text-gray-800">
                {ride.status}
              </span>
              <span className="text-sm font-bold text-gray-900">
                ₹{ride.finalFare ?? ride.fare ?? 0}
              </span>
            </div>
            <div className="mt-2 space-y-1 text-sm text-gray-700">
              <p><strong>Pickup:</strong> {ride.pickup?.address || `${ride.pickup?.lat}, ${ride.pickup?.lng}`}</p>
              <p><strong>Drop:</strong> {ride.drop?.address || `${ride.drop?.lat}, ${ride.drop?.lng}`}</p>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-gray-500">
              <span>{ride.createdAt ? new Date(ride.createdAt).toLocaleString() : ''}</span>
              <Link to={`/ride/${ride._id || ride.id}`} className="font-medium text-blue-600 hover:underline">
                View Details / Receipt
              </Link>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
