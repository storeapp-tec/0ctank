import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Database, Download, Fuel, Map as MapIcon, Menu, Moon, Sun, X } from 'lucide-react';
import { FilterModal } from './components/FilterModal.tsx';
import { FuelMap } from './components/FuelMap.tsx';
import { StationDetailCard } from './components/StationDetailCard.tsx';
import { SyncView } from './components/SyncView.tsx';
import { FUEL_OPTIONS, isInsideMexico, MEXICO_CONFIG } from './data/countries.ts';
import { useLiveLocation } from './hooks/useLiveLocation.ts';
import type { GpsFix } from './hooks/useLiveLocation.ts';
import { usePWAInstall } from './hooks/usePWAInstall.ts';
import type {
  AppView,
  CacheStatus,
  FuelKey,
  MapBounds,
  RouteSummary,
  SortMode,
  StationResult,
  StationsResponse,
  UserPoint,
} from './types/fuel.ts';

const PREFS_KEY = '0ctank_prefs_v1';
const THEME_KEY = '0ctank_theme_v1';
const LAST_LOC_KEY = '0ctank_last_loc_v1';
const LAST_LOC_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

interface SavedPrefs {
  fuel?: FuelKey;
  radiusKm?: number;
  sortMode?: SortMode;
}

interface SavedLocation {
  lat: number;
  lng: number;
  timestamp: number;
}

function loadPrefs(): SavedPrefs {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as SavedPrefs;
  } catch {
    return {};
  }
}

function loadLastLocation(): { lat: number; lng: number } | null {
  try {
    const raw = window.localStorage.getItem(LAST_LOC_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedLocation>;
    if (
      typeof parsed.lat === 'number' &&
      typeof parsed.lng === 'number' &&
      typeof parsed.timestamp === 'number' &&
      Number.isFinite(parsed.lat) &&
      Number.isFinite(parsed.lng) &&
      Date.now() - parsed.timestamp < LAST_LOC_MAX_AGE_MS &&
      isInsideMexico(parsed.lat, parsed.lng)
    ) {
      return { lat: parsed.lat, lng: parsed.lng };
    }
    return null;
  } catch {
    return null;
  }
}

function saveLastLocation(lat: number, lng: number): void {
  try {
    const payload: SavedLocation = { lat, lng, timestamp: Date.now() };
    window.localStorage.setItem(LAST_LOC_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage write errors.
  }
}

function BrandMark() {
  return (
    <span className="inline-flex items-center gap-1.5 font-display text-lg font-extrabold tracking-tight text-slate-950 whitespace-nowrap shrink-0 dark:text-white">
      <Fuel className="h-4.5 w-4.5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
      <span>
        <span className="font-slashed-zero -mr-[0.02em] font-bold text-emerald-700 dark:text-emerald-400">
          0
        </span>
        ctank
      </span>
    </span>
  );
}

export default function App() {
  const initialPrefs = useMemo(() => loadPrefs(), []);

  const [view, setView] = useState<AppView>('map');
  const [menuOpen, setMenuOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [iosInstallOpen, setIosInstallOpen] = useState(false);
  const pwa = usePWAInstall();
  const [isDark, setIsDark] = useState<boolean>(
    () => typeof document !== 'undefined' && document.documentElement.classList.contains('dark'),
  );

  const [selectedFuel, setSelectedFuel] = useState<FuelKey>(
    initialPrefs.fuel && FUEL_OPTIONS.some((f) => f.key === initialPrefs.fuel)
      ? initialPrefs.fuel
      : MEXICO_CONFIG.defaultFuel,
  );
  const [radiusKm, setRadiusKm] = useState<number>(
    initialPrefs.radiusKm && [2, 5, 10, 20].includes(initialPrefs.radiusKm)
      ? initialPrefs.radiusKm
      : 5,
  );
  const [sortMode, setSortMode] = useState<SortMode>(
    initialPrefs.sortMode === 'distance' ? 'distance' : 'price',
  );

  const [userPoint, setUserPoint] = useState<UserPoint>(() => {
    const saved = loadLastLocation();
    return {
      lat: saved?.lat ?? MEXICO_CONFIG.defaultCenter.lat,
      lng: saved?.lng ?? MEXICO_CONFIG.defaultCenter.lng,
      source: 'default',
    };
  });
  const [searchBounds, setSearchBounds] = useState<MapBounds | null>(null);
  const [cameraVersion, setCameraVersion] = useState(1);
  const [recenterVersion, setRecenterVersion] = useState(0);
  const [focusTarget, setFocusTarget] = useState<{
    lat: number;
    lng: number;
    version: number;
  } | null>(null);

  const [stationsData, setStationsData] = useState<StationsResponse | null>(null);
  const [stationsLoading, setStationsLoading] = useState(true);
  const [stationsError, setStationsError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [selectedStation, setSelectedStation] = useState<StationResult | null>(null);

  const [routeTarget, setRouteTarget] = useState<StationResult | null>(null);
  const [routeSummary, setRouteSummary] = useState<RouteSummary | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);

  const [cacheStatus, setCacheStatus] = useState<CacheStatus | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [cacheActionError, setCacheActionError] = useState<string | null>(null);

  const [outsideNotice, setOutsideNotice] = useState<string | null>(null);

  const toggleDark = useCallback(() => {
    setIsDark((prev) => {
      const next = !prev;
      document.documentElement.classList.toggle('dark', next);
      try {
        window.localStorage.setItem(THEME_KEY, next ? 'dark' : 'light');
      } catch {
        // Ignore storage write errors.
      }
      return next;
    });
  }, []);

  // Close drawer with Escape.
  useEffect(() => {
    if (!menuOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [menuOpen]);

  useEffect(() => {
    try {
      const payload: SavedPrefs = { fuel: selectedFuel, radiusKm, sortMode };
      window.localStorage.setItem(PREFS_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage write errors.
    }
  }, [selectedFuel, radiusKm, sortMode]);

  const isAreaModeRef = useRef<boolean>(false);
  const hasRouteRef = useRef<boolean>(false);
  const hasCenteredOnGpsRef = useRef<boolean>(false);
  const pendingRecenterRef = useRef<boolean>(false);

  useEffect(() => {
    isAreaModeRef.current = searchBounds !== null;
    hasRouteRef.current = routeTarget !== null;
  }, [searchBounds, routeTarget]);

  const handleGpsFix = useCallback((fix: GpsFix) => {
    if (!isInsideMexico(fix.lat, fix.lng)) {
      pendingRecenterRef.current = false;
      setOutsideNotice('Tu ubicación está fuera de México.');
      return;
    }

    saveLastLocation(fix.lat, fix.lng);
    setOutsideNotice(null);

    if (pendingRecenterRef.current) {
      pendingRecenterRef.current = false;
      hasCenteredOnGpsRef.current = true;
      setSearchBounds(null);
      setUserPoint({ lat: fix.lat, lng: fix.lng, source: 'gps' });
      setRecenterVersion((v) => v + 1);
      return;
    }

    if (!hasCenteredOnGpsRef.current && !isAreaModeRef.current && !hasRouteRef.current) {
      hasCenteredOnGpsRef.current = true;
      setUserPoint({ lat: fix.lat, lng: fix.lng, source: 'gps' });
      setCameraVersion((v) => v + 1);
      return;
    }

    // Keep radius search synced as the user moves, without yanking the map while browsing.
    if (!isAreaModeRef.current && !hasRouteRef.current) {
      setUserPoint({ lat: fix.lat, lng: fix.lng, source: 'gps' });
    }
  }, []);

  const gps = useLiveLocation(handleGpsFix);
  const { startTracking } = gps;

  // Request GPS once on mount (startTracking has stable identity) so the app opens near the user.
  useEffect(() => {
    startTracking({ silent: true });
  }, [startTracking]);

  const liveLocation = useMemo(() => {
    if (!gps.lastFix) return null;
    if (!isInsideMexico(gps.lastFix.lat, gps.lastFix.lng)) return null;
    return { lat: gps.lastFix.lat, lng: gps.lastFix.lng };
  }, [gps.lastFix]);

  // Measure distances from real GPS location when browsing a custom area.
  const queryOrigin = searchBounds && liveLocation ? liveLocation : userPoint;
  const latKey = queryOrigin.lat.toFixed(5);
  const lngKey = queryOrigin.lng.toFixed(5);

  const boundsKey = searchBounds
    ? `${searchBounds.north.toFixed(5)},${searchBounds.south.toFixed(5)},${searchBounds.east.toFixed(5)},${searchBounds.west.toFixed(5)}`
    : '';

  useEffect(() => {
    if (view !== 'map') return;

    const controller = new AbortController();
    setStationsLoading(true);
    setStationsError(null);

    const params = new URLSearchParams({
      lat: latKey,
      lng: lngKey,
      fuel: selectedFuel,
      sort: sortMode,
      limit: boundsKey ? '150' : '90',
    });

    if (searchBounds) {
      params.set('north', searchBounds.north.toFixed(5));
      params.set('south', searchBounds.south.toFixed(5));
      params.set('east', searchBounds.east.toFixed(5));
      params.set('west', searchBounds.west.toFixed(5));
    } else {
      params.set('radius', String(radiusKm));
    }

    fetch(`/api/stations?${params.toString()}`, { signal: controller.signal })
      .then(async (res) => {
        const body = (await res.json()) as StationsResponse & { error?: string };
        if (!res.ok) {
          throw new Error(body.error || 'No se pudieron obtener las estaciones.');
        }
        setStationsData(body);
        setCacheStatus(body.cache);
        setSelectedStation((prev) =>
          prev ? body.stations.find((s) => s.id === prev.id) ?? null : null,
        );
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setStationsData(null);
        setSelectedStation(null);
        setStationsError(err instanceof Error ? err.message : 'Error de red.');
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setStationsLoading(false);
        }
      });

    return () => controller.abort();
  }, [view, latKey, lngKey, radiusKm, boundsKey, searchBounds, selectedFuel, sortMode, reloadNonce]);

  const fetchCacheStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/sync/status');
      if (!res.ok) return;
      const data = (await res.json()) as CacheStatus;
      setCacheStatus(data);
    } catch {
      // Keep previous status.
    }
  }, []);

  useEffect(() => {
    if (view === 'data') {
      void fetchCacheStatus();
    }
  }, [view, fetchCacheStatus]);

  const handleRefreshCache = useCallback(async () => {
    setRefreshing(true);
    setCacheActionError(null);
    try {
      const res = await fetch('/api/sync/refresh', { method: 'POST' });
      const body = (await res.json()) as { error?: string; cache?: CacheStatus };
      if (body.cache) setCacheStatus(body.cache);
      if (!res.ok) {
        setCacheActionError(body.error || 'No se pudo actualizar.');
      } else {
        setReloadNonce((n) => n + 1);
      }
    } catch {
      setCacheActionError('Error de conexión.');
    } finally {
      setRefreshing(false);
    }
  }, []);

  const handleClearCache = useCallback(async () => {
    setClearing(true);
    setCacheActionError(null);
    try {
      const res = await fetch('/api/sync/cache', { method: 'DELETE' });
      const body = (await res.json()) as { error?: string; cache?: CacheStatus };
      if (body.cache) setCacheStatus(body.cache);
      if (!res.ok) {
        setCacheActionError(body.error || 'No se pudo borrar la caché.');
      } else {
        setStationsData(null);
        setSelectedStation(null);
        setRouteTarget(null);
        setReloadNonce((n) => n + 1);
      }
    } catch {
      setCacheActionError('Error de conexión.');
    } finally {
      setClearing(false);
    }
  }, []);

  const handleSearchArea = useCallback(
    (area: { lat: number; lng: number; bounds: MapBounds }) => {
      pendingRecenterRef.current = false;
      gps.stopTracking();
      setOutsideNotice(null);
      setSelectedStation(null);
      setRouteTarget(null);
      setSearchBounds(area.bounds);
      setUserPoint({ lat: area.lat, lng: area.lng, source: 'area' });
    },
    [gps],
  );

  const handleChangeRadius = useCallback((r: number) => {
    setSearchBounds(null);
    setRadiusKm(r);
    setCameraVersion((v) => v + 1);
  }, []);

  const handleSelectModalStation = useCallback((station: StationResult) => {
    setSelectedStation(station);
    setRouteTarget(null);
    setFocusTarget((prev) => ({
      lat: station.lat,
      lng: station.lng,
      version: (prev?.version ?? 0) + 1,
    }));
  }, []);

  const handleToggleRoute = useCallback(
    (station: StationResult) => {
      const next = routeTarget?.id === station.id ? null : station;
      hasRouteRef.current = next !== null;
      setRouteTarget(next);
      if (next && !liveLocation && gps.status !== 'locating') {
        gps.startTracking({ silent: true });
      }
    },
    [gps, liveLocation, routeTarget],
  );

  const handleRouteState = useCallback((state: { loading: boolean; error: string | null }) => {
    setRouteLoading(state.loading);
    setRouteError(state.error);
  }, []);

  const handleLocate = useCallback(() => {
    const fix = gps.lastFix;
    const recenterOnFix = (target: GpsFix) => {
      if (isInsideMexico(target.lat, target.lng)) {
        pendingRecenterRef.current = false;
        hasCenteredOnGpsRef.current = true;
        setOutsideNotice(null);
        setSearchBounds(null);
        setUserPoint({ lat: target.lat, lng: target.lng, source: 'gps' });
        setRecenterVersion((v) => v + 1);
      } else {
        setOutsideNotice('Tu ubicación está fuera de México.');
      }
    };

    if (fix && gps.status === 'tracking') {
      recenterOnFix(fix);
      return;
    }

    const hasFreshFix = fix !== null && Date.now() - fix.timestamp < 120_000;
    if (hasFreshFix) {
      recenterOnFix(fix);
    } else {
      pendingRecenterRef.current = true;
    }

    gps.startTracking({ silent: false });
  }, [gps]);

  const fuelLabel = FUEL_OPTIONS.find((f) => f.key === selectedFuel)?.label ?? 'Regular';
  const topStations = useMemo(
    () => stationsData?.stations.slice(0, 3) ?? [],
    [stationsData],
  );
  const topStation = topStations[0] ?? null;
  const notice =
    (!pwa.isOnline ? 'Sin conexión. Conéctate para ver el mapa y actualizar precios.' : null) ||
    outsideNotice ||
    gps.error ||
    stationsError ||
    stationsData?.warning ||
    null;
  return (
    <div className="flex h-dvh flex-col bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Slim top bar: brand only on the left, compact 3-line menu on the right */}
      <header className="z-30 flex h-13 shrink-0 items-center justify-between border-b border-slate-200 bg-white pl-3.5 pr-2 dark:border-slate-800 dark:bg-slate-900 sm:px-4">
        <a
          href="#mapa"
          onClick={(e) => {
            e.preventDefault();
            setView('map');
          }}
          className="inline-flex items-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700"
        >
          <BrandMark />
        </a>

        <button
          type="button"
          onClick={() => setMenuOpen(true)}
          aria-label="Abrir menú"
          aria-expanded={menuOpen}
          className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
        >
          <Menu className="h-4.5 w-4.5" />
        </button>
      </header>

      {/* Main full-bleed viewport (no bottom bar) */}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {/* Map stays mounted to preserve pan/zoom state when visiting Datos */}
        <div className={`relative h-full w-full ${view === 'map' ? 'block' : 'hidden'}`}>
          <FuelMap
            isDark={isDark}
            userPoint={userPoint}
            liveLocation={liveLocation}
            radiusKm={radiusKm}
            isAreaMode={searchBounds !== null}
            fuelLabel={fuelLabel}
            stations={stationsData?.stations ?? []}
            totalInArea={stationsData?.totalInRadius ?? 0}
            topStationId={topStation?.id ?? null}
            selectedStationId={selectedStation?.id ?? null}
            gpsStatus={gps.status}
            cameraVersion={cameraVersion}
            recenterVersion={recenterVersion}
            focusTarget={focusTarget}
            routeTarget={routeTarget}
            routeSummary={routeSummary}
            routeLoading={routeLoading}
            routeError={routeError}
            onSelectStation={(st) => {
              setSelectedStation(st);
              if (routeTarget && routeTarget.id !== st.id) setRouteTarget(null);
            }}
            onSearchArea={handleSearchArea}
            onOpenFilters={() => setFiltersOpen(true)}
            onToggleGps={handleLocate}
            onClearRoute={() => setRouteTarget(null)}
            onRouteSummary={setRouteSummary}
            onRouteState={handleRouteState}
          />

          {/* Subtle floating notice (GPS/network warning) */}
          {notice && !routeTarget && (
            <div className="absolute left-3.5 right-3.5 top-3.5 z-20 flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/95 px-3.5 py-2 text-xs text-amber-950 shadow-sm backdrop-blur-sm dark:border-amber-800/80 dark:bg-amber-950/90 dark:text-amber-100 sm:right-auto sm:max-w-sm">
              <span>{notice}</span>
              <button
                type="button"
                onClick={() => {
                  setOutsideNotice(null);
                  setStationsError(null);
                  gps.clearError();
                }}
                aria-label="Cerrar aviso"
                className="shrink-0 font-semibold underline"
              >
                Cerrar
              </button>
            </div>
          )}

          {/* Floating selected station card */}
          {selectedStation && (
            <div className="absolute inset-x-3 bottom-7 z-20 sm:inset-x-auto sm:left-1/2 sm:w-[376px] sm:-translate-x-1/2">
              <StationDetailCard
                station={selectedStation}
                selectedFuel={selectedFuel}
                sortMode={sortMode}
                isTopMatch={topStation?.id === selectedStation.id}
                stats={stationsData?.stats ?? null}
                isRouteActive={routeTarget?.id === selectedStation.id}
                routeLoading={routeLoading && routeTarget?.id === selectedStation.id}
                routeSummary={routeSummary}
                onClose={() => {
                  setSelectedStation(null);
                  setRouteTarget(null);
                }}
                onToggleRoute={handleToggleRoute}
              />
            </div>
          )}
        </div>

        {/* Minimalist Data screen */}
        {view === 'data' && (
          <div className="h-full overflow-y-auto bg-slate-50 dark:bg-slate-950">
            <SyncView
              cache={cacheStatus}
              refreshing={refreshing}
              clearing={clearing}
              actionError={cacheActionError}
              onRefresh={() => {
                void handleRefreshCache();
              }}
              onClearCache={() => {
                void handleClearCache();
              }}
              onBack={() => setView('map')}
            />
          </div>
        )}
      </div>

      {/* Right Android-style slide-over drawer */}
      {menuOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Menú"
          className="fixed inset-0 z-50 flex justify-end"
        >
          <button
            type="button"
            aria-label="Cerrar menú"
            onClick={() => setMenuOpen(false)}
            className="absolute inset-0 bg-slate-950/35 backdrop-blur-[1px] dark:bg-slate-950/65"
          />
          <aside className="relative z-10 flex h-full w-64 max-w-[78vw] flex-col border-l border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex h-13 items-center justify-between border-b border-slate-100 px-4 dark:border-slate-800">
              <BrandMark />
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                aria-label="Cerrar menú"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <nav className="flex-1 space-y-1 p-2.5" aria-label="Menú principal">
              <button
                type="button"
                onClick={() => {
                  setView('map');
                  setMenuOpen(false);
                }}
                className={`flex h-11 w-full items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors ${
                  view === 'map'
                    ? 'bg-emerald-50 font-semibold text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-400'
                    : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <MapIcon className="h-4 w-4" aria-hidden="true" />
                Mapa
              </button>

              <button
                type="button"
                onClick={() => {
                  setView('data');
                  setMenuOpen(false);
                }}
                className={`flex h-11 w-full items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors ${
                  view === 'data'
                    ? 'bg-emerald-50 font-semibold text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-400'
                    : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <Database className="h-4 w-4" aria-hidden="true" />
                Datos
              </button>

              <div className="my-2 border-t border-slate-100 dark:border-slate-800" />

              <button
                type="button"
                role="switch"
                aria-checked={isDark}
                onClick={toggleDark}
                className="flex h-11 w-full items-center justify-between gap-3 rounded-lg px-3 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <span className="flex items-center gap-3">
                  {isDark ? (
                    <Sun className="h-4 w-4 text-amber-400" aria-hidden="true" />
                  ) : (
                    <Moon className="h-4 w-4 text-slate-500" aria-hidden="true" />
                  )}
                  Modo oscuro
                </span>
                <span
                  aria-hidden="true"
                  className={`inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                    isDark ? 'bg-emerald-600' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`h-4 w-4 rounded-full bg-white shadow-xs transition-transform ${
                      isDark ? 'translate-x-4.5' : 'translate-x-0.5'
                    }`}
                  />
                </span>
              </button>
              {(pwa.isInstallable || pwa.isIOS) && (
                <>
                  <div className="my-2 border-t border-slate-100 dark:border-slate-800" />
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      if (pwa.isInstallable) {
                        void pwa.install();
                      } else {
                        setIosInstallOpen(true);
                      }
                    }}
                    className="flex h-11 w-full items-center gap-3 rounded-lg px-3 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    <Download
                      className="h-4 w-4 text-emerald-700 dark:text-emerald-400"
                      aria-hidden="true"
                    />
                    Instalar app
                  </button>
                </>
              )}
            </nav>

            <div className="border-t border-slate-100 px-4 py-3 text-[11px] text-slate-400 dark:border-slate-800 dark:text-slate-500">
              Precios oficiales CRE · México
            </div>
          </aside>
        </div>
      )}

      {/* iOS Safari install instructions dialog */}
      {iosInstallOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Instalar en iPhone o iPad"
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <button
            type="button"
            aria-label="Cerrar instrucciones"
            onClick={() => setIosInstallOpen(false)}
            className="absolute inset-0 bg-slate-950/40 backdrop-blur-[1px] dark:bg-slate-950/65"
          />
          <div className="relative z-10 w-full max-w-xs rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <h2 className="text-sm font-bold text-slate-950 dark:text-slate-50">
              Instalar 0ctank en iPhone
            </h2>
            <ol className="mt-2 space-y-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              <li>
                1. Toca el botón <strong>Compartir</strong> en la barra de Safari.
              </li>
              <li>
                2. Elige <strong>Agregar a inicio</strong> y confirma.
              </li>
            </ol>
            <button
              type="button"
              onClick={() => setIosInstallOpen(false)}
              className="mt-3.5 h-9 w-full rounded-lg bg-slate-900 text-xs font-semibold text-white transition-colors hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-950 dark:hover:bg-white"
            >
              Entendido
            </button>
          </div>
        </div>
      )}

      {/* Instant-apply Filter Modal (no search button) */}
      <FilterModal
        open={filtersOpen}
        selectedFuel={selectedFuel}
        sortMode={sortMode}
        radiusKm={radiusKm}
        isAreaMode={searchBounds !== null}
        loading={stationsLoading}
        totalInRadius={stationsData?.totalInRadius ?? 0}
        stats={stationsData?.stats ?? null}
        topStations={topStations}
        onChangeFuel={setSelectedFuel}
        onChangeSort={setSortMode}
        onChangeRadius={handleChangeRadius}
        onSelectStation={handleSelectModalStation}
        onClose={() => setFiltersOpen(false)}
      />
    </div>
  );
}
