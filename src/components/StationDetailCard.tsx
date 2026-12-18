import { ExternalLink, Loader2, Navigation, X } from 'lucide-react';
import {
  DEFAULT_TANK_LITERS,
  formatDistance,
  formatMoney,
  formatPrice,
  FUEL_OPTIONS,
} from '../data/countries.ts';
import type { FuelKey, PriceStats, RouteSummary, SortMode, StationResult } from '../types/fuel.ts';

interface StationDetailCardProps {
  station: StationResult;
  selectedFuel: FuelKey;
  sortMode: SortMode;
  isTopMatch: boolean;
  stats: PriceStats | null;
  isRouteActive: boolean;
  routeLoading: boolean;
  routeSummary: RouteSummary | null;
  onClose: () => void;
  onToggleRoute: (station: StationResult) => void;
}

export function StationDetailCard({
  station,
  selectedFuel,
  sortMode,
  isTopMatch,
  stats,
  isRouteActive,
  routeLoading,
  routeSummary,
  onClose,
  onToggleRoute,
}: StationDetailCardProps) {
  const safeLat = Number.isFinite(station.lat) ? station.lat.toFixed(6) : '0';
  const safeLng = Number.isFinite(station.lng) ? station.lng.toFixed(6) : '0';
  const mapsUrl = `https://www.google.com/maps/dir/?api=1&destination=${safeLat},${safeLng}&travelmode=driving`;

  const tankCost = DEFAULT_TANK_LITERS * station.selectedPrice;
  const savingsVsAvg = stats ? (stats.avg - station.selectedPrice) * DEFAULT_TANK_LITERS : 0;
  const shownDistance =
    routeSummary && routeSummary.stationId === station.id
      ? formatDistance(routeSummary.distanceMeters / 1000)
      : formatDistance(station.distanceKm);

  const label = isTopMatch
    ? sortMode === 'distance'
      ? 'Más cercana'
      : 'Más barata'
    : station.priceRank === 1
      ? 'Más barata'
      : `#${station.priceRank} en precio`;

  const highlightLabel = isTopMatch || station.priceRank === 1;

  return (
    <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3.5 shadow-xl dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
            <span
              className={
                highlightLabel ? 'font-semibold text-emerald-700 dark:text-emerald-400' : ''
              }
            >
              {label}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-num">{shownDistance}</span>
          </p>
          <h3 className="mt-0.5 truncate text-base font-bold text-slate-950 dark:text-slate-50">
            {station.name}
          </h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar detalle"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-200"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="mt-3 grid grid-cols-3 divide-x divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-slate-50 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-950/60">
        {FUEL_OPTIONS.map((fuel) => {
          const val = station.prices[fuel.key];
          const active = fuel.key === selectedFuel;
          return (
            <div
              key={fuel.key}
              className={`px-2.5 py-2 ${active ? 'bg-white dark:bg-slate-900' : ''}`}
            >
              <p
                className={`text-[11px] ${
                  active
                    ? 'font-semibold text-slate-900 dark:text-slate-100'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {fuel.label}
              </p>
              <p
                className={`font-mono-num mt-0.5 text-sm font-semibold ${
                  val == null
                    ? 'text-slate-400 dark:text-slate-600'
                    : active && station.priceTier === 'low'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-slate-900 dark:text-slate-100'
                }`}
              >
                {val != null ? formatPrice(val) : '—'}
              </p>
            </div>
          );
        })}
      </div>

      <div className="mt-2.5 flex items-baseline justify-between gap-3 text-xs text-slate-600 dark:text-slate-400">
        <span>
          {DEFAULT_TANK_LITERS} L:{' '}
          <strong className="font-mono-num font-semibold text-slate-900 dark:text-slate-100">
            {formatMoney(tankCost)}
          </strong>
        </span>
        {savingsVsAvg >= 1 && (
          <span className="font-mono-num font-medium text-emerald-700 dark:text-emerald-400">
            Ahorras {formatMoney(savingsVsAvg)}
          </span>
        )}
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => onToggleRoute(station)}
          disabled={routeLoading}
          className={`flex h-10 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 disabled:opacity-60 ${
            isRouteActive
              ? 'border border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100 dark:border-blue-500/40 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:bg-blue-950'
              : 'bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-950 dark:hover:bg-white'
          }`}
        >
          {routeLoading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Navigation className="h-3.5 w-3.5" />
          )}
          {isRouteActive ? 'Ocultar ruta' : 'Trazar ruta'}
        </button>

        <a
          href={mapsUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="flex h-10 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-100 dark:hover:bg-slate-800"
        >
          Abrir en Maps
          <ExternalLink className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
        </a>
      </div>
    </div>
  );
}
