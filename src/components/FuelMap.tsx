import { useCallback, useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { Loader2, LocateFixed, Search, SlidersHorizontal, X } from 'lucide-react';
import { formatDistance, formatPrice } from '../data/countries.ts';
import type { GpsStatus } from '../hooks/useLiveLocation.ts';
import type { MapBounds, RouteSummary, StationResult, UserPoint } from '../types/fuel.ts';

maplibregl.setWorkerUrl(workerUrl);

interface FuelMapProps {
  isDark: boolean;
  userPoint: UserPoint;
  liveLocation: { lat: number; lng: number } | null;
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

const LIGHT_STYLE_URL = 'https://tiles.openfreemap.org/styles/bright';
const DARK_STYLE_URL = 'https://tiles.openfreemap.org/styles/dark';

const RADIUS_SOURCE_ID = '0ctank-radius-source';
const RADIUS_FILL_ID = '0ctank-radius-fill';
const RADIUS_LINE_ID = '0ctank-radius-line';
const ROUTE_SOURCE_ID = '0ctank-route-source';
const ROUTE_LINE_ID = '0ctank-route-line';

const RECENTER_ZOOM = 15.2;

function zoomForRadius(radiusKm: number): number {
  if (radiusKm <= 2) return 13.5;
  if (radiusKm <= 5) return 12.2;
  if (radiusKm <= 10) return 11.2;
  return 10.2;
}

function approxDistanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = (lat2 - lat1) * 111.32;
  const dLng = (lng2 - lng1) * 111.32 * Math.cos(toRad((lat1 + lat2) / 2));
  return Math.hypot(dLat, dLng);
}

function createCircleFeature(lng: number, lat: number, radiusKm: number, steps = 72) {
  const coords: Array<[number, number]> = [];
  const earthRadiusKm = 6371;
  const latRad = (lat * Math.PI) / 180;
  const lngRad = (lng * Math.PI) / 180;
  const angDist = radiusKm / earthRadiusKm;

  for (let i = 0; i <= steps; i++) {
    const bearing = (i * 2 * Math.PI) / steps;
    const pLat = Math.asin(
      Math.sin(latRad) * Math.cos(angDist) +
        Math.cos(latRad) * Math.sin(angDist) * Math.cos(bearing),
    );
    const pLng =
      lngRad +
      Math.atan2(
        Math.sin(bearing) * Math.sin(angDist) * Math.cos(latRad),
        Math.cos(angDist) - Math.sin(latRad) * Math.sin(pLat),
      );
    coords.push([(pLng * 180) / Math.PI, (pLat * 180) / Math.PI]);
  }

  return {
    type: 'Feature' as const,
    properties: {},
    geometry: {
      type: 'Polygon' as const,
      coordinates: [coords],
    },
  };
}

function emptyFeatureCollection() {
  return {
    type: 'FeatureCollection' as const,
    features: [],
  };
}

type DarkPaintProp = Parameters<maplibregl.Map['setPaintProperty']>[1];
type DarkPaintValue = Parameters<maplibregl.Map['setPaintProperty']>[2];

// Restyles OpenFreeMap's near-black OLED dark style into a softer, readable slate-navy night map.
const DARK_LAYER_OVERRIDES: ReadonlyArray<readonly [string, DarkPaintProp, DarkPaintValue]> = [
  ['background', 'background-color', '#242f3e'],
  ['landuse_residential', 'fill-color', '#293647'],
  ['landuse_residential', 'fill-opacity', 0.65],
  ['landcover_wood', 'fill-color', '#1f3530'],
  ['landuse_park', 'fill-color', '#233c36'],
  ['landcover_ice_shelf', 'fill-color', '#304054'],
  ['landcover_glacier', 'fill-color', '#334459'],
  ['water', 'fill-color', '#17263c'],
  ['waterway', 'line-color', '#17263c'],
  ['building', 'fill-color', '#2e3c4e'],
  ['building', 'fill-outline-color', '#3c4d63'],
  ['aeroway-area', 'fill-color', '#202b38'],
  ['aeroway-runway-casing', 'line-color', '#42556d'],
  ['aeroway-runway', 'line-color', '#556a85'],
  ['aeroway-taxiway', 'line-color', '#3c4e64'],
  ['road_area_pier', 'fill-color', '#2d3b4d'],
  ['road_pier', 'line-color', '#2d3b4d'],
  ['highway_path', 'line-color', '#394a60'],
  ['highway_minor', 'line-color', '#384960'],
  ['highway_minor', 'line-opacity', 0.95],
  ['highway_major_casing', 'line-color', '#253244'],
  ['highway_major_inner', 'line-color', '#4e627d'],
  ['highway_major_subtle', 'line-color', '#455770'],
  ['highway_motorway_casing', 'line-color', '#3d352a'],
  ['highway_motorway_inner', 'line-color', '#8c7a5b'],
  ['highway_motorway_subtle', 'line-color', '#76674d'],
  ['road_oneway', 'icon-opacity', 0.55],
  ['road_oneway_opposite', 'icon-opacity', 0.55],
  ['railway', 'line-color', '#41536a'],
  ['railway_dashline', 'line-color', '#242f3e'],
  ['railway_minor', 'line-color', '#41536a'],
  ['railway_minor_dashline', 'line-color', '#242f3e'],
  ['railway_transit', 'line-color', '#41536a'],
  ['railway_transit_dashline', 'line-color', '#242f3e'],
  ['boundary_state', 'line-color', '#556882'],
  ['boundary_country_z0-4', 'line-color', '#6b809c'],
  ['boundary_country_z5-', 'line-color', '#6b809c'],
  ['water_name', 'text-color', '#7ea6d6'],
  ['water_name', 'text-halo-color', '#17263c'],
  ['water_name', 'text-halo-width', 1.2],
  ['highway_name_other', 'text-color', '#c7d2e0'],
  ['highway_name_other', 'text-halo-color', '#1d2735'],
  ['highway_name_other', 'text-halo-width', 1.2],
  ['highway_name_motorway', 'text-color', '#f3e7d0'],
  ['highway_name_motorway', 'text-halo-color', '#2b251d'],
  ['highway_name_motorway', 'text-halo-width', 1.2],
  ['place_other', 'text-color', '#a9bad0'],
  ['place_other', 'text-halo-color', '#1c2633'],
  ['place_suburb', 'text-color', '#a9bad0'],
  ['place_suburb', 'text-halo-color', '#1c2633'],
  ['place_village', 'text-color', '#a9bad0'],
  ['place_village', 'text-halo-color', '#1c2633'],
  ['place_town', 'text-color', '#d0dae6'],
  ['place_town', 'text-halo-color', '#1a2330'],
  ['place_city', 'text-color', '#dce4ee'],
  ['place_city', 'text-halo-color', '#1a2330'],
  ['place_city_large', 'text-color', '#e6ecf4'],
  ['place_city_large', 'text-halo-color', '#1a2330'],
  ['place_state', 'text-color', '#bccad9'],
  ['place_state', 'text-halo-color', '#1a2330'],
  ['place_country_other', 'text-color', '#bccad9'],
  ['place_country_other', 'text-halo-color', '#1a2330'],
  ['place_country_minor', 'text-color', '#c7d3e2'],
  ['place_country_minor', 'text-halo-color', '#1a2330'],
  ['place_country_major', 'text-color', '#d8e1ec'],
  ['place_country_major', 'text-halo-color', '#1a2330'],
];

function applyDarkMapPalette(map: maplibregl.Map): void {
  for (const [layerId, property, value] of DARK_LAYER_OVERRIDES) {
    if (map.getLayer(layerId)) {
      map.setPaintProperty(layerId, property, value);
    }
  }
}

function updateUserDotElement(root: HTMLDivElement, tracking: boolean): void {
  root.className = 'relative z-40 flex h-4 w-4 items-center justify-center pointer-events-none';
  root.setAttribute('aria-label', tracking ? 'Tu ubicación actual' : 'Centro de búsqueda');
  root.replaceChildren();

  if (tracking) {
    const halo = document.createElement('span');
    halo.className =
      'absolute h-8 w-8 rounded-full bg-blue-500/25 animate-ping dark:bg-blue-400/35';
    halo.setAttribute('aria-hidden', 'true');
    root.appendChild(halo);
  }

  const dot = document.createElement('span');
  dot.className =
    'h-4 w-4 rounded-full border-[2.5px] border-white bg-blue-600 shadow-md dark:border-slate-900 dark:bg-blue-500';
  root.appendChild(dot);
}

function updateStationPinElement(
  root: HTMLButtonElement,
  name: string,
  priceText: string,
  tier: StationResult['priceTier'],
  isTop: boolean,
  isSelected: boolean,
): void {
  let zClass = 'z-10';
  let pinClasses =
    'bg-slate-900 text-white border-white/90 dark:bg-slate-100 dark:text-slate-950 dark:border-slate-900/90';
  let arrowColor = 'border-t-slate-900 dark:border-t-slate-100';

  if (isSelected) {
    zClass = 'z-50';
    pinClasses =
      'bg-blue-700 text-white border-white ring-2 ring-blue-700/35 scale-110 dark:bg-blue-600 dark:border-white dark:ring-blue-400/45';
    arrowColor = 'border-t-blue-700 dark:border-t-blue-600';
  } else if (isTop) {
    zClass = 'z-30';
    pinClasses =
      'bg-emerald-700 text-white border-white ring-2 ring-emerald-700/25 dark:bg-emerald-500 dark:text-slate-950 dark:border-slate-900 dark:ring-emerald-400/35';
    arrowColor = 'border-t-emerald-700 dark:border-t-emerald-500';
  } else if (tier === 'low') {
    zClass = 'z-20';
    pinClasses =
      'bg-emerald-800 text-white border-white/90 dark:bg-emerald-700 dark:text-white dark:border-slate-900/90';
    arrowColor = 'border-t-emerald-800 dark:border-t-emerald-700';
  } else if (tier === 'high') {
    pinClasses =
      'bg-white text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-600';
    arrowColor = 'border-t-white dark:border-t-slate-800';
  }

  root.type = 'button';
  root.className = `${zClass} inline-flex w-max flex-col items-center cursor-pointer select-none border-0 bg-transparent p-0 focus-visible:outline-none`;
  root.title = `${name} — ${priceText}`;
  root.setAttribute('aria-label', `${name}, ${priceText}`);

  const badge = document.createElement('span');
  badge.className = `font-mono-num inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-semibold leading-tight shadow-sm whitespace-nowrap transition-transform duration-150 ${pinClasses}`;

  if (isTop) {
    const rank = document.createElement('span');
    rank.className = 'text-[10px] font-sans font-bold';
    rank.textContent = '#1';
    badge.appendChild(rank);
  }

  badge.appendChild(document.createTextNode(priceText));

  const arrow = document.createElement('span');
  arrow.className = `h-0 w-0 border-x-[5px] border-t-[5px] border-x-transparent ${arrowColor}`;
  arrow.setAttribute('aria-hidden', 'true');

  root.replaceChildren(badge, arrow);
}

interface OsrmResponse {
  routes?: Array<{
    distance?: number;
    duration?: number;
    geometry?: {
      coordinates?: unknown;
    };
  }>;
}

interface StationMarkerEntry {
  marker: maplibregl.Marker;
  element: HTMLButtonElement;
  station: StationResult;
  signature: string;
}

export function FuelMap({
  isDark,
  userPoint,
  liveLocation,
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
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const styleReadyRef = useRef<boolean>(false);
  const userMarkerRef = useRef<{
    marker: maplibregl.Marker;
    element: HTMLDivElement;
    tracking: boolean;
  } | null>(null);
  const stationMarkersRef = useRef<Map<string, StationMarkerEntry>>(new Map());
  const routeCoordsRef = useRef<Array<[number, number]> | null>(null);
  const lastRouteKeyRef = useRef<string | null>(null);

  const [mapError, setMapError] = useState<string | null>(null);
  const [pendingArea, setPendingArea] = useState<{
    lat: number;
    lng: number;
    bounds: MapBounds;
    zoom: number;
  } | null>(null);
  const [isPannedAway, setIsPannedAway] = useState(false);

  const suppressMoveUntilRef = useRef<number>(Date.now() + 900);
  const lastCameraVersionRef = useRef<number>(cameraVersion);
  const lastRecenterVersionRef = useRef<number>(recenterVersion);
  const lastFocusVersionRef = useRef<number>(focusTarget?.version ?? -1);
  const lastSearchZoomRef = useRef<number>(zoomForRadius(radiusKm));
  const initialRef = useRef({
    lat: userPoint.lat,
    lng: userPoint.lng,
    zoom: zoomForRadius(radiusKm),
    dark: isDark,
  });
  const lastStyleDarkRef = useRef<boolean>(isDark);

  const userPointRef = useRef(userPoint);
  const liveLocationRef = useRef(liveLocation);
  const radiusKmRef = useRef(radiusKm);
  const routeTargetRef = useRef(routeTarget);
  const isAreaModeRef = useRef(isAreaMode);
  const isTruncatedRef = useRef(totalInArea > stations.length);
  const isDarkRef = useRef(isDark);
  const onSelectStationRef = useRef(onSelectStation);
  const onRouteSummaryRef = useRef(onRouteSummary);
  const onRouteStateRef = useRef(onRouteState);

  useEffect(() => {
    userPointRef.current = userPoint;
    liveLocationRef.current = liveLocation;
    radiusKmRef.current = radiusKm;
    routeTargetRef.current = routeTarget;
    isAreaModeRef.current = isAreaMode;
    isTruncatedRef.current = totalInArea > stations.length;
    isDarkRef.current = isDark;
    onSelectStationRef.current = onSelectStation;
    onRouteSummaryRef.current = onRouteSummary;
    onRouteStateRef.current = onRouteState;
  });

  useEffect(() => {
    if (routeTarget) setPendingArea(null);
  }, [routeTarget]);

  useEffect(() => {
    if (!isAreaMode) {
      lastSearchZoomRef.current = zoomForRadius(radiusKm);
    }
  }, [isAreaMode, radiusKm, cameraVersion, recenterVersion]);

  const markProgrammaticMove = useCallback((centeredOnUser = true) => {
    suppressMoveUntilRef.current = Date.now() + 700;
    setPendingArea(null);
    setIsPannedAway(!centeredOnUser);
  }, []);

  const syncVectorOverlays = useCallback(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;

    const dark = isDarkRef.current;
    const pt = userPointRef.current;
    const rKm = radiusKmRef.current;
    const areaMode = isAreaModeRef.current;
    const routeCoords = routeCoordsRef.current;

    const radiusData = areaMode
      ? emptyFeatureCollection()
      : createCircleFeature(pt.lng, pt.lat, rKm);

    const existingRadius = map.getSource(RADIUS_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
    if (existingRadius) {
      existingRadius.setData(radiusData);
      map.setPaintProperty(RADIUS_FILL_ID, 'fill-color', dark ? '#10b981' : '#047857');
      map.setPaintProperty(RADIUS_FILL_ID, 'fill-opacity', dark ? 0.12 : 0.05);
      map.setPaintProperty(RADIUS_LINE_ID, 'line-color', dark ? '#34d399' : '#047857');
      map.setPaintProperty(RADIUS_LINE_ID, 'line-opacity', dark ? 0.55 : 0.3);
    } else {
      map.addSource(RADIUS_SOURCE_ID, { type: 'geojson', data: radiusData });
      map.addLayer({
        id: RADIUS_FILL_ID,
        type: 'fill',
        source: RADIUS_SOURCE_ID,
        paint: {
          'fill-color': dark ? '#10b981' : '#047857',
          'fill-opacity': dark ? 0.12 : 0.05,
        },
      });
      map.addLayer({
        id: RADIUS_LINE_ID,
        type: 'line',
        source: RADIUS_SOURCE_ID,
        paint: {
          'line-color': dark ? '#34d399' : '#047857',
          'line-opacity': dark ? 0.55 : 0.3,
          'line-width': 1.5,
        },
      });
    }

    const routeData =
      routeCoords && routeCoords.length >= 2
        ? {
            type: 'Feature' as const,
            properties: {},
            geometry: { type: 'LineString' as const, coordinates: routeCoords },
          }
        : emptyFeatureCollection();

    const existingRoute = map.getSource(ROUTE_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
    if (existingRoute) {
      existingRoute.setData(routeData);
      map.setPaintProperty(ROUTE_LINE_ID, 'line-color', dark ? '#60a5fa' : '#1d4ed8');
    } else {
      map.addSource(ROUTE_SOURCE_ID, { type: 'geojson', data: routeData });
      map.addLayer({
        id: ROUTE_LINE_ID,
        type: 'line',
        source: ROUTE_SOURCE_ID,
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': dark ? '#60a5fa' : '#1d4ed8',
          'line-width': 5,
          'line-opacity': 0.92,
        },
      });
    }
  }, []);

  // Initialize MapLibre GL map once.
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const initial = initialRef.current;
    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: el,
        style: initial.dark ? DARK_STYLE_URL : LIGHT_STYLE_URL,
        center: [initial.lng, initial.lat],
        zoom: initial.zoom,
        minZoom: 3,
        maxZoom: 18,
        attributionControl: false,
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
      });
    } catch {
      setMapError('Tu navegador no permite mostrar el mapa interactivo (WebGL desactivado).');
      return;
    }

    map.touchZoomRotate.disableRotation();
    map.addControl(new maplibregl.AttributionControl({ compact: false }), 'bottom-right');

    const handleStyleLoad = () => {
      styleReadyRef.current = true;
      if (isDarkRef.current) {
        applyDarkMapPalette(map);
      }
      syncVectorOverlays();
    };

    const handleDragStart = () => {
      suppressMoveUntilRef.current = 0;
      setIsPannedAway(true);
    };

    const handleZoomStart = (e: maplibregl.MapLibreEvent) => {
      if (e.originalEvent) {
        suppressMoveUntilRef.current = 0;
      }
    };

    const handleMoveEnd = () => {
      if (Date.now() < suppressMoveUntilRef.current) return;
      const center = map.getCenter();
      if (!Number.isFinite(center.lat) || !Number.isFinite(center.lng)) return;

      const movedFromSearchKm = approxDistanceKm(
        center.lat,
        center.lng,
        userPointRef.current.lat,
        userPointRef.current.lng,
      );
      const gpsAnchor = liveLocationRef.current;
      const movedFromGpsKm = gpsAnchor
        ? approxDistanceKm(center.lat, center.lng, gpsAnchor.lat, gpsAnchor.lng)
        : movedFromSearchKm;
      setIsPannedAway(movedFromGpsKm >= 0.06);

      const movedKm = movedFromSearchKm;

      if (routeTargetRef.current) return;
      const bounds = map.getBounds();
      const zoom = map.getZoom();
      const zoomedOut = zoom <= lastSearchZoomRef.current - 0.9;
      const zoomedInForDetail =
        (isAreaModeRef.current || isTruncatedRef.current) &&
        zoom >= lastSearchZoomRef.current + 0.9;

      if (movedKm >= 0.4 || zoomedOut || zoomedInForDetail) {
        const north = bounds.getNorth();
        const south = bounds.getSouth();
        const east = bounds.getEast();
        const west = bounds.getWest();
        if (
          Number.isFinite(north) &&
          Number.isFinite(south) &&
          Number.isFinite(east) &&
          Number.isFinite(west) &&
          north > south &&
          east > west
        ) {
          setPendingArea({
            lat: center.lat,
            lng: center.lng,
            bounds: { north, south, east, west },
            zoom,
          });
          return;
        }
      }
      setPendingArea(null);
    };

    map.on('style.load', handleStyleLoad);
    map.on('dragstart', handleDragStart);
    map.on('zoomstart', handleZoomStart);
    map.on('moveend', handleMoveEnd);

    const resizeObserver = new ResizeObserver(() => {
      if (el.offsetWidth > 0 && el.offsetHeight > 0) {
        map.resize();
      }
    });
    resizeObserver.observe(el);

    mapRef.current = map;
    lastStyleDarkRef.current = initial.dark;

    return () => {
      resizeObserver.disconnect();
      map.off('style.load', handleStyleLoad);
      map.off('dragstart', handleDragStart);
      map.off('zoomstart', handleZoomStart);
      map.off('moveend', handleMoveEnd);
      for (const entry of stationMarkersRef.current.values()) {
        entry.marker.remove();
      }
      stationMarkersRef.current.clear();
      if (userMarkerRef.current) {
        userMarkerRef.current.marker.remove();
        userMarkerRef.current = null;
      }
      styleReadyRef.current = false;
      map.remove();
      mapRef.current = null;
      lastRouteKeyRef.current = null;
    };
  }, [syncVectorOverlays]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || lastStyleDarkRef.current === isDark) return;
    lastStyleDarkRef.current = isDark;
    styleReadyRef.current = false;
    map.setStyle(isDark ? DARK_STYLE_URL : LIGHT_STYLE_URL, { diff: false });
  }, [isDark]);

  useEffect(() => {
    syncVectorOverlays();
  }, [userPoint.lat, userPoint.lng, radiusKm, isAreaMode, isDark, syncVectorOverlays]);

  const gpsTracking = gpsStatus === 'tracking';
  const liveLat = liveLocation?.lat ?? NaN;
  const liveLng = liveLocation?.lng ?? NaN;
  const hasLiveLocation = Number.isFinite(liveLat) && Number.isFinite(liveLng);

  // Render the blue location dot strictly at the user's real GPS position.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const existing = userMarkerRef.current;
    if (!hasLiveLocation) {
      if (existing) {
        existing.marker.remove();
        userMarkerRef.current = null;
      }
      return;
    }

    if (!existing) {
      const element = document.createElement('div');
      updateUserDotElement(element, gpsTracking);
      const marker = new maplibregl.Marker({ element, anchor: 'center' })
        .setLngLat([liveLng, liveLat])
        .addTo(map);
      userMarkerRef.current = { marker, element, tracking: gpsTracking };
    } else {
      existing.marker.setLngLat([liveLng, liveLat]);
      if (existing.tracking !== gpsTracking) {
        updateUserDotElement(existing.element, gpsTracking);
        existing.tracking = gpsTracking;
      }
    }
  }, [hasLiveLocation, liveLat, liveLng, gpsTracking]);

  // Camera updates: explicit GPS recenter zooms close like Maps; radius/initial fix frames the radius.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const isExplicitRecenter = lastRecenterVersionRef.current !== recenterVersion;
    const isCameraChange = lastCameraVersionRef.current !== cameraVersion;
    if (!isExplicitRecenter && (!isCameraChange || routeTarget !== null)) return;

    lastCameraVersionRef.current = cameraVersion;
    lastRecenterVersionRef.current = recenterVersion;

    const targetLat = isExplicitRecenter && hasLiveLocation ? liveLat : userPoint.lat;
    const targetLng = isExplicitRecenter && hasLiveLocation ? liveLng : userPoint.lng;
    const targetZoom = isExplicitRecenter
      ? Math.max(map.getZoom(), RECENTER_ZOOM)
      : zoomForRadius(radiusKm);

    const currentCenter = map.getCenter();
    const jumpFar = approxDistanceKm(currentCenter.lat, currentCenter.lng, targetLat, targetLng) > 60;

    markProgrammaticMove(isExplicitRecenter || userPoint.source === 'gps');
    if (jumpFar) {
      map.jumpTo({ center: [targetLng, targetLat], zoom: targetZoom });
    } else {
      map.easeTo({
        center: [targetLng, targetLat],
        zoom: targetZoom,
        duration: isExplicitRecenter ? 420 : 350,
      });
    }
  }, [
    userPoint.lat,
    userPoint.lng,
    userPoint.source,
    hasLiveLocation,
    liveLat,
    liveLng,
    radiusKm,
    cameraVersion,
    recenterVersion,
    routeTarget,
    markProgrammaticMove,
  ]);

  const focusLat = focusTarget?.lat ?? NaN;
  const focusLng = focusTarget?.lng ?? NaN;
  const focusVersion = focusTarget?.version ?? -1;

  useEffect(() => {
    const map = mapRef.current;
    if (!map || focusVersion < 0 || !Number.isFinite(focusLat) || !Number.isFinite(focusLng)) {
      return;
    }
    if (lastFocusVersionRef.current === focusVersion) return;
    lastFocusVersionRef.current = focusVersion;
    markProgrammaticMove(false);
    map.easeTo({
      center: [focusLng, focusLat],
      zoom: Math.max(map.getZoom(), 13.5),
      duration: 350,
    });
  }, [focusLat, focusLng, focusVersion, markProgrammaticMove]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const activeIds = new Set<string>();
    const registry = stationMarkersRef.current;

    for (const station of stations) {
      activeIds.add(station.id);
      const isSelected = station.id === selectedStationId;
      const isTop = station.id === topStationId;
      const priceText = formatPrice(station.selectedPrice);
      const signature = `${station.lat.toFixed(6)}|${station.lng.toFixed(6)}|${priceText}|${station.priceTier}|${isTop ? 1 : 0}|${isSelected ? 1 : 0}`;
      const existing = registry.get(station.id);

      if (existing) {
        existing.station = station;
        if (existing.signature !== signature) {
          existing.marker.setLngLat([station.lng, station.lat]);
          updateStationPinElement(
            existing.element,
            station.name,
            priceText,
            station.priceTier,
            isTop,
            isSelected,
          );
          existing.signature = signature;
        }
      } else {
        const element = document.createElement('button');
        updateStationPinElement(element, station.name, priceText, station.priceTier, isTop, isSelected);
        const marker = new maplibregl.Marker({ element, anchor: 'bottom' })
          .setLngLat([station.lng, station.lat])
          .addTo(map);
        const entry: StationMarkerEntry = { marker, element, station, signature };
        element.addEventListener('click', (event) => {
          event.stopPropagation();
          onSelectStationRef.current(entry.station);
        });
        registry.set(station.id, entry);
      }
    }

    for (const [id, entry] of registry.entries()) {
      if (!activeIds.has(id)) {
        entry.marker.remove();
        registry.delete(id);
      }
    }
  }, [stations, selectedStationId, topStationId]);

  // Always compute driving routes from the user's real GPS location (never from a searched area center).
  const targetId = routeTarget?.id ?? '';
  const destLat = routeTarget?.lat ?? NaN;
  const destLng = routeTarget?.lng ?? NaN;
  const originKey = hasLiveLocation ? `${liveLat.toFixed(4)},${liveLng.toFixed(4)}` : '';
  const destKey = targetId ? `${destLat.toFixed(5)},${destLng.toFixed(5)}` : '';
  const waitingForGpsForRoute = Boolean(destKey) && !hasLiveLocation && gpsStatus === 'locating';

  useEffect(() => {
    const map = mapRef.current;

    if (!destKey || !Number.isFinite(destLat) || !Number.isFinite(destLng)) {
      if (routeCoordsRef.current !== null) {
        routeCoordsRef.current = null;
        syncVectorOverlays();
      }
      lastRouteKeyRef.current = null;
      onRouteSummaryRef.current(null);
      onRouteStateRef.current({ loading: false, error: null });
      return;
    }

    if (!map) return;

    if (!hasLiveLocation) {
      if (routeCoordsRef.current !== null) {
        routeCoordsRef.current = null;
        syncVectorOverlays();
      }
      lastRouteKeyRef.current = null;
      onRouteSummaryRef.current(null);
      if (waitingForGpsForRoute) {
        onRouteStateRef.current({ loading: true, error: null });
      } else {
        onRouteStateRef.current({
          loading: false,
          error: 'Activa tu ubicación para trazar la ruta o usa "Abrir en Maps".',
        });
      }
      return;
    }

    const requestKey = `${originKey}->${destKey}:${targetId}`;
    if (lastRouteKeyRef.current === requestKey && routeCoordsRef.current) {
      return;
    }

    if (routeCoordsRef.current !== null) {
      routeCoordsRef.current = null;
      syncVectorOverlays();
    }

    const origin = liveLocationRef.current;
    if (!origin) return;

    const controller = new AbortController();
    let timedOut = false;
    const timer = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 12000);
    onRouteStateRef.current({ loading: true, error: null });

    const url = `https://router.project-osrm.org/route/v1/driving/${origin.lng.toFixed(6)},${origin.lat.toFixed(6)};${destLng.toFixed(6)},${destLat.toFixed(6)}?overview=full&geometries=geojson`;

    fetch(url, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error('OSRM_ERROR');
        return (await res.json()) as OsrmResponse;
      })
      .then((data) => {
        if (controller.signal.aborted) return;
        const primary = data?.routes?.[0];
        const rawCoords = primary?.geometry?.coordinates;
        if (!primary || !Array.isArray(rawCoords) || rawCoords.length < 2) {
          onRouteSummaryRef.current(null);
          onRouteStateRef.current({ loading: false, error: 'No se encontró ruta.' });
          return;
        }

        const coords: Array<[number, number]> = [];
        for (const pt of rawCoords) {
          if (
            Array.isArray(pt) &&
            pt.length >= 2 &&
            typeof pt[0] === 'number' &&
            typeof pt[1] === 'number' &&
            Number.isFinite(pt[0]) &&
            Number.isFinite(pt[1])
          ) {
            coords.push([pt[0], pt[1]]);
          }
        }

        if (coords.length < 2) {
          onRouteSummaryRef.current(null);
          onRouteStateRef.current({ loading: false, error: 'No se encontró ruta.' });
          return;
        }

        routeCoordsRef.current = coords;
        lastRouteKeyRef.current = requestKey;
        syncVectorOverlays();

        const bounds = new maplibregl.LngLatBounds(coords[0], coords[0]);
        for (const coord of coords) {
          bounds.extend(coord);
        }
        markProgrammaticMove(false);
        map.fitBounds(bounds, {
          padding: { top: 80, right: 48, bottom: 210, left: 48 },
          duration: 450,
        });

        onRouteSummaryRef.current({
          stationId: targetId,
          distanceMeters: typeof primary.distance === 'number' ? primary.distance : 0,
          durationMillis: typeof primary.duration === 'number' ? primary.duration * 1000 : 0,
        });
        onRouteStateRef.current({ loading: false, error: null });
      })
      .catch(() => {
        if (controller.signal.aborted && !timedOut) {
          return;
        }
        onRouteSummaryRef.current(null);
        onRouteStateRef.current({
          loading: false,
          error: timedOut
            ? 'La ruta tardó demasiado. Usa "Abrir en Maps".'
            : 'No se pudo calcular la ruta. Usa "Abrir en Maps".',
        });
      })
      .finally(() => {
        window.clearTimeout(timer);
      });

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    originKey,
    destKey,
    hasLiveLocation,
    waitingForGpsForRoute,
    destLat,
    destLng,
    targetId,
    markProgrammaticMove,
    syncVectorOverlays,
  ]);

  const hasRouteBanner = (routeLoading || routeSummary || routeError) && routeTarget;
  const gpsLocating = gpsStatus === 'locating';
  const hasSelected = selectedStationId !== null;

  return (
    <div className="relative h-full w-full bg-[#f8f4f0] dark:bg-[#242f3e]">
      <div ref={containerRef} className="isolate z-0 h-full w-full" />

      {mapError && (
        <div className="absolute inset-0 z-10 flex items-center justify-center px-6 text-center">
          <p className="max-w-xs rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-700 shadow-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
            {mapError}
          </p>
        </div>
      )}

      {pendingArea && !hasRouteBanner && (
        <div className="pointer-events-none absolute inset-x-0 top-3.5 z-20 flex justify-center px-4">
          <button
            type="button"
            onClick={() => {
              const target = pendingArea;
              lastSearchZoomRef.current = target.zoom;
              suppressMoveUntilRef.current = Date.now() + 600;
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

      {!pendingArea && !hasRouteBanner && totalInArea > stations.length && stations.length > 0 && (
        <div className="pointer-events-none absolute inset-x-0 top-3 z-10 flex justify-center px-4">
          <p className="rounded-lg border border-slate-200/80 bg-white/90 px-2.5 py-1 text-[11px] text-slate-600 shadow-xs backdrop-blur-sm dark:border-slate-700/80 dark:bg-slate-900/90 dark:text-slate-300">
            Mostrando <span className="font-mono-num font-semibold">{stations.length}</span> de{' '}
            <span className="font-mono-num font-semibold">{totalInArea}</span> · acerca para ver
            todas
          </p>
        </div>
      )}

      {hasRouteBanner && routeTarget && (
        <div className="absolute left-3.5 top-3.5 z-20 max-w-xs rounded-xl border border-slate-200 bg-white/95 px-3.5 py-2.5 shadow-md backdrop-blur-sm dark:border-slate-700 dark:bg-slate-900/95">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                {routeTarget.name}
              </p>
              {routeLoading && (
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {waitingForGpsForRoute ? 'Obteniendo tu ubicación...' : 'Calculando ruta...'}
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
          gpsTracking && hasLiveLocation && !isPannedAway
            ? 'border-blue-700 bg-blue-700 text-white hover:bg-blue-800 dark:border-blue-600 dark:bg-blue-600 dark:hover:bg-blue-500'
            : hasLiveLocation
              ? 'border-slate-200 bg-white text-blue-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-blue-400 dark:hover:bg-slate-800'
              : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800'
        } ${hasSelected ? 'hidden sm:flex' : 'flex'}`}
      >
        {gpsLocating && !hasLiveLocation ? (
          <Loader2 className="h-5 w-5 animate-spin" />
        ) : (
          <LocateFixed className="h-5 w-5" />
        )}
      </button>
    </div>
  );
}
