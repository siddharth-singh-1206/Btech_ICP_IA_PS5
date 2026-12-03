import { useEffect, useRef, useState } from 'react';

const DEFAULT_POSITION = { lat: 12.9716, lng: 77.5946 };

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
      if (window.google?.maps) resolve(window.google.maps);
      else reject(new Error('Google Maps initialized without maps namespace.'));
    };
    script.onerror = () => {
      googleMapsLoaderPromise = null;
      reject(new Error('Failed to load Google Maps.'));
    };
    document.head.appendChild(script);
  });

  return googleMapsLoaderPromise;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildMarkerSvgUrl() {
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
      <circle cx="16" cy="16" r="13" fill="#FFD400" stroke="#111111" stroke-width="3"/>
      <circle cx="16" cy="16" r="5" fill="#111111"/>
    </svg>
  `.trim();
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

export default function LocationMap({ points = [], center, className = 'h-72 w-full' }) {
  const elementRef = useRef(null);
  const mapRef = useRef(null);
  const markersRef = useRef([]);
  const infoWindowRef = useRef(null);
  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState('');

  useEffect(() => {
    let active = true;
    loadGoogleMapsScript(import.meta.env.VITE_GOOGLE_MAPS_API_KEY)
      .then((gmaps) => {
        if (!active || !elementRef.current || mapRef.current) return;
        const initialCenter = Array.isArray(center) && center.length >= 2
          ? { lat: Number(center[0]), lng: Number(center[1]) }
          : DEFAULT_POSITION;

        mapRef.current = new gmaps.Map(elementRef.current, {
          center: initialCenter,
          zoom: 13,
          mapTypeControl: false,
          streetViewControl: false,
          fullscreenControl: false,
        });
        infoWindowRef.current = new gmaps.InfoWindow();
        setMapReady(true);
        setMapError('');
      })
      .catch((err) => {
        if (active) setMapError(err?.message || 'Unable to load Google Maps.');
      });

    return () => {
      active = false;
      markersRef.current.forEach((m) => m.setMap(null));
      markersRef.current = [];
    };
  }, []);

  useEffect(() => {
    const gmaps = window.google?.maps;
    const map = mapRef.current;
    if (!mapReady || !map || !gmaps) return;

    markersRef.current.forEach((m) => m.setMap(null));
    markersRef.current = [];

    const valid = points.filter(
      (point) => Number.isFinite(point?.latitude) && Number.isFinite(point?.longitude)
    );

    valid.forEach((point) => {
      const marker = new gmaps.Marker({
        map,
        position: { lat: point.latitude, lng: point.longitude },
        title: point.title || 'Location',
        icon: {
          url: buildMarkerSvgUrl(),
          scaledSize: new gmaps.Size(32, 32),
          anchor: new gmaps.Point(16, 16),
        },
      });

      marker.addListener('click', () => {
        const title = escapeHtml(point.title || 'Location');
        const subtitle = point.subtitle ? escapeHtml(point.subtitle) : '';
        infoWindowRef.current?.setContent(
          `<div style="font-family:system-ui,sans-serif;color:#111111;">
            <div style="font-weight:700;font-size:13px;">${title}</div>
            ${subtitle ? `<div style="font-size:12px;color:#525252;margin-top:2px;">${subtitle}</div>` : ''}
          </div>`
        );
        infoWindowRef.current?.open({ anchor: marker, map });
      });

      markersRef.current.push(marker);
    });

    if (valid.length > 1) {
      const bounds = new gmaps.LatLngBounds();
      valid.forEach((p) => bounds.extend({ lat: p.latitude, lng: p.longitude }));
      map.fitBounds(bounds, 40);
    } else if (Array.isArray(center) && center.length >= 2) {
      map.panTo({ lat: Number(center[0]), lng: Number(center[1]) });
      map.setZoom(14);
    } else if (valid[0]) {
      map.panTo({ lat: valid[0].latitude, lng: valid[0].longitude });
      map.setZoom(14);
    }
  }, [mapReady, points, center]);

  if (mapError) {
    return (
      <div className={`flex items-center justify-center rounded-2xl bg-neutral-100 p-4 text-xs text-red-600 ${className}`}>
        {mapError}
      </div>
    );
  }

  return <div ref={elementRef} className={`overflow-hidden rounded-2xl ${className}`} aria-label="Google Map" />;
}
