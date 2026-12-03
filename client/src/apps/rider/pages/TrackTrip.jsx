import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import api from '../../../services/api.js';

export default function TrackTrip() {
  const { token } = useParams();
  const [trip, setTrip] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const res = await api.get(`/rides/track/${encodeURIComponent(token)}`);
        if (active) {
          setTrip(res?.data?.trip || null);
          setError('');
        }
      } catch (err) {
        if (active) setError(err.message || 'Tracking link unavailable');
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    const interval = setInterval(load, 5000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [token]);

  return (
    <div className="mx-auto max-w-xl p-4 sm:p-6">
      <h1 className="mb-4 text-xl font-bold text-gray-900">Live Trip Tracking (Read-Only)</h1>
      {loading && <p className="text-sm text-gray-500">Loading trip status...</p>}
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      )}
      {trip && (
        <div className="space-y-3 rounded-lg border border-gray-200 bg-white p-5 shadow-sm text-sm">
          <div>
            <span className="rounded bg-blue-100 px-2 py-0.5 text-xs font-semibold text-blue-800">
              {trip.status}
            </span>
          </div>
          <p><strong>Pickup:</strong> {trip.pickup?.address || `${trip.pickup?.lat}, ${trip.pickup?.lng}`}</p>
          <p><strong>Drop:</strong> {trip.drop?.address || `${trip.drop?.lat}, ${trip.drop?.lng}`}</p>
          {trip.captain && (
            <div className="border-t pt-3">
              <p><strong>Captain:</strong> {trip.captain.firstName}</p>
              <p><strong>Bike:</strong> {trip.captain.vehicleModel} ({trip.captain.vehicleNumber})</p>
              {Array.isArray(trip.captain.location?.coordinates) && (
                <p className="text-xs text-gray-500">
                  Live Position: {trip.captain.location.coordinates[1]}, {trip.captain.location.coordinates[0]}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
