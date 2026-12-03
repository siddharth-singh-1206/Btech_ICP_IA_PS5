import api from '../services/api.js';

const NOMINATIM_BASE_URL = 'https://nominatim.openstreetmap.org';
const CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_ENTRIES = 100;
const GEOCODE_TIMEOUT_MS = 8000;
const MIN_QUERY_LENGTH = 2;

const searchCache = new Map();
const reverseCache = new Map();
const inFlightRequests = new Map();

function toFiniteNumber(value) {
  if (value === null || value === undefined || value === '') return NaN;
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : NaN;
}

/**
 * Validates numeric latitude [-90, 90] and longitude [-180, 180].
 */
export function isValidCoordinate(latitude, longitude) {
  const lat = toFiniteNumber(latitude);
  const lng = toFiniteNumber(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  return lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

/**
 * Normalizes supported coordinate shapes into { latitude, longitude }, or null if invalid.
 * Supports:
 * - { latitude, longitude }
 * - { lat, lng }
 * - [lat, lng]
 * - GeoJSON { type: 'Point', coordinates: [lng, lat] }
 */
export function normalizePoint(input) {
  if (!input) return null;

  let lat;
  let lng;

  if (Array.isArray(input) && input.length >= 2) {
    [lat, lng] = input;
  } else if (input.type === 'Point' && Array.isArray(input.coordinates) && input.coordinates.length >= 2) {
    [lng, lat] = input.coordinates;
  } else if (typeof input === 'object') {
    lat = input.latitude ?? input.lat;
    lng = input.longitude ?? input.lng;
  }

  if (!isValidCoordinate(lat, lng)) return null;

  return {
    latitude: toFiniteNumber(lat),
    longitude: toFiniteNumber(lng),
  };
}

export function isValidPoint(input) {
  return normalizePoint(input) !== null;
}

/**
 * Checks whether a point is valid and not the uninitialized [0, 0] default.
 */
export function isUsablePoint(input) {
  const pt = normalizePoint(input);
  if (!pt) return false;
  return !(pt.latitude === 0 && pt.longitude === 0);
}

export function formatDistanceKm(distanceKm) {
  const num = Number(distanceKm);
  if (!Number.isFinite(num) || num < 0) return '—';
  if (num < 1) return `${Math.round(num * 1000)} m`;
  return `${num.toFixed(1)} km`;
}

export function formatDurationMin(durationMin) {
  const num = Number(durationMin);
  if (!Number.isFinite(num) || num < 0) return '—';
  const rounded = Math.max(1, Math.round(num));
  if (rounded < 60) return `${rounded} min`;
  const hrs = Math.floor(rounded / 60);
  const mins = rounded % 60;
  return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
}

/**
 * Converts a point into a Leaflet-compatible [latitude, longitude] tuple.
 */
export function toLatLngTuple(input) {
  const point = normalizePoint(input);
  return point ? [point.latitude, point.longitude] : null;
}

/**
 * Converts a point into a GeoJSON/OSRM-compatible [longitude, latitude] tuple.
 */
export function toLngLatTuple(input) {
  const point = normalizePoint(input);
  return point ? [point.longitude, point.latitude] : null;
}

export function formatCoordinates(input, decimals = 5) {
  const point = normalizePoint(input);
  if (!point) return '';
  return `${point.latitude.toFixed(decimals)}, ${point.longitude.toFixed(decimals)}`;
}

/**
 * Calculates great-circle distance in kilometers between two points.
 */
export function haversineDistanceKm(pointA, pointB) {
  const a = normalizePoint(pointA);
  const b = normalizePoint(pointB);
  if (!a || !b) return null;

  const toRad = (deg) => (deg * Math.PI) / 180;
  const earthRadiusKm = 6371;
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);

  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLng / 2) ** 2;

  return 2 * earthRadiusKm * Math.asin(Math.sqrt(h));
}

/**
 * Computes [[minLat, minLng], [maxLat, maxLng]] bounds for an array of points.
 */
export function getBoundsFromPoints(points = []) {
  const valid = points.map(normalizePoint).filter(Boolean);
  if (valid.length === 0) return null;

  let minLat = valid[0].latitude;
  let maxLat = valid[0].latitude;
  let minLng = valid[0].longitude;
  let maxLng = valid[0].longitude;

  for (const pt of valid) {
    if (pt.latitude < minLat) minLat = pt.latitude;
    if (pt.latitude > maxLat) maxLat = pt.latitude;
    if (pt.longitude < minLng) minLng = pt.longitude;
    if (pt.longitude > maxLng) maxLng = pt.longitude;
  }

  return [
    [minLat, minLng],
    [maxLat, maxLng],
  ];
}

function getCachedEntry(cache, key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return entry.value;
}

function setCachedEntry(cache, key, value) {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
  cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
}

function createTimeoutSignal(externalSignal, timeoutMs = GEOCODE_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException('Geocoding request timed out', 'TimeoutError')), timeoutMs);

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

function formatNominatimResult(item) {
  if (!item) return null;
  const point = normalizePoint({ latitude: item.lat, longitude: item.lon });
  if (!point) return null;

  const address = typeof item.display_name === 'string' ? item.display_name.trim() : '';
  if (!address) return null;

  return {
    address,
    point,
  };
}

/**
 * Searches locations using OpenStreetMap Nominatim.
 * Returns an array of { address, point: { latitude, longitude } }.
 */
export async function searchLocations(query, options = {}) {
  const trimmed = typeof query === 'string' ? query.trim() : '';
  if (trimmed.length < MIN_QUERY_LENGTH) {
    return [];
  }

  const { limit = 5, countrycodes = '', signal } = options;
  const safeLimit = Math.min(Math.max(Number(limit) || 5, 1), 10);
  const cacheKey = `${trimmed.toLowerCase()}|${safeLimit}|${countrycodes}`;

  const cached = getCachedEntry(searchCache, cacheKey);
  if (cached) {
    return cached;
  }

  const inFlightKey = `search:${cacheKey}`;
  if (inFlightRequests.has(inFlightKey) && !signal) {
    return inFlightRequests.get(inFlightKey);
  }

  const params = new URLSearchParams({
    q: trimmed,
    format: 'jsonv2',
    addressdetails: '1',
    limit: String(safeLimit),
  });
  if (countrycodes) {
    params.set('countrycodes', countrycodes);
  }

  const requestPromise = (async () => {
    try {
      // Prefer backend Google Maps proxy when mounted
      try {
        const backendRes = await api.get('/map/geocode', {
          params: { q: trimmed },
          signal,
        });
        const backendItems = Array.isArray(backendRes?.data) ? backendRes.data : [];
        if (backendItems.length > 0) {
          const validItems = backendItems
            .map((item) => {
              const point = normalizePoint(item?.point);
              return point && item?.address ? { address: item.address, point } : null;
            })
            .filter(Boolean);
          setCachedEntry(searchCache, cacheKey, validItems);
          return validItems;
        }
      } catch (backendErr) {
        if (backendErr?.name === 'AbortError' || backendErr?.code === 'ERR_CANCELED') {
          throw backendErr;
        }
        // Fall through to Nominatim if /api/map is not mounted yet
      }

      const { signal: fetchSignal, cleanup } = createTimeoutSignal(signal);
      let response;
      try {
        response = await fetch(`${NOMINATIM_BASE_URL}/search?${params.toString()}`, {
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
        throw new Error(`Geocoding service returned status ${response.status}`);
      }

      const data = await response.json();
      if (!Array.isArray(data) || data.length === 0) {
        setCachedEntry(searchCache, cacheKey, []);
        return [];
      }

      const formatted = data.map(formatNominatimResult).filter(Boolean);
      setCachedEntry(searchCache, cacheKey, formatted);
      return formatted;
    } catch (err) {
      if (err?.name === 'AbortError') {
        throw err;
      }
      throw new Error(err?.message || 'Unable to search locations right now.');
    } finally {
      inFlightRequests.delete(inFlightKey);
    }
  })();

  if (!signal) {
    inFlightRequests.set(inFlightKey, requestPromise);
  }

  return requestPromise;
}

/**
 * Reverse geocodes coordinates using OpenStreetMap Nominatim.
 * Accepts ({ latitude, longitude }) or (latitude, longitude).
 * Returns { address, point: { latitude, longitude } } or null if invalid/not found.
 */
export async function reverseGeocode(pointOrLat, maybeLng, options = {}) {
  const isTwoArgs = typeof pointOrLat !== 'object' || pointOrLat === null;
  const point = isTwoArgs
    ? normalizePoint({ latitude: pointOrLat, longitude: maybeLng })
    : normalizePoint(pointOrLat);

  const opts = isTwoArgs ? options : maybeLng || {};
  const { signal } = opts;

  if (!point) {
    return null;
  }

  // Round to 5 decimal places (~1.1m) for responsible caching/deduplication
  const cacheKey = `${point.latitude.toFixed(5)},${point.longitude.toFixed(5)}`;
  const cached = getCachedEntry(reverseCache, cacheKey);
  if (cached) {
    return cached;
  }

  const inFlightKey = `reverse:${cacheKey}`;
  if (inFlightRequests.has(inFlightKey) && !signal) {
    return inFlightRequests.get(inFlightKey);
  }

  const params = new URLSearchParams({
    lat: String(point.latitude),
    lon: String(point.longitude),
    format: 'jsonv2',
    addressdetails: '1',
  });

  const requestPromise = (async () => {
    try {
      // Prefer backend Google Maps reverse geocode proxy when mounted
      try {
        const backendRes = await api.get('/map/reverse', {
          params: { lat: point.latitude, lng: point.longitude },
          signal,
        });
        const item = backendRes?.data;
        const resolvedPoint = normalizePoint(item?.point || point);
        if (item?.address && resolvedPoint) {
          const formatted = { address: item.address, point: resolvedPoint };
          setCachedEntry(reverseCache, cacheKey, formatted);
          return formatted;
        }
      } catch (backendErr) {
        if (backendErr?.name === 'AbortError' || backendErr?.code === 'ERR_CANCELED') {
          throw backendErr;
        }
        // Fall through to Nominatim if /api/map is not mounted yet
      }

      const { signal: fetchSignal, cleanup } = createTimeoutSignal(signal);
      let response;
      try {
        response = await fetch(`${NOMINATIM_BASE_URL}/reverse?${params.toString()}`, {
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
        throw new Error(`Reverse geocoding failed with status ${response.status}`);
      }

      const data = await response.json();
      if (!data || data.error) {
        return null;
      }

      const formatted = formatNominatimResult({
        display_name: data.display_name,
        lat: data.lat ?? point.latitude,
        lon: data.lon ?? point.longitude,
      });

      if (formatted) {
        setCachedEntry(reverseCache, cacheKey, formatted);
      }
      return formatted;
    } catch (err) {
      if (err?.name === 'AbortError') {
        throw err;
      }
      throw new Error(err?.message || 'Unable to resolve address for these coordinates.');
    } finally {
      inFlightRequests.delete(inFlightKey);
    }
  })();

  if (!signal) {
    inFlightRequests.set(inFlightKey, requestPromise);
  }

  return requestPromise;
}
