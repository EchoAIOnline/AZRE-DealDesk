import React, { useMemo } from 'react';
import { CircleMarker, MapContainer, TileLayer, Tooltip } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { JURISDICTION_CENTROIDS, PermitRecord, getPermitDisplayDeveloper } from '../../shared/pieTypes';

interface PieMetroMapProps {
  permits: PermitRecord[];
  selectedPermitId?: string | null;
  onSelectPermit: (permit: PermitRecord) => void;
}

function getMarkerStyle(permit: PermitRecord): { color: string; label: string } {
  if (permit.categories.includes('Certificates of occupancy') || permit.coDate) {
    return { color: '#38bdf8', label: 'Certificate of Occupancy' };
  }
  if (permit.categories.includes('New residential single-family construction')) {
    return { color: '#22c55e', label: 'New Construction' };
  }
  if (permit.categories.includes('Residential demolition')) {
    return { color: '#f59e0b', label: 'Demolition' };
  }
  return { color: '#a855f7', label: 'Land Disturbance / Other' };
}

function hashOffset(seed: string, scale: number): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = (h * 31 + seed.charCodeAt(i)) | 0;
  }
  return ((h % 1000) / 1000 - 0.5) * scale;
}

export const PieMetroMap: React.FC<PieMetroMapProps> = ({
  permits,
  selectedPermitId,
  onSelectPermit,
}) => {
  const plotted = useMemo(() => {
    return permits.slice(0, 350).map((permit) => {
      const hasExact =
        typeof permit.latitude === 'number' &&
        typeof permit.longitude === 'number' &&
        Number.isFinite(permit.latitude) &&
        Number.isFinite(permit.longitude) &&
        Math.abs(permit.latitude) > 1 &&
        Math.abs(permit.longitude) > 1;

      const centroid = JURISDICTION_CENTROIDS[permit.jurisdictionId] || [33.779, -84.388];
      const lat = hasExact
        ? (permit.latitude as number)
        : centroid[0] + hashOffset(`${permit.id}_lat`, 0.045);
      const lng = hasExact
        ? (permit.longitude as number)
        : centroid[1] + hashOffset(`${permit.id}_lng`, 0.055);
      const style = getMarkerStyle(permit);
      return { permit, lat, lng, hasExact, ...style };
    });
  }, [permits]);

  const counts = useMemo(() => {
    let newConst = 0;
    let demo = 0;
    let other = 0;
    let co = 0;
    for (const p of permits) {
      if (p.categories.includes('Certificates of occupancy') || p.coDate) co++;
      else if (p.categories.includes('New residential single-family construction')) newConst++;
      else if (p.categories.includes('Residential demolition')) demo++;
      else other++;
    }
    return { newConst, demo, other, co };
  }, [permits]);

  return (
    <div className="relative w-full h-[260px] rounded-lg overflow-hidden border border-gray-200 dark:border-gray-700 bg-[#0B1220]">
      <MapContainer
        center={[33.91, -84.36]}
        zoom={9}
        className="w-full h-full z-0"
        scrollWheelZoom={false}
      >
        <TileLayer
          url="https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png"
          attribution="&copy; OpenStreetMap &copy; CARTO"
        />
        {plotted.map(({ permit, lat, lng, hasExact, color, label }) => {
          const isSelected = permit.id === selectedPermitId;
          const dev = getPermitDisplayDeveloper(permit);
          return (
            <CircleMarker
              key={permit.id}
              center={[lat, lng]}
              radius={isSelected ? 7 : permit.isLuxuryCandidate ? 5 : 3.5}
              pathOptions={{
                color: isSelected ? '#ffffff' : color,
                weight: isSelected ? 2 : 1,
                fillColor: color,
                fillOpacity: isSelected ? 1 : 0.8,
              }}
              eventHandlers={{
                click: () => onSelectPermit(permit),
              }}
            >
              <Tooltip direction="top" offset={[0, -4]}>
                <div className="text-[11px] leading-snug">
                  <div className="font-semibold">{permit.address}</div>
                  <div>
                    {permit.jurisdictionName} · {permit.permitNumber}
                  </div>
                  <div>
                    {label}
                    {dev ? ` · ${dev}` : ''}
                  </div>
                  {!hasExact && <div className="opacity-70">Approximate jurisdiction location</div>}
                </div>
              </Tooltip>
            </CircleMarker>
          );
        })}
      </MapContainer>

      {/* Compact Map Legend */}
      <div className="absolute bottom-2.5 right-2.5 z-[400] bg-[#0B1220]/90 backdrop-blur-sm border border-gray-700 rounded-lg px-3 py-2 text-[11px] text-gray-200 space-y-1 pointer-events-none tabular-nums">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
          <span>New Construction ({counts.newConst.toLocaleString()})</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
          <span>Demolition ({counts.demo.toLocaleString()})</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-purple-500 shrink-0" />
          <span>Land Disturb. / Other ({counts.other.toLocaleString()})</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-sky-400 shrink-0" />
          <span>Certificate of Occupancy ({counts.co.toLocaleString()})</span>
        </div>
      </div>
    </div>
  );
};
