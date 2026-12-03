import { useEffect, useMemo, useRef } from 'react';
import { normalizePoint } from '../../../map/MapUtils.js';

const INTERPOLATION_DURATION_MS = 600;

function buildCaptainSvgUrl(heading = 0) {
  const safeHeading = Number.isFinite(Number(heading)) ? Number(heading) : 0;
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="38" height="38" viewBox="0 0 38 38">
      <g transform="rotate(${safeHeading} 19 19)">
        <circle cx="19" cy="19" r="16" fill="#FFD400" stroke="#111111" stroke-width="3"/>
        <path d="M19 9 L25 24 L19 21 L13 24 Z" fill="#111111"/>
      </g>
    </svg>
  `.trim();
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

export default function CaptainMarker({
  map,
  latitude,
  longitude,
  location,
  name = '',
  vehicleModel = '',
  vehicleNumber = '',
  heading = 0,
}) {
  const targetPoint = useMemo(() => {
    if (latitude !== undefined && longitude !== undefined) {
      return normalizePoint({ latitude, longitude });
    }
    return normalizePoint(location);
  }, [latitude, longitude, location]);

  const markerRef = useRef(null);
  const infoWindowRef = useRef(null);
  const currentPointRef = useRef(null);
  const frameRef = useRef(null);

  useEffect(() => {
    const gmaps = window.google?.maps;
    if (!map || !gmaps || !targetPoint) {
      if (markerRef.current) {
        markerRef.current.setMap(null);
        markerRef.current = null;
      }
      currentPointRef.current = null;
      return;
    }

    if (!markerRef.current) {
      const marker = new gmaps.Marker({
        map,
        position: { lat: targetPoint.latitude, lng: targetPoint.longitude },
        title: name || 'Captain Live Location',
        icon: {
          url: buildCaptainSvgUrl(heading),
          scaledSize: new gmaps.Size(38, 38),
          anchor: new gmaps.Point(19, 19),
        },
      });

      const infoWindow = new gmaps.InfoWindow();
      marker.addListener('click', () => {
        const vehicleText = [vehicleModel, vehicleNumber].filter(Boolean).join(' • ');
        infoWindow.setContent(
          `<div style="font-family:system-ui,sans-serif;color:#111111;min-width:130px;">
            <div style="font-weight:700;font-size:13px;">${name || 'Captain Live Location'}</div>
            ${vehicleText ? `<div style="font-size:12px;color:#525252;margin-top:2px;">${vehicleText}</div>` : ''}
          </div>`
        );
        infoWindow.open({ anchor: marker, map });
      });

      markerRef.current = marker;
      infoWindowRef.current = infoWindow;
      currentPointRef.current = targetPoint;
      return;
    }

    markerRef.current.setIcon({
      url: buildCaptainSvgUrl(heading),
      scaledSize: new gmaps.Size(38, 38),
      anchor: new gmaps.Point(19, 19),
    });

    const startPoint = currentPointRef.current || targetPoint;
    if (
      startPoint.latitude === targetPoint.latitude &&
      startPoint.longitude === targetPoint.longitude
    ) {
      return;
    }

    if (frameRef.current) {
      cancelAnimationFrame(frameRef.current);
    }

    const startTime = performance.now();
    function animate(now) {
      const elapsed = now - startTime;
      const progress = Math.min(elapsed / INTERPOLATION_DURATION_MS, 1);
      const nextPoint = {
        latitude: startPoint.latitude + (targetPoint.latitude - startPoint.latitude) * progress,
        longitude: startPoint.longitude + (targetPoint.longitude - startPoint.longitude) * progress,
      };
      currentPointRef.current = nextPoint;
      markerRef.current?.setPosition({ lat: nextPoint.latitude, lng: nextPoint.longitude });

      if (progress < 1) {
        frameRef.current = requestAnimationFrame(animate);
      }
    }

    frameRef.current = requestAnimationFrame(animate);
  }, [map, targetPoint, name, vehicleModel, vehicleNumber, heading]);

  useEffect(() => {
    return () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
      if (infoWindowRef.current) infoWindowRef.current.close();
      if (markerRef.current) {
        markerRef.current.setMap(null);
        markerRef.current = null;
      }
    };
  }, []);

  return null;
}
