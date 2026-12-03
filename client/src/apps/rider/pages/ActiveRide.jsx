import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import RouteMap from '../components/RouteMap.jsx';
import { cancelRide, getRideById, payForRide, submitRideRating } from '../services/rideService.js';
import { createSocketClient, getAuthToken } from '../../../services/api.js';
import { fetchRoute } from '../../../map/Routing.js';
import { formatDurationMin, isValidPoint, normalizePoint } from '../../../map/MapUtils.js';

const LOCATION_STALE_MS = 30 * 1000;

let sharedSocket = null;
let sharedSocketToken = null;

function getSharedRiderSocket() {
  const token = getAuthToken();
  if (!token) return null;

  if (sharedSocket && sharedSocketToken === token) {
    if (!sharedSocket.connected) {
      sharedSocket.connect();
    }
    return sharedSocket;
  }

  if (sharedSocket) {
    sharedSocket.disconnect();
  }

  sharedSocketToken = token;
  sharedSocket = createSocketClient(token);
  return sharedSocket;
}

const CANCELLABLE_STATUSES = new Set(['SEARCHING', 'ASSIGNED', 'ARRIVING']);

const RIDE_TIMELINE_STEPS = [
  { key: 'SEARCHING', label: 'Searching' },
  { key: 'ASSIGNED', label: 'Assigned' },
  { key: 'ARRIVING', label: 'Arriving' },
  { key: 'IN_PROGRESS', label: 'In Progress' },
  { key: 'COMPLETED', label: 'Completed' },
];

const STATUS_BADGE_MAP = {
  SEARCHING: { label: 'Searching for Captain', classes: 'bg-[#FFD400] text-[#111111]' },
  ASSIGNED: { label: 'Captain Assigned', classes: 'bg-[#2563EB] text-[#FFFFFF]' },
  ARRIVING: { label: 'Captain Arriving', classes: 'bg-[#2563EB] text-[#FFFFFF]' },
  IN_PROGRESS: { label: 'Ride in Progress', classes: 'bg-[#16A34A] text-[#FFFFFF]' },
  COMPLETED: { label: 'Ride Completed', classes: 'bg-[#16A34A] text-[#FFFFFF]' },
  CANCELLED: { label: 'Ride Cancelled', classes: 'bg-[#DC2626] text-[#FFFFFF]' },
  NO_CAPTAIN: { label: 'No Captain Available', classes: 'bg-[#DC2626] text-[#FFFFFF]' },
};

export default function ActiveRide() {
  const { id: rideId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();

  const navState = location.state || {};
  const [ride, setRide] = useState(navState.ride || null);
  const [routeInfo, setRouteInfo] = useState(navState.routeInfo || null);
  const [isLoading, setIsLoading] = useState(!navState.ride);
  const [error, setError] = useState('');
  const [isNotFound, setIsNotFound] = useState(false);

  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [cancelError, setCancelError] = useState('');
  const [cancelSuccess, setCancelSuccess] = useState('');
  const [isPaying, setIsPaying] = useState(false);
  const [paymentMessage, setPaymentMessage] = useState('');
  const [ratingValue, setRatingValue] = useState(5);
  const [ratingComment, setRatingComment] = useState('');
  const [isSubmittingRating, setIsSubmittingRating] = useState(false);
  const [ratingMessage, setRatingMessage] = useState('');
  const [socketStatus, setSocketStatus] = useState('connecting');
  const [liveCaptainLocation, setLiveCaptainLocation] = useState(null);
  const [lastLocationAt, setLastLocationAt] = useState(null);
  const [isLocationStale, setIsLocationStale] = useState(false);

  const loadRide = useCallback(async (signal) => {
    if (!rideId) {
      setIsNotFound(true);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setError('');
    setIsNotFound(false);

    try {
      const data = await getRideById(rideId, { signal });
      setRide(data);
      if (data?.captain?.location) {
        setLastLocationAt((prev) => prev || Date.now());
      }
    } catch (err) {
      if (err?.name === 'AbortError' || err?.code === 'ERR_CANCELED') {
        return;
      }
      if (err?.status === 404 || err?.code === 'NOT_FOUND') {
        setIsNotFound(true);
        setRide(null);
      } else {
        setError(err?.message || 'Unable to load ride details.');
      }
    } finally {
      setIsLoading(false);
    }
  }, [rideId]);

  useEffect(() => {
    const controller = new AbortController();
    loadRide(controller.signal);
    return () => controller.abort();
  }, [loadRide]);

  // Subscribe to live ride updates and captain location via shared Socket.io client
  useEffect(() => {
    if (!rideId) return;

    const socket = getSharedRiderSocket();
    if (!socket) {
      setSocketStatus('disconnected');
      return;
    }

    setSocketStatus(socket.connected ? 'connected' : 'connecting');
    let hadDisconnect = false;

    function handleConnect() {
      setSocketStatus('connected');
      if (hadDisconnect) {
        hadDisconnect = false;
        loadRide();
      }
    }

    function handleDisconnect() {
      hadDisconnect = true;
      setSocketStatus('disconnected');
    }

    function handleConnectError() {
      hadDisconnect = true;
      setSocketStatus('error');
    }

    function handleRideUpdate(payload) {
      if (!payload || (payload.rideId && String(payload.rideId) !== String(rideId))) {
        return;
      }

      setRide((prev) => {
        const base = prev || { id: String(rideId) };
        const nextCaptain =
          payload.captain === null
            ? null
            : payload.captain
              ? { ...(typeof base.captain === 'object' ? base.captain : {}), ...payload.captain }
              : base.captain;

        return {
          ...base,
          status: payload.status ?? base.status,
          captain: nextCaptain,
          eta: payload.eta !== undefined ? payload.eta : base.eta,
          otp: payload.otp !== undefined ? payload.otp : base.otp,
        };
      });

      if (payload.captain?.location) {
        const pt = normalizePoint(payload.captain.location);
        if (pt) {
          setLiveCaptainLocation(pt);
          setLastLocationAt(Date.now());
          setIsLocationStale(false);
        }
      }
    }

    function handleRideLocation(payload) {
      if (!payload || !payload.rideId || String(payload.rideId) !== String(rideId)) {
        return;
      }

      const pt = normalizePoint(payload.location || payload);
      if (pt) {
        setLiveCaptainLocation(pt);
        setLastLocationAt(Date.now());
        setIsLocationStale(false);
      }

      if (payload.eta !== undefined && payload.eta !== null) {
        setRide((prev) => (prev ? { ...prev, eta: payload.eta } : prev));
      }
    }

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('connect_error', handleConnectError);
    socket.on('ride:update', handleRideUpdate);
    socket.on('ride:location', handleRideLocation);

    return () => {
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('connect_error', handleConnectError);
      socket.off('ride:update', handleRideUpdate);
      socket.off('ride:location', handleRideLocation);
    };
  }, [rideId, loadRide]);

  // Monitor stale captain GPS updates during active en-route/in-progress states
  useEffect(() => {
    const activeTrackingStatuses = new Set(['ASSIGNED', 'ARRIVING', 'IN_PROGRESS']);
    if (!lastLocationAt || !activeTrackingStatuses.has(ride?.status)) {
      setIsLocationStale(false);
      return;
    }

    const checkStale = () => {
      setIsLocationStale(Date.now() - lastLocationAt > LOCATION_STALE_MS);
    };
    checkStale();
    const interval = setInterval(checkStale, 10000);
    return () => clearInterval(interval);
  }, [lastLocationAt, ride?.status]);

  const pickup = ride?.pickup || navState.pickup || null;
  const drop = ride?.drop || navState.drop || null;

  useEffect(() => {
    if (routeInfo?.geometry?.length >= 2) return;
    if (!isValidPoint(pickup?.point || pickup) || !isValidPoint(drop?.point || drop)) return;

    const controller = new AbortController();
    fetchRoute(pickup.point || pickup, drop.point || drop, { signal: controller.signal })
      .then((res) => setRouteInfo(res))
      .catch(() => {});

    return () => controller.abort();
  }, [pickup, drop, routeInfo]);

  const captain = useMemo(() => {
    if (!ride?.captain || typeof ride.captain !== 'object') return null;
    return ride.captain;
  }, [ride]);

  const currentStatus = ride?.status || 'SEARCHING';
  const statusMeta = STATUS_BADGE_MAP[currentStatus] || {
    label: currentStatus,
    classes: 'bg-neutral-200 text-[#111111]',
  };
  const activeStepIndex = RIDE_TIMELINE_STEPS.findIndex((s) => s.key === currentStatus);
  const isTerminalFailure = currentStatus === 'CANCELLED' || currentStatus === 'NO_CAPTAIN';
  const canCancel = CANCELLABLE_STATUSES.has(currentStatus);

  async function handlePayRide() {
    if (isPaying || currentStatus !== 'COMPLETED') return;
    setIsPaying(true);
    setPaymentMessage('');
    try {
      const res = await payForRide(rideId, { paymentMethod: paymentDisplay || 'CASH' });
      if (res?.ride) setRide(res.ride);
      else loadRide();
      setPaymentMessage('Payment confirmed.');
    } catch (err) {
      setPaymentMessage(err?.message || 'Unable to process payment.');
    } finally {
      setIsPaying(false);
    }
  }

  async function handleRateRide(e) {
    e.preventDefault();
    if (isSubmittingRating || currentStatus !== 'COMPLETED') return;
    setIsSubmittingRating(true);
    setRatingMessage('');
    try {
      await submitRideRating(rideId, { rating: ratingValue, comment: ratingComment });
      setRatingMessage('Thank you for rating your captain!');
    } catch (err) {
      setRatingMessage(err?.message || 'Unable to submit rating.');
    } finally {
      setIsSubmittingRating(false);
    }
  }

  async function handleConfirmCancel() {
    if (!canCancel || isCancelling) return;

    setIsCancelling(true);
    setCancelError('');
    setCancelSuccess('');

    try {
      const result = await cancelRide(rideId);
      if (result.ride) {
        setRide(result.ride);
      } else {
        setRide((prev) => (prev ? { ...prev, status: 'CANCELLED' } : prev));
      }
      setShowCancelConfirm(false);
      const feeText =
        result.cancellationFee !== null && result.cancellationFee !== undefined && Number(result.cancellationFee) > 0
          ? ` Cancellation fee: ₹${Number(result.cancellationFee).toFixed(0)}.`
          : '';
      setCancelSuccess(`${result.message}${feeText}`);
    } catch (err) {
      setCancelError(err?.message || 'Unable to cancel ride. Please try again.');
    } finally {
      setIsCancelling(false);
    }
  }

  if (isLoading && !ride) {
    return (
      <div className="min-h-screen bg-[#FFFFFF] text-[#111111] flex flex-col items-center justify-center p-6">
        <div
          className="w-8 h-8 rounded-full border-4 border-[#111111] border-t-[#FFD400] animate-spin mb-3"
          aria-hidden="true"
        />
        <p className="text-sm font-semibold">Loading active ride...</p>
      </div>
    );
  }

  if (isNotFound) {
    return (
      <div className="min-h-screen bg-[#FFFFFF] text-[#111111] flex flex-col items-center justify-center p-6 text-center">
        <div className="max-w-sm w-full space-y-4">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-[#DC2626]/10 text-[#DC2626] font-extrabold text-xl flex items-center justify-center">
            !
          </div>
          <h2 className="text-lg font-bold">Ride Not Found</h2>
          <p className="text-sm text-neutral-600">
            This ride could not be found or is no longer available.
          </p>
          <button
            type="button"
            onClick={() => navigate('/rider')}
            className="w-full min-h-[48px] rounded-2xl bg-[#111111] text-[#FFD400] font-bold text-sm hover:bg-neutral-800 transition"
          >
            Back to Rider Home
          </button>
        </div>
      </div>
    );
  }

  if (error && !ride) {
    return (
      <div className="min-h-screen bg-[#FFFFFF] text-[#111111] flex flex-col items-center justify-center p-6 text-center">
        <div className="max-w-sm w-full space-y-4">
          <p role="alert" className="text-sm font-medium text-[#DC2626]">
            {error}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => loadRide()}
              className="flex-1 min-h-[46px] rounded-2xl bg-[#FFD400] text-[#111111] font-bold text-sm hover:brightness-95 transition"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={() => navigate('/rider')}
              className="flex-1 min-h-[46px] rounded-2xl bg-[#111111] text-[#FFFFFF] font-bold text-sm hover:bg-neutral-800 transition"
            >
              Home
            </button>
          </div>
        </div>
      </div>
    );
  }

  const captainPhoto = captain?.profileImage || captain?.photo || captain?.avatar || null;
  const captainInitial = captain?.name ? captain.name.charAt(0).toUpperCase() : 'C';
  const paymentDisplay = ride?.paymentMethod || navState.paymentMethod || null;

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#111111] flex flex-col">
      {/* Header */}
      <header className="sticky top-0 z-20 bg-[#111111] text-[#FFFFFF] px-4 py-3 shadow-sm">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => navigate('/rider')}
            className="min-h-[38px] px-3 rounded-xl bg-white/10 text-xs font-semibold text-[#FFFFFF] hover:bg-white/20 transition"
          >
            ← Home
          </button>
          <div className="text-center">
            <h1 className="text-sm font-bold text-[#FFD400]">Active Ride</h1>
            <div className="flex items-center justify-center gap-1.5 text-[11px] text-white/75">
              {rideId && <span>#{String(rideId).slice(-6)}</span>}
              <span>•</span>
              <span className="inline-flex items-center gap-1">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    socketStatus === 'connected'
                      ? 'bg-[#16A34A]'
                      : socketStatus === 'connecting'
                        ? 'bg-[#FFD400]'
                        : 'bg-[#DC2626]'
                  }`}
                  aria-hidden="true"
                />
                {socketStatus === 'connected'
                  ? 'Live'
                  : socketStatus === 'connecting'
                    ? 'Connecting'
                    : 'Reconnecting'}
              </span>
            </div>
          </div>
          <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${statusMeta.classes}`}>
            {statusMeta.label}
          </span>
        </div>
      </header>

      {/* Map */}
      <main className="flex-1 flex flex-col bg-neutral-100">
        <section aria-label="Active ride map" className="relative flex-1 min-h-[260px]">
          <RouteMap
            pickup={pickup?.point || pickup}
            drop={drop?.point || drop}
            captain={
              liveCaptainLocation || captain?.location
                ? {
                    ...(captain || {}),
                    location: liveCaptainLocation || captain?.location,
                    isStale: isLocationStale,
                  }
                : null
            }
            routeGeometry={routeInfo?.geometry || []}
            isFallbackRoute={Boolean(routeInfo?.isFallback)}
          />
        </section>

        {/* Bottom Sheet Ride Details */}
        <section
          aria-label="Ride details"
          className="relative z-20 bg-[#FFFFFF] rounded-t-3xl border-t border-neutral-200 shadow-[0_-8px_28px_rgba(17,17,17,0.10)] px-4 pt-3 pb-6 sm:px-6"
        >
          <div className="max-w-lg mx-auto space-y-4">
            <div className="w-10 h-1.5 rounded-full bg-neutral-300 mx-auto" aria-hidden="true" />

            {error && (
              <div
                role="alert"
                className="px-3.5 py-2 rounded-xl bg-[#DC2626]/10 border border-[#DC2626]/30 text-xs text-[#DC2626] flex items-center justify-between gap-2"
              >
                <span>{error}</span>
                <button
                  type="button"
                  onClick={() => loadRide()}
                  className="font-bold underline shrink-0"
                >
                  Retry
                </button>
              </div>
            )}

            {/* Status Timeline */}
            {!isTerminalFailure ? (
              <div className="bg-neutral-50 border border-neutral-200 rounded-2xl p-3">
                <div className="flex items-center justify-between gap-1">
                  {RIDE_TIMELINE_STEPS.map((step, idx) => {
                    const reached = activeStepIndex >= idx;
                    return (
                      <div key={step.key} className="flex-1 text-center">
                        <div
                          className={`mx-auto w-3 h-3 rounded-full mb-1 ${
                            reached ? 'bg-[#16A34A] ring-4 ring-[#16A34A]/20' : 'bg-neutral-300'
                          }`}
                        />
                        <span
                          className={`block text-[10px] font-semibold truncate ${
                            reached ? 'text-[#111111]' : 'text-neutral-400'
                          }`}
                        >
                          {step.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="rounded-2xl bg-[#DC2626]/10 border border-[#DC2626]/30 p-3.5 text-center">
                <p className="text-sm font-bold text-[#DC2626]">{statusMeta.label}</p>
              </div>
            )}

            {/* Authorized Rider OTP */}
            {ride?.otp && (
              <div className="rounded-2xl bg-[#FFD400] text-[#111111] px-4 py-3 flex items-center justify-between">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider">Start Ride OTP</p>
                  <p className="text-xs text-neutral-800">Share this code with your captain</p>
                </div>
                <span className="text-2xl font-extrabold tracking-widest bg-[#111111] text-[#FFD400] px-3.5 py-1 rounded-xl">
                  {ride.otp}
                </span>
              </div>
            )}

            {/* Captain Information (only when assigned by backend) */}
            {captain ? (
              <div className="rounded-2xl border border-neutral-200 bg-[#FFFFFF] p-3.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {captainPhoto ? (
                    <img
                      src={captainPhoto}
                      alt={captain.name || 'Assigned captain'}
                      className="w-12 h-12 rounded-full object-cover border border-neutral-200 shrink-0"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-full bg-[#111111] text-[#FFD400] font-extrabold text-lg flex items-center justify-center shrink-0">
                      {captainInitial}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-bold text-[#111111] truncate">
                        {captain.name || 'Assigned Captain'}
                      </p>
                      {captain.rating !== undefined && captain.rating !== null && (
                        <span className="px-1.5 py-0.5 rounded bg-[#FFD400]/30 text-[11px] font-bold text-[#111111]">
                          ★ {Number(captain.rating).toFixed(1)}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-neutral-600 truncate">
                      {captain.vehicleModel || 'Bike Taxi'}
                      {captain.vehicleNumber ? ` • ${captain.vehicleNumber}` : ''}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {ride?.eta !== null && ride?.eta !== undefined && (
                    <div className="text-right">
                      <p className="text-[11px] font-semibold text-neutral-500 uppercase">ETA</p>
                      <p className="text-sm font-extrabold text-[#111111]">
                        {formatDurationMin(ride.eta)}
                      </p>
                    </div>
                  )}
                  {captain.phone && (
                    <a
                      href={`tel:${captain.phone}`}
                      aria-label="Call captain"
                      className="min-h-[38px] px-3 rounded-xl bg-[#FFD400] text-[#111111] text-xs font-bold flex items-center justify-center hover:brightness-95 transition"
                    >
                      Call
                    </a>
                  )}
                </div>
              </div>
            ) : currentStatus === 'SEARCHING' ? (
              <div className="rounded-2xl border border-neutral-200 bg-neutral-50 p-3.5 flex items-center gap-3">
                <span
                  className="w-4 h-4 rounded-full border-2 border-[#111111] border-t-transparent animate-spin shrink-0"
                  aria-hidden="true"
                />
                <p className="text-xs font-medium text-neutral-700">
                  Matching you with a nearby captain...
                </p>
              </div>
            ) : null}

            {isLocationStale && (
              <div
                role="status"
                className="px-3.5 py-2 rounded-xl bg-[#FFD400]/20 border border-[#FFD400] text-xs font-medium text-[#111111]"
              >
                Captain GPS signal is delayed; showing last known location.
              </div>
            )}

            {/* Pickup & Destination Addresses */}
            <div className="bg-neutral-50 border border-neutral-200 rounded-2xl p-3.5 space-y-2">
              <div className="flex items-start gap-2.5">
                <span className="mt-1.5 w-2.5 h-2.5 rounded-full bg-[#16A34A] shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">Pickup</p>
                  <p className="text-xs font-medium text-[#111111] truncate">
                    {pickup?.address || 'Pickup location'}
                  </p>
                </div>
              </div>
              <div className="border-t border-neutral-200/80" />
              <div className="flex items-start gap-2.5">
                <span className="mt-1.5 w-2.5 h-2.5 rounded-sm bg-[#111111] ring-2 ring-[#FFD400] shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">Destination</p>
                  <p className="text-xs font-medium text-[#111111] truncate">
                    {drop?.address || 'Destination'}
                  </p>
                </div>
              </div>
            </div>

            {/* Fare & Payment */}
            <div className="rounded-2xl border border-neutral-200 px-4 py-3 flex items-center justify-between">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
                  Fare {paymentDisplay ? `• ${paymentDisplay}` : ''}
                </p>
                <p className="text-base font-extrabold text-[#111111]">
                  {ride?.fare !== null && ride?.fare !== undefined ? `₹${Number(ride.fare).toFixed(0)}` : '—'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => loadRide()}
                className="min-h-[38px] px-3 rounded-xl bg-neutral-100 text-xs font-semibold text-[#111111] hover:bg-neutral-200 transition"
              >
                Refresh Status
              </button>
            </div>

            {/* Cancellation Feedback */}
            {cancelSuccess && (
              <div
                role="status"
                className="px-3.5 py-2.5 rounded-xl bg-[#16A34A]/10 border border-[#16A34A]/30 text-xs font-semibold text-[#111111]"
              >
                {cancelSuccess}
              </div>
            )}

            {cancelError && (
              <div
                role="alert"
                className="px-3.5 py-2.5 rounded-xl bg-[#DC2626]/10 border border-[#DC2626]/30 text-xs font-medium text-[#DC2626]"
              >
                {cancelError}
              </div>
            )}

            {/* Completed Ride: Payment & Rating */}
            {currentStatus === 'COMPLETED' && (
              <div className="rounded-2xl border border-neutral-200 bg-neutral-50 p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-[#111111]">
                      Payment Status: {ride?.paymentStatus || 'PENDING'}
                    </p>
                    {paymentMessage && <p className="text-xs text-[#16A34A] mt-0.5">{paymentMessage}</p>}
                  </div>
                  {ride?.paymentStatus !== 'PAID' && (
                    <button
                      type="button"
                      onClick={handlePayRide}
                      disabled={isPaying}
                      className="min-h-[38px] px-3.5 rounded-xl bg-[#111111] text-[#FFD400] text-xs font-bold disabled:opacity-50"
                    >
                      {isPaying ? 'Paying...' : `Pay (${paymentDisplay || 'CASH'})`}
                    </button>
                  )}
                </div>

                <form onSubmit={handleRateRide} className="border-t border-neutral-200 pt-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <label htmlFor="ride-rating-select" className="text-xs font-semibold">
                      Rate your captain
                    </label>
                    <select
                      id="ride-rating-select"
                      value={ratingValue}
                      onChange={(e) => setRatingValue(Number(e.target.value))}
                      className="text-xs border border-neutral-300 rounded-lg px-2 py-1 bg-white"
                    >
                      {[5, 4, 3, 2, 1].map((n) => (
                        <option key={n} value={n}>{n} ★</option>
                      ))}
                    </select>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={ratingComment}
                      onChange={(e) => setRatingComment(e.target.value)}
                      placeholder="Optional feedback"
                      className="flex-1 text-xs border border-neutral-300 rounded-xl px-3 py-2 bg-white"
                    />
                    <button
                      type="submit"
                      disabled={isSubmittingRating}
                      className="px-3.5 py-2 rounded-xl bg-[#FFD400] text-[#111111] text-xs font-bold disabled:opacity-50"
                    >
                      {isSubmittingRating ? 'Saving...' : 'Submit'}
                    </button>
                  </div>
                  {ratingMessage && <p className="text-xs font-medium text-[#111111]">{ratingMessage}</p>}
                </form>
              </div>
            )}

            {/* Cancel Ride Action & Confirmation */}
            {canCancel && (
              <div className="pt-1">
                {!showCancelConfirm ? (
                  <button
                    type="button"
                    onClick={() => {
                      setCancelError('');
                      setShowCancelConfirm(true);
                    }}
                    disabled={isCancelling}
                    className="w-full min-h-[46px] rounded-2xl border border-[#DC2626] text-[#DC2626] font-bold text-sm hover:bg-[#DC2626]/5 disabled:opacity-50 transition"
                  >
                    Cancel Ride
                  </button>
                ) : (
                  <div className="rounded-2xl border border-[#DC2626]/40 bg-[#DC2626]/5 p-3.5 space-y-3">
                    <p className="text-xs font-semibold text-[#111111]">
                      Are you sure you want to cancel this ride?
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setShowCancelConfirm(false)}
                        disabled={isCancelling}
                        className="flex-1 min-h-[42px] rounded-xl bg-[#FFFFFF] border border-neutral-300 text-xs font-bold text-[#111111] hover:bg-neutral-50 disabled:opacity-50 transition"
                      >
                        Keep Ride
                      </button>
                      <button
                        type="button"
                        onClick={handleConfirmCancel}
                        disabled={isCancelling}
                        className="flex-1 min-h-[42px] rounded-xl bg-[#DC2626] text-[#FFFFFF] text-xs font-bold hover:bg-red-700 disabled:opacity-60 flex items-center justify-center gap-1.5 transition"
                      >
                        {isCancelling ? (
                          <>
                            <span
                              className="w-3.5 h-3.5 rounded-full border-2 border-[#FFFFFF] border-t-transparent animate-spin"
                              aria-hidden="true"
                            />
                            Cancelling...
                          </>
                        ) : (
                          'Confirm Cancel'
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
