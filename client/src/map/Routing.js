import api from '../services/api.js';
import { haversineDistanceKm, normalizePoint } from './MapUtils.js';

const OSRM_BASE_URL = 'https://router.project-osrm.org/route/v1/driving';
const FALLBACK_AVG_SPEED_KMH = 25;
const ROUTE_TIMEOUT_MS = 8000;
const ROUTE_CACHE_TTL_MS = 60 * 1000;
const MAX_ROUTE_CACHE_ENTRIES = 50;

const routeCache = new Map();

function getRouteCacheKey(pickup, destination) {
  return `${pickup.latitude.toFixed(5)},${pickup.longitude.toFixed(5)}->${destination.latitude.toFixed(5)},${destination.longitude.toFixed(5)}`;
}

function createTimeoutSignal(externalSignal, timeoutMs = ROUTE_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException('Routing request timed out', 'TimeoutError')), timeoutMs);

  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

/**
 * Computes a clearly labelled approximate fallback route using Haversine distance
 * when the OSRM routing service is unavailable.
 */
export function buildApproximateRouteFallback(pickupPoint, dropPoint, reason = 'Live road routing is unavailable.') {
  const distanceKmRaw = haversineDistanceKm(pickupPoint, dropPoint);
  const distanceKm = distanceKmRaw !== null ? Number(distanceKmRaw.toFixed(2)) : 0;
  const durationMin = distanceKm > 0 ? Math.max(1, Math.round((distanceKm / FALLBACK_AVG_SPEED_KMH) * 60)) : 0;

  return {
    geometry: [
      [pickupPoint.latitude, pickupPoint.longitude],
      [dropPoint.latitude, dropPoint.longitude],
    ],
    distanceKm,
    durationMin,
    isFallback: true,
    source: 'approximate_fallback',
    warning: `Approximate straight-line distance & ETA (${reason})`,
  };
}

/**
 * Fetches a driving route between pickup and destination using the public OSRM API.
 * OSRM expects coordinates in `longitude,latitude` order.
 * Returns { geometry, distanceKm, durationMin, isFallback, source, warning }.
 * Falls back to a clearly labelled approximate calculation if OSRM fails.
 */
export async function fetchRoute(pickupInput, destinationInput, options = {}) {
  const pickup = normalizePoint(pickupInput);
  const destination = normalizePoint(destinationInput);

  if (!pickup || !destination) {
    throw new Error('Invalid pickup or destination coordinates.');
  }

  const { signal } = options;

  // Short-circuit if pickup and destination are essentially the same point
  const directDistanceKm = haversineDistanceKm(pickup, destination);
  if (directDistanceKm !== null && directDistanceKm < 0.02) {
    return {
      geometry: [
        [pickup.latitude, pickup.longitude],
        [destination.latitude, destination.longitude],
      ],
      distanceKm: 0,
      durationMin: 1,
      isFallback: false,
      source: 'direct',
      warning: null,
    };
  }

  const cacheKey = getRouteCacheKey(pickup, destination);
  const cachedEntry = routeCache.get(cacheKey);
  if (cachedEntry && Date.now() <= cachedEntry.expiresAt) {
    return cachedEntry.value;
  }
  if (cachedEntry) {
    routeCache.delete(cacheKey);
  }

  // OSRM URL format: {lng1},{lat1};{lng2},{lat2}
  const coordsPath = `${pickup.longitude},${pickup.latitude};${destination.longitude},${destination.latitude}`;
  const params = new URLSearchParams({
    overview: 'full',
    geometries: 'geojson',
  });

  try {
    // Prefer backend Google Directions proxy when mounted
    try {
      const backendRes = await api.get('/map/directions', {
        params: {
          originLat: pickup.latitude,
          originLng: pickup.longitude,
          destLat: destination.latitude,
          destLng: destination.longitude,
        },
        signal,
      });
      const data = backendRes?.data;
      if (data && Array.isArray(data.geometry) && data.geometry.length >= 2) {
        return {
          geometry: data.geometry,
          distanceKm: data.distanceKm,
          durationMin: data.durationMin,
          isFallback: false,
          source: data.source || 'google_directions',
          warning: null,
        };
      }
    } catch (backendErr) {
      if (backendErr?.name === 'AbortError' || backendErr?.code === 'ERR_CANCELED') {
        throw backendErr;
      }
      // Fall through to OSRM / Haversine fallback if /api/map is not mounted yet
    }

    const { signal: fetchSignal, cleanup } = createTimeoutSignal(signal);
    let response;
    try {
      response = await fetch(`${OSRM_BASE_URL}/${coordsPath}?${params.toString()}`, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
        },
        signal: fetchSignal,
      });
    } finally {
      cleanup();
    }

    if (!response.ok) {
      return buildApproximateRouteFallback(
        pickup,
        destination,
        `OSRM returned HTTP ${response.status}`
      );
    }

    const data = await response.json();
    const primaryRoute = Array.isArray(data?.routes) ? data.routes[0] : null;

    if (data?.code !== 'Ok' || !primaryRoute) {
      return buildApproximateRouteFallback(
        pickup,
        destination,
        data?.message || 'No drivable route found'
      );
    }

    const rawCoords = primaryRoute.geometry?.coordinates;
    const geometry = Array.isArray(rawCoords)
      ? rawCoords
          .filter((pair) => Array.isArray(pair) && pair.length >= 2)
          .map(([lng, lat]) => [lat, lng])
      : [
          [pickup.latitude, pickup.longitude],
          [destination.latitude, destination.longitude],
        ];

    const rawDistance = Number(primaryRoute.distance);
    const rawDuration = Number(primaryRoute.duration);
    const distanceKm = Number.isFinite(rawDistance) && rawDistance >= 0 ? Number((rawDistance / 1000).toFixed(2)) : 0;
    const durationMin = Number.isFinite(rawDuration) && rawDuration >= 0 ? Math.max(1, Math.round(rawDuration / 60)) : 1;

    const result = {
      geometry,
      distanceKm,
      durationMin,
      isFallback: false,
      source: 'osrm',
      warning: null,
    };

    if (routeCache.size >= MAX_ROUTE_CACHE_ENTRIES) {
      const oldest = routeCache.keys().next().value;
      if (oldest !== undefined) routeCache.delete(oldest);
    }
    routeCache.set(cacheKey, { value: result, expiresAt: Date.now() + ROUTE_CACHE_TTL_MS });

    return result;
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw err;
    }
    return buildApproximateRouteFallback(
      pickup,
      destination,
      err?.message || 'Network error'
    );
  }
}
