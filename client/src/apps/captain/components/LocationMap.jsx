import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

const DEFAULT_POSITION = [28.6139, 77.209];

export default function LocationMap({ points = [], center, className = 'h-72 w-full' }) {
  const elementRef = useRef(null);
  const mapRef = useRef(null);
  const markersRef = useRef(null);

  useEffect(() => {
    if (!elementRef.current || mapRef.current) return undefined;
    const map = L.map(elementRef.current).setView(center || DEFAULT_POSITION, 13);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);
    markersRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !markersRef.current) return;
    markersRef.current.clearLayers();
    const valid = points.filter((point) => Number.isFinite(point.latitude) && Number.isFinite(point.longitude));
    valid.forEach((point) => {
      const popup = document.createElement('div');
      popup.textContent = point.title || 'Location';
      if (point.subtitle) {
        const subtitle = document.createElement('div');
        subtitle.textContent = point.subtitle;
        popup.appendChild(subtitle);
      }
      const marker = L.marker([point.latitude, point.longitude]).bindPopup(popup);
      marker.addTo(markersRef.current);
    });
    const nextCenter = center || (valid[0] && [valid[0].latitude, valid[0].longitude]);
    if (nextCenter) map.setView(nextCenter, valid.length > 1 ? 12 : 14);
  }, [points, center]);

  return <div ref={elementRef} className={`overflow-hidden rounded-2xl ${className}`} aria-label="Map" />;
}
