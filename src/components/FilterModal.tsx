import { useEffect } from 'react';
import { ChevronRight, Loader2, X } from 'lucide-react';
import {
  formatDistance,
  formatPrice,
  FUEL_OPTIONS,
  RADIUS_OPTIONS,
} from '../data/countries.ts';
import type { FuelKey, PriceStats, SortMode, StationResult } from '../types/fuel.ts';

interface FilterModalProps {
  open: boolean;
  selectedFuel: FuelKey;
  sortMode: SortMode;
  radiusKm: number;
  isAreaMode: boolean;
  loading: boolean;
  totalInRadius: number;
  stats: PriceStats | null;
  topStations: StationResult[];
  onChangeFuel: (fuel: FuelKey) => void;
  onChangeSort: (sort: SortMode) => void;
  onChangeRadius: (radius: number) => void;
  onSelectStation: (station: StationResult) => void;
  onClose: () => void;
}

export function FilterModal({
  open,
  selectedFuel,
  sortMode,
  radiusKm,
  isAreaMode,
  loading,
  totalInRadius,
  stats,
  topStations,
  onChangeFuel,
  onChangeSort,
  onChangeRadius,
  onSelectStation,
  onClose,
}: FilterModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const listHeading = sortMode === 'distance' ? 'Más cercanas' : 'Más baratas';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Filtros"
      className="fixed inset-0 z-40 flex items-end justify-center sm:items-center sm:p-4"
    >
      {/* Backdrop */}
      <button
        type="button"
        aria-label="Cerrar filtros"
        onClick={onClose}
        className="absolute inset-0 bg-slate-950/40 backdrop-blur-[1px] transition-opacity dark:bg-slate-950/65"
      />

      {/* Compact Sheet / Dialog */}
      <div className="relative z-10 w-full max-w-sm rounded-t-2xl border border-slate-200 bg-white px-4 pb-4 pt-2.5 shadow-2xl dark:border-slate-800 dark:bg-slate-900 sm:rounded-2xl sm:pt-3.5">
        <div
          className="mx-auto mb-2 h-1 w-9 rounded-full bg-slate-200 dark:bg-slate-700 sm:hidden"
          aria-hidden="true"
        />

        <div className="space-y-3">
          {/* Fuel (close button aligned with first label to save space) */}
          <div>
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Combustible
              </p>
              <button
                type="button"
                onClick={onClose}
                aria-label="Cerrar"
                className="-mr-1 -mt-0.5 flex h-7 w-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div
              role="group"
              aria-label="Combustible"
              className="mt-1 grid grid-cols-3 gap-0.5 rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800"
            >
              {FUEL_OPTIONS.map((fuel) => {
                const active = fuel.key === selectedFuel;
                return (
                  <button
                    key={fuel.key}
                    type="button"
                    onClick={() => onChangeFuel(fuel.key)}
                    className={`h-9 rounded-md px-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-white text-slate-950 shadow-xs dark:bg-slate-950 dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                    }`}
                  >
                    {fuel.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Priority */}
          <div>
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Priorizar</p>
            <div
              role="group"
              aria-label="Priorizar por"
              className="mt-1 grid grid-cols-2 gap-0.5 rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800"
            >
              {(
                [
                  { id: 'price', label: 'Más barata' },
                  { id: 'distance', label: 'Más cercana' },
                ] as const
              ).map((opt) => {
                const active = sortMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChangeSort(opt.id)}
                    className={`h-9 rounded-md px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-white text-slate-950 shadow-xs dark:bg-slate-950 dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Radius */}
          <div>
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Distancia máxima
              {isAreaMode && (
                <span className="ml-1 font-normal text-emerald-700 dark:text-emerald-400">
                  · Zona del mapa
                </span>
              )}
            </p>
            <div
              role="group"
              aria-label="Distancia máxima"
              className="mt-1 grid grid-cols-4 gap-1.5"
            >
              {RADIUS_OPTIONS.map((r) => {
                const active = !isAreaMode && radiusKm === r;
                return (
                  <button
                    key={r}
                    type="button"
                    onClick={() => onChangeRadius(r)}
                    className={`font-mono-num h-9 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap ${
                      active
                        ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-950'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    {r} km
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Live Top 3 preview */}
        <div className="mt-3.5 border-t border-slate-100 pt-2.5 dark:border-slate-800">
          {loading && topStations.length === 0 ? (
            <div className="flex items-center gap-2 py-2 text-xs text-slate-500 dark:text-slate-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Actualizando estaciones...
            </div>
          ) : topStations.length > 0 ? (
            <>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {topStations.length > 1 ? `Top ${topStations.length} · ` : ''}
                  {listHeading}
                </p>
                {loading && (
                  <Loader2
                    className="h-3 w-3 animate-spin text-slate-400 dark:text-slate-500"
                    aria-hidden="true"
                  />
                )}
              </div>
              <div
                className={`divide-y divide-slate-100 overflow-hidden rounded-lg border border-slate-100 bg-slate-50/75 transition-opacity dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-950/60 ${
                  loading ? 'opacity-65' : 'opacity-100'
                }`}
              >
                {topStations.map((station, idx) => {
                  const isFirst = idx === 0;
                  return (
                    <button
                      key={station.id}
                      type="button"
                      onClick={() => {
                        onSelectStation(station);
                        onClose();
                      }}
                      className="flex w-full items-center gap-2 px-2.5 py-2 text-left transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-700 dark:hover:bg-slate-800/80"
                    >
                      <span
                        className={`font-mono-num w-5 shrink-0 text-[11px] ${
                          isFirst
                            ? 'font-bold text-emerald-700 dark:text-emerald-400'
                            : 'font-medium text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        #{idx + 1}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {station.name}
                      </span>
                      <span className="font-mono-num shrink-0 text-[11px] text-slate-500 dark:text-slate-400">
                        {formatDistance(station.distanceKm)}
                      </span>
                      <span
                        className={`font-mono-num w-14 shrink-0 text-right text-xs ${
                          isFirst
                            ? 'font-bold text-emerald-700 dark:text-emerald-400'
                            : 'font-semibold text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {formatPrice(station.selectedPrice)}
                      </span>
                      <ChevronRight
                        className="h-3.5 w-3.5 shrink-0 text-slate-300 dark:text-slate-600"
                        aria-hidden="true"
                      />
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <p className="py-1 text-xs text-slate-500 dark:text-slate-400">
              {isAreaMode
                ? 'Sin estaciones en esta zona. Aleja o mueve el mapa.'
                : `Sin estaciones en ${radiusKm} km. Prueba un radio mayor o mueve el mapa.`}
            </p>
          )}

          {stats && totalInRadius > 0 && (
            <p className="font-mono-num mt-2 text-center text-[11px] text-slate-400 dark:text-slate-500">
              {totalInRadius} estaciones · Mín. {formatPrice(stats.min)} · Prom.{' '}
              {formatPrice(stats.avg)}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
