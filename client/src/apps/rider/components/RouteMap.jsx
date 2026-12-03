import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import CaptainMarker from './CaptainMarker.jsx';
import { getBoundsFromPoints, isUsablePoint, normalizePoint } from '../../../map/MapUtils.js';

const DEFAULT_CENTER = { lat: 12.9716, lng: 77.5946 }; // Bengaluru fallback center
const DEFAULT_ZOOM = 14;

let googleMapsLoaderPromise = null;

function loadGoogleMapsScript(apiKey) {
  if (window.google?.maps) {
    return Promise.resolve(window.google.maps);
  }
  if (!apiKey) {
    return Promise.reject(new Error('VITE_GOOGLE_MAPS_API_KEY is not configured.'));
  }
  if (googleMapsLoaderPromise) {
    return googleMapsLoaderPromise;
  }

  googleMapsLoaderPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-rapido-google-maps="true"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(window.google.maps));
      existing.addEventListener('error', () => reject(new Error('Failed to load Google Maps script.')));
      return;
    }

    const script = document.createElement('script');
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}`;
    script.async = true;
    script.defer = true;
    script.dataset.rapidoGoogleMaps = 'true';
    script.onload = () => {
      if (window.google?.maps) {
        resolve(window.google.maps);
      } else {
        reject(new Error('Google Maps initialized without maps namespace.'));
      }
    };
    script.onerror = () => {
      googleMapsLoaderPromise = null;
      reject(new Error('Failed to load Google Maps. Check your API key or network.'));
    };
    document.head.appendChild(script);
  });

  return googleMapsLoaderPromise;
}

function buildPinSvgUrl({ bgColor, borderColor = '#FFFFFF', textColor = '#FFFFFF', label = '' }) {
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
      <circle cx="16" cy="16" r="13" fill="${bgColor}" stroke="${borderColor}" stroke-width="3"/>
      <text x="16" y="20" text-anchor="middle" fill="${textColor}" font-family="system-ui,sans-serif" font-size="12" font-weight="700">${label}</text>
    </svg>
  `.trim();
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

export default function RouteMap({
  pickup,
  drop,
  captain,
  nearbyCaptains = [],
  routeGeometry = [],
  isFallbackRoute = false,
  onPickupDragEnd,
  onDropDragEnd,
  onMapClick,
  center,
  zoom = DEFAULT_ZOOM,
  className = '',
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const pickupMarkerRef = useRef(null);
  const dropMarkerRef = useRef(null);
  const polylineRef = useRef(null);

  const onPickupDragEndRef = useRef(onPickupDragEnd);
  const onDropDragEndRef = useRef(onDropDragEnd);
  const onMapClickRef = useRef(onMapClick);

  onPickupDragEndRef.current = onPickupDragEnd;
  onDropDragEndRef.current = onDropDragEnd;
  onMapClickRef.current = onMapClick;

  const [mapInstance, setMapInstance] = useState(null);
  const [mapError, setMapError] = useState('');

  const pickupPoint = useMemo(() => normalizePoint(pickup), [pickup]);
  const dropPoint = useMemo(() => normalizePoint(drop), [drop]);
  const captainPoint = useMemo(
    () => (isUsablePoint(captain) ? normalizePoint(captain) : null),
    [captain]
  );

  const validRoutePath = useMemo(() => {
    if (!Array.isArray(routeGeometry)) return [];
    return routeGeometry
      .map(normalizePoint)
      .filter(Boolean)
      .map((pt) => ({ lat: pt.latitude, lng: pt.longitude }));
  }, [routeGeometry]);

  // Initialize Google Map
  useEffect(() => {
    let active = true;
    const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY;

    loadGoogleMapsScript(apiKey)
      .then((gmaps) => {
        if (!active || !containerRef.current || mapRef.current) return;

        const centerPt = normalizePoint(center);
        const initialCenter = centerPt
          ? { lat: centerPt.latitude, lng: centerPt.longitude }
          : DEFAULT_CENTER;

        const map = new gmaps.Map(containerRef.current, {
          center: initialCenter,
          zoom,
          disableDefaultUI: false,
          zoomControl: true,
          mapTypeControl: false,
          streetViewControl: false,
          fullscreenControl: false,
        });

        map.addListener('click', (e) => {
          if (typeof onMapClickRef.current === 'function' && e?.latLng) {
            onMapClickRef.current({
              latitude: e.latLng.lat(),
              longitude: e.latLng.lng(),
            });
          }
        });

        mapRef.current = map;
        setMapInstance(map);
        setMapError('');
      })
      .catch((err) => {
        if (active) {
          setMapError(err?.message || 'Unable to load Google Maps.');
        }
      });

    return () => {
      active = false;
    };
  }, [center, zoom]);

  // Sync Pickup Marker
  useEffect(() => {
    const gmaps = window.google?.maps;
    if (!mapInstance || !gmaps) return;

    if (!pickupPoint) {
      if (pickupMarkerRef.current) {
        pickupMarkerRef.current.setMap(null);
        pickupMarkerRef.current = null;
      }
      return;
    }

    const pos = { lat: pickupPoint.latitude, lng: pickupPoint.longitude };
    if (!pickupMarkerRef.current) {
      const marker = new gmaps.Marker({
        map: mapInstance,
        position: pos,
        title: 'Pickup Location',
        draggable: typeof onPickupDragEndRef.current === 'function',
        icon: {
          url: buildPinSvgUrl({ bgColor: '#16A34A', borderColor: '#FFFFFF', textColor: '#FFFFFF', label: 'P' }),
          scaledSize: new gmaps.Size(32, 32),
          anchor: new gmaps.Point(16, 16),
        },
      });
      marker.addListener('dragend', (e) => {
        if (typeof onPickupDragEndRef.current === 'function' && e?.latLng) {
          onPickupDragEndRef.current({
            latitude: e.latLng.lat(),
            longitude: e.latLng.lng(),
          });
        }
      });
      pickupMarkerRef.current = marker;
    } else {
      pickupMarkerRef.current.setPosition(pos);
      pickupMarkerRef.current.setDraggable(typeof onPickupDragEndRef.current === 'function');
    }
  }, [mapInstance, pickupPoint]);

  // Sync Drop Marker
  useEffect(() => {
    const gmaps = window.google?.maps;
    if (!mapInstance || !gmaps) return;

    if (!dropPoint) {
      if (dropMarkerRef.current) {
        dropMarkerRef.current.setMap(null);
        dropMarkerRef.current = null;
      }
      return;
    }

    const pos = { lat: dropPoint.latitude, lng: dropPoint.longitude };
    if (!dropMarkerRef.current) {
      const marker = new gmaps.Marker({
        map: mapInstance,
        position: pos,
        title: 'Destination',
        draggable: typeof onDropDragEndRef.current === 'function',
        icon: {
          url: buildPinSvgUrl({ bgColor: '#111111', borderColor: '#FFD400', textColor: '#FFD400', label: 'D' }),
          scaledSize: new gmaps.Size(32, 32),
          anchor: new gmaps.Point(16, 16),
        },
      });
      marker.addListener('dragend', (e) => {
        if (typeof onDropDragEndRef.current === 'function' && e?.latLng) {
          onDropDragEndRef.current({
            latitude: e.latLng.lat(),
            longitude: e.latLng.lng(),
          });
        }
      });
      dropMarkerRef.current = marker;
    } else {
      dropMarkerRef.current.setPosition(pos);
      dropMarkerRef.current.setDraggable(typeof onDropDragEndRef.current === 'function');
    }
  }, [mapInstance, dropPoint]);

  const fitMapToContent = useCallback(
    (includeCaptain = false) => {
      const gmaps = window.google?.maps;
      if (!mapInstance || !gmaps) return;

      const pointsToFit = [];
      if (validRoutePath.length >= 2) {
        for (const pt of validRoutePath) {
          pointsToFit.push({ latitude: pt.lat, longitude: pt.lng });
        }
      } else {
        if (pickupPoint) pointsToFit.push(pickupPoint);
        if (dropPoint) pointsToFit.push(dropPoint);
      }
      if (includeCaptain && captainPoint) {
        pointsToFit.push(captainPoint);
      }

      if (pointsToFit.length >= 2) {
        const boundsTuple = getBoundsFromPoints(pointsToFit);
        if (boundsTuple) {
          const [[minLat, minLng], [maxLat, maxLng]] = boundsTuple;
          const bounds = new gmaps.LatLngBounds(
            { lat: minLat, lng: minLng },
            { lat: maxLat, lng: maxLng }
          );
          mapInstance.fitBounds(bounds, 48);
        }
      } else if (pointsToFit.length === 1) {
        mapInstance.panTo({ lat: pointsToFit[0].latitude, lng: pointsToFit[0].longitude });
        if ((mapInstance.getZoom() || 0) < 15) {
          mapInstance.setZoom(15);
        }
      }
    },
    [mapInstance, validRoutePath, pickupPoint, dropPoint, captainPoint]
  );

  // Sync Route Polyline & Fit Bounds (without snapping on every captain GPS tick)
  useEffect(() => {
    const gmaps = window.google?.maps;
    if (!mapInstance || !gmaps) return;

    if (polylineRef.current) {
      polylineRef.current.setMap(null);
      polylineRef.current = null;
    }

    if (validRoutePath.length >= 2) {
      polylineRef.current = new gmaps.Polyline({
        map: mapInstance,
        path: validRoutePath,
        strokeColor: '#2563EB',
        strokeOpacity: isFallbackRoute ? 0.65 : 0.9,
        strokeWeight: 5,
      });
    }

    fitMapToContent(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapInstance, validRoutePath, isFallbackRoute, pickupPoint, dropPoint]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (pickupMarkerRef.current) pickupMarkerRef.current.setMap(null);
      if (dropMarkerRef.current) dropMarkerRef.current.setMap(null);
      if (polylineRef.current) polylineRef.current.setMap(null);
    };
  }, []);

  if (mapError) {
    return (
      <div className={`w-full h-full min-h-[280px] flex items-center justify-center bg-neutral-100 p-4 text-center ${className}`}>
        <div className="max-w-xs bg-[#FFFFFF] border border-[#DC2626]/30 rounded-2xl p-4 shadow-sm">
          <p className="text-xs font-bold text-[#DC2626]">Map Unavailable</p>
          <p className="text-xs text-neutral-600 mt-1">{mapError}</p>
        </div>
      </div>
    );
  }

  const hasAnyMarkers = Boolean(pickupPoint || dropPoint || captainPoint);

  return (
    <div className={`relative w-full h-full min-h-[280px] overflow-hidden ${className}`}>
      <div ref={containerRef} className="w-full h-full min-h-[280px]" />
      {mapInstance && hasAnyMarkers && (
        <button
          type="button"
          onClick={() => fitMapToContent(true)}
          aria-label="Recenter map to route"
          className="absolute top-3 right-3 z-10 min-h-[38px] px-3 rounded-full bg-[#FFFFFF] text-[#111111] border border-neutral-300 shadow-md text-xs font-semibold hover:bg-neutral-50 active:scale-[0.98] transition"
        >
          ⌖ Recenter
        </button>
      )}
      {mapInstance && captainPoint && (
        <CaptainMarker
          map={mapInstance}
          latitude={captainPoint.latitude}
          longitude={captainPoint.longitude}
          name={captain?.name}
          vehicleModel={captain?.vehicleModel}
          vehicleNumber={captain?.vehicleNumber}
          heading={captain?.heading}
          isStale={Boolean(captain?.isStale)}
        />
      )}
      {mapInstance && !captainPoint && Array.isArray(nearbyCaptains) && nearbyCaptains.map((cap) => (
        <CaptainMarker
          key={cap.id}
          map={mapInstance}
          latitude={cap.latitude}
          longitude={cap.longitude}
          name={cap.vehicleModel || 'Nearby Captain'}
          vehicleModel={cap.distanceKm !== undefined ? `${cap.distanceKm} km away` : ''}
          heading={cap.heading}
        />
      ))}
    </div>
  );
}
