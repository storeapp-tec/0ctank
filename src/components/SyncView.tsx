import { ArrowLeft, Loader2, RefreshCw, Trash2 } from 'lucide-react';
import { formatBytes, formatDateTime, formatRelativeTime } from '../data/countries.ts';
import type { CacheStatus } from '../types/fuel.ts';

interface SyncViewProps {
  cache: CacheStatus | null;
  refreshing: boolean;
  clearing: boolean;
  actionError: string | null;
  onRefresh: () => void;
  onClearCache: () => void;
  onBack?: () => void;
}

function getStateDisplay(state: CacheStatus['state'] | undefined): {
  label: string;
  className: string;
} {
  switch (state) {
    case 'ready':
      return {
        label: 'Actualizado',
        className: 'font-semibold text-emerald-700 dark:text-emerald-400',
      };
    case 'syncing':
      return {
        label: 'Actualizando...',
        className: 'font-semibold text-blue-700 dark:text-blue-400',
      };
    case 'error':
      return {
        label: 'Error',
        className: 'font-semibold text-amber-700 dark:text-amber-400',
      };
    default:
      return { label: 'Sin caché', className: 'text-slate-500 dark:text-slate-400' };
  }
}

export function SyncView({
  cache,
  refreshing,
  clearing,
  actionError,
  onRefresh,
  onClearCache,
  onBack,
}: SyncViewProps) {
  const statusInfo = getStateDisplay(cache?.state);
  const isBusy = refreshing || cache?.state === 'syncing';
  const inCooldown =
    cache?.cooldownUntil != null && new Date(cache.cooldownUntil).getTime() > Date.now();
  const hasCache = (cache?.cacheBytes ?? 0) > 0 || (cache?.stationCount ?? 0) > 0;

  const usedBytes = cache?.cacheBytes ?? 0;
  const maxBytes = cache?.maxCacheBytes ?? 10 * 1024 * 1024;
  const usagePct = maxBytes > 0 ? Math.min(100, (usedBytes / maxBytes) * 100) : 0;

  return (
    <main className="mx-auto w-full max-w-lg px-4 py-4 sm:py-8">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-xl">
            Datos · México
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Fuente oficial CRE · Actualización diaria automática.
          </p>
        </div>

        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Mapa
          </button>
        )}
      </div>

      <div className="mt-3.5 rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <dl className="divide-y divide-slate-100 text-xs dark:divide-slate-800 sm:text-sm">
          <div className="flex items-center justify-between gap-4 px-3.5 py-2.5 sm:px-4">
            <dt className="text-slate-500 dark:text-slate-400">Estado</dt>
            <dd className={statusInfo.className}>{statusInfo.label}</dd>
          </div>

          <div className="flex items-center justify-between gap-4 px-3.5 py-2.5 sm:px-4">
            <dt className="text-slate-500 dark:text-slate-400">Estaciones</dt>
            <dd className="font-mono-num font-semibold text-slate-900 dark:text-slate-100">
              {(cache?.stationCount ?? 0).toLocaleString('es-MX')}
            </dd>
          </div>

          <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 sm:px-4">
            <dt className="shrink-0 text-slate-500 dark:text-slate-400">Última actualización</dt>
            <dd className="truncate text-right text-slate-900 dark:text-slate-100">
              <span className="font-medium">
                {formatRelativeTime(cache?.lastSyncedAt ?? null)}
              </span>
              {cache?.lastSyncedAt && (
                <span className="font-mono-num ml-1.5 text-[11px] text-slate-400 dark:text-slate-500">
                  · {formatDateTime(cache.lastSyncedAt)}
                </span>
              )}
            </dd>
          </div>

          <div className="px-3.5 py-2.5 sm:px-4">
            <div className="flex items-center justify-between gap-4">
              <dt className="text-slate-500 dark:text-slate-400">Caché</dt>
              <dd className="font-mono-num font-medium text-slate-900 dark:text-slate-100">
                {formatBytes(usedBytes)} / {formatBytes(maxBytes)}
              </dd>
            </div>
            <svg
              className="mt-2 h-1 w-full rounded-full bg-slate-100 dark:bg-slate-800"
              viewBox="0 0 100 4"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <rect
                x="0"
                y="0"
                height="4"
                rx="2"
                width={usagePct > 0 ? Math.max(2, usagePct) : 0}
                className={
                  usagePct >= 80
                    ? 'fill-amber-600 dark:fill-amber-500'
                    : 'fill-emerald-700 dark:fill-emerald-500'
                }
              />
            </svg>
            <p className="mt-1.5 text-[11px] text-slate-400 dark:text-slate-500">
              Se limpia automáticamente si supera {formatBytes(maxBytes)}.
            </p>
          </div>
        </dl>
      </div>

      {(actionError || cache?.errorMessage) && (
        <p className="mt-2.5 text-xs text-amber-800 dark:text-amber-400">
          {actionError || cache?.errorMessage}
        </p>
      )}

      {cache?.autoClearedNote && (
        <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">{cache.autoClearedNote}</p>
      )}

      <div className="mt-3.5 grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={onRefresh}
          disabled={isBusy || clearing || inCooldown}
          className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap dark:bg-slate-100 dark:text-slate-950 dark:hover:bg-white sm:text-sm"
        >
          {isBusy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" />
          )}
          {isBusy ? 'Actualizando' : inCooldown ? 'Espera 1 min' : 'Actualizar'}
        </button>

        <button
          type="button"
          onClick={onClearCache}
          disabled={isBusy || clearing || !hasCache}
          className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-45 whitespace-nowrap dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 sm:text-sm"
        >
          {clearing ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Trash2 className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
          )}
          Borrar caché
        </button>
      </div>

      <p className="mt-4 text-[11px] leading-snug text-slate-400 dark:text-slate-500">
        Tu ubicación GPS no se guarda en el servidor. Mapas de{' '}
        <a
          href="https://www.openstreetmap.org/copyright"
          target="_blank"
          rel="noopener noreferrer"
          className="underline hover:text-slate-600 dark:hover:text-slate-300"
        >
          OpenStreetMap
        </a>{' '}
        y{' '}
        <a
          href="https://openfreemap.org"
          target="_blank"
          rel="noopener noreferrer"
          className="underline hover:text-slate-600 dark:hover:text-slate-300"
        >
          OpenFreeMap
        </a>{' '}
        (
        <a
          href="https://www.openmaptiles.org/"
          target="_blank"
          rel="noopener noreferrer"
          className="underline hover:text-slate-600 dark:hover:text-slate-300"
        >
          OpenMapTiles
        </a>
        ); rutas estimadas con OSRM (sin tráfico en vivo).
      </p>
    </main>
  );
}
