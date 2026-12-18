import React, { useEffect, useMemo, useRef, useState } from 'react';
import { GOOGLE_MAPS_API_KEY } from '../../constants';
import { loadGoogleMapsScript } from '../../services/utils';
import { JURISDICTION_CENTROIDS, PermitRecord, getPermitDisplayDeveloper } from '../../shared/pieTypes';

interface PieMetroMapProps {
  permits: PermitRecord[];
  selectedPermitId?: string | null;
  onSelectPermit: (permit: PermitRecord) => void;
}

const MAP_ID = 'af9f1e180df0a12509417f9f';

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

function buildInfoWindowContent(
  permit: PermitRecord,
  label: string,
  hasExact: boolean
): HTMLDivElement {
  const container = document.createElement('div');
  container.style.fontSize = '11px';
  container.style.lineHeight = '1.35';
  container.style.color = '#0f172a';
  container.style.maxWidth = '240px';

  const title = document.createElement('div');
  title.style.fontWeight = '600';
  title.textContent = permit.address;
  container.appendChild(title);

  const meta = document.createElement('div');
  meta.textContent = `${permit.jurisdictionName} · ${permit.permitNumber}`;
  container.appendChild(meta);

  const dev = getPermitDisplayDeveloper(permit);
  const sub = document.createElement('div');
  sub.textContent = dev ? `${label} · ${dev}` : label;
  container.appendChild(sub);

  if (!hasExact) {
    const approx = document.createElement('div');
    approx.style.opacity = '0.7';
    approx.textContent = 'Approximate jurisdiction location';
    container.appendChild(approx);
  }

  return container;
}

export const PieMetroMap: React.FC<PieMetroMapProps> = ({
  permits,
  selectedPermitId,
  onSelectPermit,
}) => {
  const mapRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<any>(null);
  const infoWindowRef = useRef<any>(null);
  const markersRef = useRef<
    Array<{ id: string; marker: any; color: string; isLuxury: boolean }>
  >([]);
  const onSelectPermitRef = useRef(onSelectPermit);
  const [isMapLoaded, setIsMapLoaded] = useState(false);

  useEffect(() => {
    onSelectPermitRef.current = onSelectPermit;
  }, [onSelectPermit]);

  const plotCap = 1000;
  const plotted = useMemo(() => {
    return permits.slice(0, plotCap).map((permit) => {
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

  // Non-exclusive category totals so legend reconciles 1:1 with Overview KPI cards & quick-filter tabs
  const counts = useMemo(() => {
    let newConst = 0;
    let demo = 0;
    let other = 0;
    let co = 0;
    for (const p of permits) {
      const isCo = p.categories.includes('Certificates of occupancy') || Boolean(p.coDate);
      const isNew = p.categories.includes('New residential single-family construction');
      const isDemo = p.categories.includes('Residential demolition');
      if (isCo) co++;
      if (isNew) newConst++;
      if (isDemo) demo++;
      if (!isCo && !isNew && !isDemo) other++;
    }
    return { newConst, demo, other, co };
  }, [permits]);

  // Match BuyerTargetMap Google Maps loading & polling setup
  useEffect(() => {
    if ((window as any).google?.maps) {
      setIsMapLoaded(true);
      return;
    }

    loadGoogleMapsScript(GOOGLE_MAPS_API_KEY);

    const interval = setInterval(() => {
      if ((window as any).google?.maps) {
        clearInterval(interval);
        setIsMapLoaded(true);
      }
    }, 50);

    return () => clearInterval(interval);
  }, []);

  // Cleanup markers on unmount
  useEffect(() => {
    return () => {
      markersRef.current.forEach(({ marker }) => marker.setMap(null));
      markersRef.current = [];
      if (infoWindowRef.current) {
        infoWindowRef.current.close();
        infoWindowRef.current = null;
      }
      mapInstanceRef.current = null;
    };
  }, []);

  // Initialize map & plot permit markers
  useEffect(() => {
    if (!isMapLoaded || !mapRef.current) return;
    const google = (window as any).google;

    if (!mapInstanceRef.current) {
      mapInstanceRef.current = new google.maps.Map(mapRef.current, {
        center: { lat: 33.91, lng: -84.36 },
        zoom: 9,
        mapId: MAP_ID,
        gestureHandling: 'greedy',
        disableDefaultUI: true,
        zoomControl: true,
        streetViewControl: false,
        mapTypeControl: false,
        fullscreenControl: false,
      });
    }

    if (!infoWindowRef.current) {
      infoWindowRef.current = new google.maps.InfoWindow({ disableAutoPan: true });
    }

    const map = mapInstanceRef.current;
    const infoWindow = infoWindowRef.current;

    markersRef.current.forEach(({ marker }) => marker.setMap(null));
    markersRef.current = [];

    const nextMarkers = plotted.map(({ permit, lat, lng, hasExact, color, label }) => {
      const isSelected = permit.id === selectedPermitId;
      const isLuxury = Boolean(permit.isLuxuryCandidate);
      const marker = new google.maps.Marker({
        position: { lat, lng },
        map,
        title: `${permit.address} (${permit.permitNumber})`,
        zIndex: isSelected ? 1000 : isLuxury ? 500 : 100,
        icon: {
          path: google.maps.SymbolPath.CIRCLE,
          scale: isSelected ? 8 : isLuxury ? 6 : 4.5,
          fillColor: color,
          fillOpacity: isSelected ? 1 : 0.85,
          strokeColor: isSelected ? '#ffffff' : color,
          strokeWeight: isSelected ? 2 : 1,
        },
      });

      marker.addListener('mouseover', () => {
        infoWindow.setContent(buildInfoWindowContent(permit, label, hasExact));
        infoWindow.open({ map, anchor: marker, shouldFocus: false });
      });

      marker.addListener('mouseout', () => {
        infoWindow.close();
      });

      marker.addListener('click', () => {
        onSelectPermitRef.current(permit);
      });

      return { id: permit.id, marker, color, isLuxury };
    });

    markersRef.current = nextMarkers;
  }, [isMapLoaded, plotted]);

  // Update selected marker highlight without recreating markers
  useEffect(() => {
    if (!isMapLoaded || markersRef.current.length === 0) return;
    const google = (window as any).google;
    if (!google?.maps) return;

    markersRef.current.forEach(({ id, marker, color, isLuxury }) => {
      const isSelected = id === selectedPermitId;
      marker.setZIndex(isSelected ? 1000 : isLuxury ? 500 : 100);
      marker.setIcon({
        path: google.maps.SymbolPath.CIRCLE,
        scale: isSelected ? 8 : isLuxury ? 6 : 4.5,
        fillColor: color,
        fillOpacity: isSelected ? 1 : 0.85,
        strokeColor: isSelected ? '#ffffff' : color,
        strokeWeight: isSelected ? 2 : 1,
      });
    });
  }, [isMapLoaded, selectedPermitId]);

  return (
    <div className="relative w-full h-[235px] xl:h-[245px] rounded-lg overflow-hidden border border-gray-200 dark:border-gray-700 bg-[#0B1220]">
      <div
        ref={mapRef}
        className="w-full h-full rounded-lg"
        style={{ isolation: 'isolate', transform: 'translateZ(0)' }}
      />

      {/* Compact Map Legend */}
      <div className="absolute bottom-2 left-2 z-10 bg-[#0B1220]/90 backdrop-blur-sm border border-gray-700 rounded-lg px-2.5 py-1.5 text-[10px] text-gray-200 space-y-0.5 pointer-events-none tabular-nums">
        <div className="flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
          <span>New Construction ({counts.newConst.toLocaleString()})</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
          <span>Demolition ({counts.demo.toLocaleString()})</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-purple-500 shrink-0" />
          <span>Land Disturb. / Other ({counts.other.toLocaleString()})</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-sky-400 shrink-0" />
          <span>Certificate of Occupancy ({counts.co.toLocaleString()})</span>
        </div>
        {permits.length > plotCap && (
          <div className="text-[9px] text-amber-300/90 pt-0.5 border-t border-gray-700/80">
            Showing {plotCap.toLocaleString()} of {permits.length.toLocaleString()} pins
          </div>
        )}
      </div>
    </div>
  );
};
