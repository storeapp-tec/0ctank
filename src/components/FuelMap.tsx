import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  AdvancedMarkerAnchorPoint,
  Map as GoogleMap,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import type { MapEvent } from '@vis.gl/react-google-maps';
import { Loader2, LocateFixed, Search, SlidersHorizontal, X } from 'lucide-react';
import { formatDistance, formatPrice, isQuotaError } from '../data/countries.ts';
import type { GpsStatus } from '../hooks/useLiveLocation.ts';
import type { MapBounds, RouteSummary, StationResult, UserPoint } from '../types/fuel.ts';

interface FuelMapProps {
  isDark: boolean;
  userPoint: UserPoint;
  radiusKm: number;
  isAreaMode: boolean;
  fuelLabel: string;
  stations: StationResult[];
  totalInArea: number;
  topStationId: string | null;
  selectedStationId: string | null;
  gpsStatus: GpsStatus;
  cameraVersion: number;
  recenterVersion: number;
  focusTarget: { lat: number; lng: number; version: number } | null;
  routeTarget: StationResult | null;
  routeSummary: RouteSummary | null;
  routeLoading: boolean;
  routeError: string | null;
  onSelectStation: (station: StationResult) => void;
  onSearchArea: (area: { lat: number; lng: number; bounds: MapBounds }) => void;
  onOpenFilters: () => void;
  onToggleGps: () => void;
  onClearRoute: () => void;
  onRouteSummary: (summary: RouteSummary | null) => void;
  onRouteState: (state: { loading: boolean; error: string | null }) => void;
}

function zoomForRadius(radiusKm: number): number {
  if (radiusKm <= 2) return 14;
  if (radiusKm <= 5) return 13;
  if (radiusKm <= 10) return 12;
  return 11;
}

function approxDistanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = (lat2 - lat1) * 111.32;
  const dLng = (lng2 - lng1) * 111.32 * Math.cos(toRad((lat1 + lat2) / 2));
  return Math.hypot(dLat, dLng);
}

function RadiusCircle({
  lat,
  lng,
  radiusKm,
  isDark,
}: {
  lat: number;
  lng: number;
  radiusKm: number;
  isDark: boolean;
}) {
  const map = useMap();
  const circleRef = useRef<google.maps.Circle | null>(null);

  useEffect(() => {
    if (!map) return;
    if (!circleRef.current) {
      circleRef.current = new google.maps.Circle({
        map,
        clickable: false,
        strokeWeight: 1.5,
      });
    }
    circleRef.current.setOptions({
      fillColor: isDark ? '#10b981' : '#047857',
      fillOpacity: isDark ? 0.08 : 0.04,
      strokeColor: isDark ? '#10b981' : '#047857',
      strokeOpacity: isDark ? 0.4 : 0.28,
      center: { lat, lng },
      radius: radiusKm * 1000,
      map,
    });
  }, [map, lat, lng, radiusKm, isDark]);

  useEffect(() => {
    return () => {
      if (circleRef.current) {
        circleRef.current.setMap(null);
        circleRef.current = null;
      }
    };
  }, []);

  return null;
}

function CameraController({
  lat,
  lng,
  radiusKm,
  cameraVersion,
  recenterVersion,
  focusTarget,
  hasActiveRoute,
  onProgrammaticMove,
}: {
  lat: number;
  lng: number;
  radiusKm: number;
  cameraVersion: number;
  recenterVersion: number;
  focusTarget: { lat: number; lng: number; version: number } | null;
  hasActiveRoute: boolean;
  onProgrammaticMove: (centeredOnUser: boolean) => void;
}) {
  const map = useMap();
  // Seed refs with current versions so mount / theme remount stays on defaultCenter without jumping.
  const lastVersionRef = useRef<number>(cameraVersion);
  const lastRecenterRef = useRef<number>(recenterVersion);
  const lastFocusRef = useRef<number>(focusTarget?.version ?? -1);
  const onMoveRef = useRef(onProgrammaticMove);

  useEffect(() => {
    onMoveRef.current = onProgrammaticMove;
  });

  useEffect(() => {
    if (!map) return;
    const isExplicitRecenter = lastRecenterRef.current !== recenterVersion;
    const isCameraChange = lastVersionRef.current !== cameraVersion;
    if (!isExplicitRecenter && (!isCameraChange || hasActiveRoute)) return;

    lastVersionRef.current = cameraVersion;
    lastRecenterRef.current = recenterVersion;
    onMoveRef.current(true);
    const targetZoom = zoomForRadius(radiusKm);
    if (map.getZoom() !== targetZoom) map.setZoom(targetZoom);
    map.panTo({ lat, lng });
  }, [map, lat, lng, radiusKm, cameraVersion, recenterVersion, hasActiveRoute]);

  const focusLat = focusTarget?.lat ?? NaN;
  const focusLng = focusTarget?.lng ?? NaN;
  const focusVersion = focusTarget?.version ?? -1;

  useEffect(() => {
    if (!map || focusVersion < 0 || !Number.isFinite(focusLat) || !Number.isFinite(focusLng)) {
      return;
    }
    if (lastFocusRef.current === focusVersion) return;
    lastFocusRef.current = focusVersion;
    onMoveRef.current(false);
    const currentZoom = map.getZoom() ?? 13;
    if (currentZoom < 14) map.setZoom(14);
    map.panTo({ lat: focusLat, lng: focusLng });
  }, [map, focusLat, focusLng, focusVersion]);

  return null;
}

type ComputeRoutesPromise = ReturnType<typeof google.maps.routes.Route.computeRoutes>;

function RouteOverlay({
  isDark,
  originLat,
  originLng,
  target,
  onRouteSummary,
  onRouteState,
  onProgrammaticMove,
}: {
  isDark: boolean;
  originLat: number;
  originLng: number;
  target: StationResult | null;
  onRouteSummary: (summary: RouteSummary | null) => void;
  onRouteState: (state: { loading: boolean; error: string | null }) => void;
  onProgrammaticMove: (centeredOnUser: boolean) => void;
}) {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');

  const polylinesRef = useRef<google.maps.Polyline[]>([]);
  const lastFetchedKeyRef = useRef<string | null>(null);
  const inFlightRef = useRef<{ key: string; promise: ComputeRoutesPromise } | null>(null);
  const isDarkRef = useRef(isDark);
  const onSummaryRef = useRef(onRouteSummary);
  const onStateRef = useRef(onRouteState);
  const onMoveRef = useRef(onProgrammaticMove);

  useEffect(() => {
    isDarkRef.current = isDark;
    polylinesRef.current.forEach((line) => {
      line.setOptions({ strokeColor: isDark ? '#60a5fa' : '#1d4ed8' });
    });
  }, [isDark]);

  useEffect(() => {
    onSummaryRef.current = onRouteSummary;
    onStateRef.current = onRouteState;
    onMoveRef.current = onProgrammaticMove;
  });

  const targetId = target?.id ?? '';
  const destLat = target?.lat ?? NaN;
  const destLng = target?.lng ?? NaN;
  const originKey = `${originLat.toFixed(5)},${originLng.toFixed(5)}`;
  const destKey = targetId ? `${destLat.toFixed(5)},${destLng.toFixed(5)}` : '';

  useEffect(() => {
    if (!destKey) {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
      lastFetchedKeyRef.current = null;
      inFlightRef.current = null;
      onSummaryRef.current(null);
      onStateRef.current({ loading: false, error: null });
      return;
    }

    if (!routesLib || !map) return;

    const requestKey = `${originKey}->${destKey}:${targetId}`;
    if (lastFetchedKeyRef.current === requestKey) {
      polylinesRef.current.forEach((p) => {
        if (p.getMap() !== map) p.setMap(map);
      });
      return;
    }

    let cancelled = false;
    let activePromise: ComputeRoutesPromise;

    if (inFlightRef.current?.key === requestKey) {
      activePromise = inFlightRef.current.promise;
    } else {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
      lastFetchedKeyRef.current = null;

      // Doc URI: https://developers.google.com/maps/documentation/javascript/routes?utm_campaign=gmp_mcp_codeassist_v1_aistudio
      activePromise = routesLib.Route.computeRoutes({
        origin: { lat: originLat, lng: originLng },
        destination: { lat: destLat, lng: destLng },
        travelMode: 'DRIVING',
        fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
      });
      inFlightRef.current = { key: requestKey, promise: activePromise };
    }

    onStateRef.current({ loading: true, error: null });

    activePromise
      .then(({ routes }) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) inFlightRef.current = null;
        lastFetchedKeyRef.current = requestKey;

        const primary = routes?.[0];
        if (!primary) {
          onSummaryRef.current(null);
          onStateRef.current({ loading: false, error: 'No se encontró ruta.' });
          return;
        }

        const newLines = primary.createPolylines();
        const strokeColor = isDarkRef.current ? '#60a5fa' : '#1d4ed8';
        newLines.forEach((line: google.maps.Polyline) => {
          line.setOptions({
            strokeColor,
            strokeOpacity: 0.92,
            strokeWeight: 5,
            zIndex: 50,
          });
          line.setMap(map);
        });
        polylinesRef.current = newLines;

        if (primary.viewport) {
          onMoveRef.current(false);
          map.fitBounds(primary.viewport, { top: 80, right: 48, bottom: 210, left: 48 });
        }

        onSummaryRef.current({
          stationId: targetId,
          distanceMeters: primary.distanceMeters ?? 0,
          durationMillis: primary.durationMillis ?? 0,
        });
        onStateRef.current({ loading: false, error: null });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) inFlightRef.current = null;
        lastFetchedKeyRef.current = requestKey;
        onSummaryRef.current(null);

        if (isQuotaError(err)) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          onStateRef.current({
            loading: false,
            error: 'Cuota de rutas alcanzada. Usa "Abrir en Maps".',
          });
        } else {
          onStateRef.current({
            loading: false,
            error: 'No se pudo calcular la ruta.',
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [routesLib, map, originKey, destKey, originLat, originLng, destLat, destLng, targetId]);

  useEffect(() => {
    return () => {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };
  }, []);

  return null;
}

export function FuelMap({
  isDark,
  userPoint,
  radiusKm,
  isAreaMode,
  fuelLabel,
  stations,
  totalInArea,
  topStationId,
  selectedStationId,
  gpsStatus,
  cameraVersion,
  recenterVersion,
  focusTarget,
  routeTarget,
  routeSummary,
  routeLoading,
  routeError,
  onSelectStation,
  onSearchArea,
  onOpenFilters,
  onToggleGps,
  onClearRoute,
  onRouteSummary,
  onRouteState,
}: FuelMapProps) {
  const [pendingArea, setPendingArea] = useState<{
    lat: number;
    lng: number;
    bounds: MapBounds;
    zoom: number;
  } | null>(null);
  const [isPannedAway, setIsPannedAway] = useState(false);
  const suppressIdleUntilRef = useRef<number>(Date.now() + 1200);
  const userPointRef = useRef(userPoint);
  const routeTargetRef = useRef(routeTarget);
  const isAreaModeRef = useRef(isAreaMode);
  const isTruncatedRef = useRef(totalInArea > stations.length);
  const lastSearchZoomRef = useRef<number>(zoomForRadius(radiusKm));

  useEffect(() => {
    userPointRef.current = userPoint;
  }, [userPoint]);

  useEffect(() => {
    isAreaModeRef.current = isAreaMode;
    isTruncatedRef.current = totalInArea > stations.length;
  }, [isAreaMode, totalInArea, stations.length]);

  useEffect(() => {
    if (!isAreaMode) {
      lastSearchZoomRef.current = zoomForRadius(radiusKm);
    }
  }, [isAreaMode, radiusKm, cameraVersion, recenterVersion]);

  useEffect(() => {
    routeTargetRef.current = routeTarget;
    if (routeTarget) setPendingArea(null);
  }, [routeTarget]);

  // Prevent "Buscar en esta zona" from flashing when GoogleMap remounts for colorScheme switch.
  useEffect(() => {
    suppressIdleUntilRef.current = Date.now() + 1200;
    setPendingArea(null);
    setIsPannedAway(false);
  }, [isDark]);

  const markProgrammaticMove = useCallback((centeredOnUser = true) => {
    suppressIdleUntilRef.current = Date.now() + 1200;
    setPendingArea(null);
    setIsPannedAway(!centeredOnUser);
  }, []);

  const handleDragStart = useCallback(() => {
    suppressIdleUntilRef.current = 0;
    setIsPannedAway(true);
  }, []);

  const handleIdle = useCallback((event: MapEvent) => {
    if (Date.now() < suppressIdleUntilRef.current) return;
    const center = event.map.getCenter();
    if (!center) return;
    const lat = center.lat();
    const lng = center.lng();
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;

    const movedKm = approxDistanceKm(
      lat,
      lng,
      userPointRef.current.lat,
      userPointRef.current.lng,
    );
    setIsPannedAway(movedKm >= 0.05);

    if (routeTargetRef.current) return;
    const rawBounds = event.map.getBounds();
    const zoom = event.map.getZoom() ?? lastSearchZoomRef.current;
    const zoomedOut = zoom <= lastSearchZoomRef.current - 0.9;
    const zoomedInForDetail =
      (isAreaModeRef.current || isTruncatedRef.current) &&
      zoom >= lastSearchZoomRef.current + 0.9;

    if (rawBounds && (movedKm >= 0.4 || zoomedOut || zoomedInForDetail)) {
      const ne = rawBounds.getNorthEast();
      const sw = rawBounds.getSouthWest();
      const north = ne.lat();
      const south = sw.lat();
      const east = ne.lng();
      const west = sw.lng();
      if (
        Number.isFinite(north) &&
        Number.isFinite(south) &&
        Number.isFinite(east) &&
        Number.isFinite(west) &&
        north > south &&
        east > west
      ) {
        setPendingArea({ lat, lng, bounds: { north, south, east, west }, zoom });
        return;
      }
    }
    setPendingArea(null);
  }, []);

  const orderedStations = useMemo(() => {
    return [...stations]
      .sort((a, b) => b.lat - a.lat)
      .map((st, idx) => ({ station: st, baseZ: idx + 1 }));
  }, [stations]);

  const hasRouteBanner = (routeLoading || routeSummary || routeError) && routeTarget;
  const gpsTracking = gpsStatus === 'tracking';
  const gpsLocating = gpsStatus === 'locating';
  const hasSelected = selectedStationId !== null;

  return (
    <div className="relative h-full w-full bg-slate-100 dark:bg-slate-950">
      <GoogleMap
        key={isDark ? 'dark' : 'light'}
        colorScheme={isDark ? 'DARK' : 'LIGHT'}
        mapId="DEMO_MAP_ID"
        internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
        defaultCenter={{
          lat: userPoint.lat,
          lng: userPoint.lng,
        }}
        defaultZoom={isAreaMode ? lastSearchZoomRef.current : zoomForRadius(radiusKm)}
        gestureHandling="greedy"
        clickableIcons={false}
        disableDefaultUI={true}
        cameraControl={false}
        zoomControl={false}
        streetViewControl={false}
        mapTypeControl={false}
        fullscreenControl={false}
        rotateControl={false}
        scaleControl={false}
        onDragstart={handleDragStart}
        onIdle={handleIdle}
        className="h-full w-full"
      >
        {!isAreaMode && (
          <RadiusCircle
            lat={userPoint.lat}
            lng={userPoint.lng}
            radiusKm={radiusKm}
            isDark={isDark}
          />
        )}

        <CameraController
          lat={userPoint.lat}
          lng={userPoint.lng}
          radiusKm={radiusKm}
          cameraVersion={cameraVersion}
          recenterVersion={recenterVersion}
          focusTarget={focusTarget}
          hasActiveRoute={routeTarget !== null}
          onProgrammaticMove={markProgrammaticMove}
        />

        <RouteOverlay
          isDark={isDark}
          originLat={userPoint.lat}
          originLng={userPoint.lng}
          target={routeTarget}
          onRouteSummary={onRouteSummary}
          onRouteState={onRouteState}
          onProgrammaticMove={markProgrammaticMove}
        />

        {/* Reference / live GPS marker */}
        <AdvancedMarker
          position={{ lat: userPoint.lat, lng: userPoint.lng }}
          zIndex={900}
          anchorPoint={AdvancedMarkerAnchorPoint.CENTER}
          title={gpsTracking ? 'Tu ubicación actual' : 'Centro de búsqueda'}
        >
          <div className="relative flex items-center justify-center">
            {gpsTracking && (
              <span
                className="absolute h-8 w-8 rounded-full bg-blue-500/25 animate-ping dark:bg-blue-400/35"
                aria-hidden="true"
              />
            )}
            <span className="h-4 w-4 rounded-full border-[2.5px] border-white bg-blue-600 shadow-md dark:border-slate-900 dark:bg-blue-500" />
          </div>
        </AdvancedMarker>

        {/* Station price pins */}
        {orderedStations.map(({ station, baseZ }) => {
          const isSelected = station.id === selectedStationId;
          const isTop = station.id === topStationId;

          let zIndex = baseZ;
          if (station.priceTier === 'low') zIndex += 150;
          if (isTop) zIndex = 880;
          if (isSelected) zIndex = 1000;

          let pinClasses =
            'bg-slate-900 text-white border-white/90 dark:bg-slate-100 dark:text-slate-950 dark:border-slate-900/90';
          let arrowColor = 'border-t-slate-900 dark:border-t-slate-100';

          if (isSelected) {
            pinClasses =
              'bg-blue-700 text-white border-white ring-2 ring-blue-700/35 scale-110 dark:bg-blue-600 dark:border-white dark:ring-blue-400/45';
            arrowColor = 'border-t-blue-700 dark:border-t-blue-600';
          } else if (isTop) {
            pinClasses =
              'bg-emerald-700 text-white border-white ring-2 ring-emerald-700/25 dark:bg-emerald-500 dark:text-slate-950 dark:border-slate-900 dark:ring-emerald-400/35';
            arrowColor = 'border-t-emerald-700 dark:border-t-emerald-500';
          } else if (station.priceTier === 'low') {
            pinClasses =
              'bg-emerald-800 text-white border-white/90 dark:bg-emerald-700 dark:text-white dark:border-slate-900/90';
            arrowColor = 'border-t-emerald-800 dark:border-t-emerald-700';
          } else if (station.priceTier === 'high') {
            pinClasses =
              'bg-white text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-600';
            arrowColor = 'border-t-white dark:border-t-slate-800';
          }

          return (
            <AdvancedMarker
              key={station.id}
              position={{ lat: station.lat, lng: station.lng }}
              zIndex={zIndex}
              anchorPoint={AdvancedMarkerAnchorPoint.BOTTOM}
              title={`${station.name} — ${formatPrice(station.selectedPrice)}`}
              onClick={() => onSelectStation(station)}
            >
              <div className="flex flex-col items-center cursor-pointer select-none">
                <span
                  className={`font-mono-num inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-semibold leading-tight shadow-sm transition-transform duration-150 ${pinClasses}`}
                >
                  {isTop && <span className="text-[10px] font-sans font-bold">#1</span>}
                  {formatPrice(station.selectedPrice)}
                </span>
                <span
                  className={`h-0 w-0 border-x-[5px] border-t-[5px] border-x-transparent ${arrowColor}`}
                  aria-hidden="true"
                />
              </div>
            </AdvancedMarker>
          );
        })}
      </GoogleMap>

      {/* "Buscar en esta zona" floating button */}
      {pendingArea && !hasRouteBanner && (
        <div className="pointer-events-none absolute inset-x-0 top-3.5 z-20 flex justify-center px-4">
          <button
            type="button"
            onClick={() => {
              const target = pendingArea;
              lastSearchZoomRef.current = target.zoom;
              suppressIdleUntilRef.current = Date.now() + 600;
              setPendingArea(null);
              onSearchArea({ lat: target.lat, lng: target.lng, bounds: target.bounds });
            }}
            className="pointer-events-auto inline-flex h-10 items-center gap-2 rounded-full border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-900 shadow-md transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 whitespace-nowrap dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <Search
              className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400"
              aria-hidden="true"
            />
            Buscar en esta zona
          </button>
        </div>
      )}

      {/* Subtle note when zoomed out beyond pin cap */}
      {!pendingArea && !hasRouteBanner && totalInArea > stations.length && stations.length > 0 && (
        <div className="pointer-events-none absolute inset-x-0 top-3 z-10 flex justify-center px-4">
          <p className="rounded-lg border border-slate-200/80 bg-white/90 px-2.5 py-1 text-[11px] text-slate-600 shadow-xs backdrop-blur-sm dark:border-slate-700/80 dark:bg-slate-900/90 dark:text-slate-300">
            Mostrando <span className="font-mono-num font-semibold">{stations.length}</span> de{' '}
            <span className="font-mono-num font-semibold">{totalInArea}</span> · acerca para ver
            todas
          </p>
        </div>
      )}

      {/* Active route floating summary strip */}
      {hasRouteBanner && routeTarget && (
        <div className="absolute left-3.5 top-3.5 z-20 max-w-xs rounded-xl border border-slate-200 bg-white/95 px-3.5 py-2.5 shadow-md backdrop-blur-sm dark:border-slate-700 dark:bg-slate-900/95">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                {routeTarget.name}
              </p>
              {routeLoading && (
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Calculando ruta...
                </p>
              )}
              {routeError && (
                <p className="mt-0.5 text-xs text-amber-800 dark:text-amber-400">{routeError}</p>
              )}
              {routeSummary && !routeLoading && (
                <p className="font-mono-num mt-0.5 text-xs font-medium text-blue-700 dark:text-blue-400">
                  {Math.max(1, Math.round(routeSummary.durationMillis / 60000))} min ·{' '}
                  {formatDistance(routeSummary.distanceMeters / 1000)}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={onClearRoute}
              aria-label="Cerrar ruta"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Floating bottom controls: Filters (left) & Current Location GPS (right) */}
      <button
        type="button"
        onClick={onOpenFilters}
        className={`absolute bottom-7 left-3.5 z-20 inline-flex h-11 items-center gap-2 rounded-full border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-900 shadow-lg transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 whitespace-nowrap dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 ${
          hasSelected ? 'hidden sm:inline-flex' : 'inline-flex'
        }`}
      >
        <SlidersHorizontal
          className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400"
          aria-hidden="true"
        />
        <span>Filtros</span>
        <span className="font-normal text-slate-400 dark:text-slate-500">
          · {fuelLabel} · {isAreaMode ? 'Zona' : `${radiusKm} km`}
        </span>
      </button>

      <button
        type="button"
        onClick={onToggleGps}
        aria-label={gpsTracking ? 'Centrar en mi ubicación actual' : 'Ir a mi ubicación actual'}
        title={gpsTracking ? 'Centrar en mi ubicación' : 'Mi ubicación actual'}
        className={`absolute bottom-7 right-3.5 z-20 flex h-12 w-12 items-center justify-center rounded-full border shadow-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 ${
          gpsTracking && !isPannedAway
            ? 'border-blue-700 bg-blue-700 text-white hover:bg-blue-800 dark:border-blue-600 dark:bg-blue-600 dark:hover:bg-blue-500'
            : gpsTracking
              ? 'border-slate-200 bg-white text-blue-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-blue-400 dark:hover:bg-slate-800'
              : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800'
        } ${hasSelected ? 'hidden sm:flex' : 'flex'}`}
      >
        {gpsLocating ? (
          <Loader2 className="h-5 w-5 animate-spin" />
        ) : (
          <LocateFixed className="h-5 w-5" />
        )}
      </button>
    </div>
  );
}
