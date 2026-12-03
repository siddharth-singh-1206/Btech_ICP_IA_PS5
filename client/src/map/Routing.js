import api from '../services/api.js';
import { haversineDistanceKm, normalizePoint } from './MapUtils.js';

const OSRM_BASE_URL = 'https://router.project-osrm.org/route/v1/driving';
const FALLBACK_AVG_SPEED_KMH = 25;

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

    const response = await fetch(`${OSRM_BASE_URL}/${coordsPath}?${params.toString()}`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
      },
      signal,
    });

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

    const distanceKm = Number(((Number(primaryRoute.distance) || 0) / 1000).toFixed(2));
    const durationMin = Math.max(1, Math.round((Number(primaryRoute.duration) || 0) / 60));

    return {
      geometry,
      distanceKm,
      durationMin,
      isFallback: false,
      source: 'osrm',
      warning: null,
    };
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
