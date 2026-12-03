import { Router } from 'express';
import { AppError, sendSuccess } from '../middlewares/error.middleware.js';
import { isValidCoordinates } from '../utils/geo.utils.js';

const router = Router();

const GOOGLE_GEOCODE_URL = 'https://maps.googleapis.com/maps/api/geocode/json';
const GOOGLE_DIRECTIONS_URL = 'https://maps.googleapis.com/maps/api/directions/json';

function getGoogleMapsKey() {
  const key = process.env.GOOGLE_MAPS_API_KEY;
  if (!key) {
    throw new AppError(503, 'MAPS_NOT_CONFIGURED', 'GOOGLE_MAPS_API_KEY is not configured on the server');
  }
  return key;
}

/**
 * Decodes a Google encoded polyline string into [[lat, lng], ...].
 */
function decodePolyline(encoded) {
  if (!encoded || typeof encoded !== 'string') return [];
  const points = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    lat += result & 1 ? ~(result >> 1) : result >> 1;

    shift = 0;
    result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    lng += result & 1 ? ~(result >> 1) : result >> 1;

    points.push([lat / 1e5, lng / 1e5]);
  }

  return points;
}

// GET /api/map/geocode?q=...
router.get('/geocode', async (req, res, next) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (q.length < 2) {
      return sendSuccess(res, [], 'Query too short');
    }

    const key = getGoogleMapsKey();
    const params = new URLSearchParams({ address: q, key });
    const response = await fetch(`${GOOGLE_GEOCODE_URL}?${params.toString()}`);
    if (!response.ok) {
      throw new AppError(502, 'MAPS_UPSTREAM_ERROR', `Google Geocoding returned ${response.status}`);
    }

    const body = await response.json();
    if (body.status === 'ZERO_RESULTS') {
      return sendSuccess(res, [], 'No results found');
    }
    if (body.status !== 'OK') {
      throw new AppError(502, 'MAPS_UPSTREAM_ERROR', body.error_message || `Geocoding status: ${body.status}`);
    }

    const results = (body.results || [])
      .slice(0, 5)
      .map((item) => ({
        address: item.formatted_address,
        point: {
          latitude: item.geometry?.location?.lat,
          longitude: item.geometry?.location?.lng,
        },
      }))
      .filter((r) => r.address && isValidCoordinates(r.point.latitude, r.point.longitude));

    return sendSuccess(res, results, 'Locations retrieved');
  } catch (err) {
    next(err);
  }
});

// GET /api/map/reverse?lat=...&lng=...
router.get('/reverse', async (req, res, next) => {
  try {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!isValidCoordinates(lat, lng)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Valid numeric lat and lng query parameters are required');
    }

    const key = getGoogleMapsKey();
    const params = new URLSearchParams({ latlng: `${lat},${lng}`, key });
    const response = await fetch(`${GOOGLE_GEOCODE_URL}?${params.toString()}`);
    if (!response.ok) {
      throw new AppError(502, 'MAPS_UPSTREAM_ERROR', `Google Reverse Geocoding returned ${response.status}`);
    }

    const body = await response.json();
    if (body.status === 'ZERO_RESULTS' || !Array.isArray(body.results) || body.results.length === 0) {
      return sendSuccess(res, null, 'No address found');
    }
    if (body.status !== 'OK') {
      throw new AppError(502, 'MAPS_UPSTREAM_ERROR', body.error_message || `Reverse geocoding status: ${body.status}`);
    }

    const first = body.results[0];
    return sendSuccess(
      res,
      {
        address: first.formatted_address,
        point: {
          latitude: first.geometry?.location?.lat ?? lat,
          longitude: first.geometry?.location?.lng ?? lng,
        },
      },
      'Address resolved'
    );
  } catch (err) {
    next(err);
  }
});

// GET /api/map/directions?originLat=...&originLng=...&destLat=...&destLng=...
router.get('/directions', async (req, res, next) => {
  try {
    const originLat = Number(req.query.originLat);
    const originLng = Number(req.query.originLng);
    const destLat = Number(req.query.destLat);
    const destLng = Number(req.query.destLng);

    if (!isValidCoordinates(originLat, originLng) || !isValidCoordinates(destLat, destLng)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Valid originLat, originLng, destLat, and destLng are required');
    }

    const key = getGoogleMapsKey();
    const params = new URLSearchParams({
      origin: `${originLat},${originLng}`,
      destination: `${destLat},${destLng}`,
      mode: 'driving',
      key,
    });

    const response = await fetch(`${GOOGLE_DIRECTIONS_URL}?${params.toString()}`);
    if (!response.ok) {
      throw new AppError(502, 'MAPS_UPSTREAM_ERROR', `Google Directions returned ${response.status}`);
    }

    const body = await response.json();
    const route = Array.isArray(body.routes) ? body.routes[0] : null;
    const leg = route?.legs?.[0];

    if (body.status !== 'OK' || !route || !leg) {
      throw new AppError(502, 'MAPS_UPSTREAM_ERROR', body.error_message || `Directions status: ${body.status}`);
    }

    const geometry = decodePolyline(route.overview_polyline?.points);
    const distanceKm = Number(((Number(leg.distance?.value) || 0) / 1000).toFixed(2));
    const durationMin = Math.max(1, Math.round((Number(leg.duration?.value) || 0) / 60));

    return sendSuccess(
      res,
      {
        geometry,
        distanceKm,
        durationMin,
        isFallback: false,
        source: 'google_directions',
        warning: null,
      },
      'Route calculated'
    );
  } catch (err) {
    next(err);
  }
});

export default router;
