import api from '../../../services/api.js';
import { normalizePoint } from '../../../map/MapUtils.js';

// Matches SPEC.md Section 4.3 & server/src/app.js optional mount (/api/rides).
// Update this constant if Person 2 exposes /api/v1/fares/estimate instead.
const FARE_ESTIMATE_ENDPOINT = '/rides/estimate';
const CREATE_RIDE_ENDPOINT = '/rides';

let activeCreateRidePromise = null;
const activeCancelRideIds = new Set();

function formatLocationPayload(location, label) {
  const point = normalizePoint(location?.point || location);
  if (!point) {
    throw new Error(`Valid ${label} coordinates are required for fare estimation.`);
  }

  return {
    address: typeof location?.address === 'string' ? location.address.trim() : '',
    lat: point.latitude,
    lng: point.longitude,
  };
}

function normalizeEstimateResponse(payload) {
  const data = payload?.data ?? payload;
  if (!data || typeof data !== 'object') {
    throw new Error('Invalid fare estimate response from server.');
  }

  const rawBreakdown = data.breakdown && typeof data.breakdown === 'object' ? data.breakdown : null;
  const breakdown = rawBreakdown
    ? {
        baseFare: rawBreakdown.baseFare ?? null,
        distanceFare: rawBreakdown.distanceFare ?? rawBreakdown.distanceCharge ?? null,
        timeFare: rawBreakdown.timeFare ?? rawBreakdown.timeCharge ?? null,
        surgeAmount: rawBreakdown.surgeAmount ?? null,
        discount: rawBreakdown.discount ?? null,
      }
    : null;

  return {
    estimateId: data.estimateId ?? data.id ?? null,
    distanceKm: data.distanceKm ?? data.distance ?? null,
    durationMin: data.durationMin ?? data.eta ?? data.duration ?? null,
    fare: data.fare ?? null,
    surge: data.surge ?? data.surgeMultiplier ?? 1,
    expiresAt: data.expiresAt ?? null,
    breakdown,
    raw: data,
  };
}

export function isEstimateExpired(estimate) {
  if (!estimate?.expiresAt) return false;
  const ts = new Date(estimate.expiresAt).getTime();
  if (!Number.isFinite(ts)) return false;
  return Date.now() >= ts;
}

/**
 * Requests a fare estimate from the backend using the shared Axios client.
 * Never calculates or mocks fares on the client.
 */
export async function requestFareEstimate({ pickup, drop, distanceKm, durationMin }, options = {}) {
  const payload = {
    pickup: formatLocationPayload(pickup, 'pickup'),
    drop: formatLocationPayload(drop, 'drop'),
  };
  if (typeof distanceKm === 'number' && Number.isFinite(distanceKm) && distanceKm >= 0) {
    payload.distanceKm = distanceKm;
  }
  if (typeof durationMin === 'number' && Number.isFinite(durationMin) && durationMin > 0) {
    payload.durationMin = durationMin;
  }

  try {
    const response = await api.post(
      FARE_ESTIMATE_ENDPOINT,
      payload,
      options?.signal && typeof options.signal.addEventListener === 'function'
        ? { signal: options.signal }
        : {}
    );
    return normalizeEstimateResponse(response);
  } catch (err) {
    if (err?.code === 'ESTIMATE_EXPIRED' || err?.status === 410) {
      const expiredErr = new Error('Fare estimate has expired. Please request a new estimate.');
      expiredErr.code = 'ESTIMATE_EXPIRED';
      expiredErr.status = err.status;
      throw expiredErr;
    }
    throw err;
  }
}

function normalizeCreateRideResponse(payload) {
  const data = payload?.data ?? payload;
  const ride = data?.ride ?? data;
  const rideId = ride?._id ?? ride?.id ?? ride?.rideId ?? null;

  if (!ride || !rideId) {
    throw new Error('Ride booking response did not include a valid ride ID.');
  }

  return {
    rideId: String(rideId),
    status: ride.status || 'SEARCHING',
    ride,
    raw: data,
  };
}

/**
 * Creates a ride booking via the backend API using the shared Axios client.
 * Prevents duplicate concurrent booking requests and never generates fake ride IDs.
 */
export async function createRide({ estimateId, paymentMethod, pickup, drop } = {}) {
  if (activeCreateRidePromise) {
    const dupErr = new Error('A ride booking request is already in progress.');
    dupErr.code = 'DUPLICATE_REQUEST';
    throw dupErr;
  }

  if (!paymentMethod || typeof paymentMethod !== 'string') {
    throw new Error('A valid payment method is required to book a ride.');
  }

  if (!estimateId && (!pickup || !drop)) {
    throw new Error('A valid estimateId or pickup/drop locations are required to book a ride.');
  }

  const payload = {
    paymentMethod,
  };
  if (estimateId) {
    payload.estimateId = estimateId;
  }
  if (pickup && drop) {
    payload.pickup = formatLocationPayload(pickup, 'pickup');
    payload.drop = formatLocationPayload(drop, 'drop');
  }

  activeCreateRidePromise = (async () => {
    try {
      const response = await api.post(CREATE_RIDE_ENDPOINT, payload);
      return normalizeCreateRideResponse(response);
    } catch (err) {
      if (err?.code === 'ESTIMATE_EXPIRED' || err?.status === 410) {
        const expiredErr = new Error('Fare estimate has expired. Please request a new estimate.');
        expiredErr.code = 'ESTIMATE_EXPIRED';
        expiredErr.status = err.status;
        throw expiredErr;
      }
      if (err?.code === 'NO_CAPTAIN' || err?.code === 'NO_CAPTAINS_AVAILABLE') {
        const noCapErr = new Error('No captains are available nearby right now.');
        noCapErr.code = err.code;
        noCapErr.status = err.status;
        throw noCapErr;
      }
      throw err;
    } finally {
      activeCreateRidePromise = null;
    }
  })();

  return activeCreateRidePromise;
}

function normalizeRideDetailsResponse(payload) {
  const data = payload?.data ?? payload;
  const ride = data?.ride ?? data;
  const rideId = ride?._id ?? ride?.id ?? ride?.rideId ?? null;

  if (!ride || typeof ride !== 'object' || !rideId) {
    throw new Error('Ride details response is invalid or missing a ride ID.');
  }

  return {
    ...ride,
    id: String(rideId),
    status: ride.status || 'SEARCHING',
    pickup: ride.pickup || null,
    drop: ride.drop || null,
    captain: ride.captain || ride.captainId || null,
    fare: ride.fare ?? null,
    otp: ride.otp ?? null,
    eta: ride.eta ?? ride.durationMin ?? null,
    paymentMethod: ride.paymentMethod ?? null,
  };
}

/**
 * Fetches ride details by ID using the shared Axios client.
 * Matches SPEC.md Section 4.3 (GET /api/rides/:rideId).
 */
export async function getRideById(rideId, options = {}) {
  const id = typeof rideId === 'string' || typeof rideId === 'number' ? String(rideId).trim() : '';
  if (!id) {
    const invalidErr = new Error('A valid ride ID is required.');
    invalidErr.code = 'VALIDATION_ERROR';
    throw invalidErr;
  }

  try {
    const response = await api.get(
      `${CREATE_RIDE_ENDPOINT}/${encodeURIComponent(id)}`,
      options?.signal && typeof options.signal.addEventListener === 'function'
        ? { signal: options.signal }
        : {}
    );
    return normalizeRideDetailsResponse(response);
  } catch (err) {
    if (err?.status === 404 || err?.code === 'NOT_FOUND') {
      const notFoundErr = new Error('Ride not found or no longer available.');
      notFoundErr.code = 'NOT_FOUND';
      notFoundErr.status = 404;
      throw notFoundErr;
    }
    throw err;
  }
}

/**
 * Cancels an active ride via the backend API using the shared Axios client.
 * Prevents duplicate concurrent cancellation requests for the same ride.
 */
export async function cancelRide(rideId) {
  const id = typeof rideId === 'string' || typeof rideId === 'number' ? String(rideId).trim() : '';
  if (!id) {
    const invalidErr = new Error('A valid ride ID is required to cancel.');
    invalidErr.code = 'VALIDATION_ERROR';
    throw invalidErr;
  }

  if (activeCancelRideIds.has(id)) {
    const dupErr = new Error('A cancellation request is already in progress for this ride.');
    dupErr.code = 'DUPLICATE_REQUEST';
    throw dupErr;
  }

  activeCancelRideIds.add(id);
  try {
    const response = await api.post(`${CREATE_RIDE_ENDPOINT}/${encodeURIComponent(id)}/cancel`);
    const data = response?.data ?? response;
    const rawRide = data?.ride ?? data;
    const normalizedRide =
      rawRide && (rawRide._id || rawRide.id || rawRide.rideId)
        ? normalizeRideDetailsResponse(rawRide)
        : null;

    return {
      ride: normalizedRide,
      cancellationFee: data?.cancellationFee ?? normalizedRide?.cancellationFee ?? null,
      message: response?.message || 'Ride cancelled successfully.',
    };
  } catch (err) {
    if (err?.status === 404 || err?.code === 'NOT_FOUND') {
      const notFoundErr = new Error('Ride not found or already closed.');
      notFoundErr.code = 'NOT_FOUND';
      notFoundErr.status = 404;
      throw notFoundErr;
    }
    throw err;
  } finally {
    activeCancelRideIds.delete(id);
  }
}

export async function getRideHistory(params = {}, options = {}) {
  const response = await api.get(`${CREATE_RIDE_ENDPOINT}/history`, {
    params,
    signal: options?.signal,
  });
  return response?.data ?? response;
}

export async function payForRide(rideId, { paymentMethod } = {}) {
  const id = String(rideId || '').trim();
  if (!id) throw new Error('A valid ride ID is required.');
  const response = await api.post(`${CREATE_RIDE_ENDPOINT}/${encodeURIComponent(id)}/pay`, {
    paymentMethod,
  });
  return response?.data ?? response;
}

export async function submitRideRating(rideId, { rating, comment = '' } = {}) {
  const id = String(rideId || '').trim();
  if (!id) throw new Error('A valid ride ID is required.');
  const response = await api.post(`${CREATE_RIDE_ENDPOINT}/${encodeURIComponent(id)}/rating`, {
    rating: Number(rating),
    comment,
  });
  return response?.data ?? response;
}

export async function getWallet(options = {}) {
  const response = await api.get('/wallet', { signal: options?.signal });
  return response?.data ?? response;
}

export async function getNearbyCaptains(point, options = {}) {
  const normalized = normalizePoint(point);
  if (!normalized) return [];
  const response = await api.get('/captains/nearby', {
    params: {
      lat: normalized.latitude,
      lng: normalized.longitude,
      radiusKm: options?.radiusKm || 6,
    },
    signal: options?.signal,
  });
  const data = response?.data ?? response;
  return Array.isArray(data?.captains) ? data.captains : [];
}
