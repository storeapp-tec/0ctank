import type { FuelKey, FuelOption } from '../types/fuel.ts';

export const MEXICO_CONFIG = {
  regionCode: 'MX',
  defaultFuel: 'regular' as FuelKey,
  defaultCenter: {
    lat: 19.4326,
    lng: -99.1332,
  },
  bounds: {
    minLat: 14.3,
    maxLat: 32.8,
    minLng: -118.5,
    maxLng: -86.5,
  },
} as const;

export const FUEL_OPTIONS: FuelOption[] = [
  { key: 'regular', label: 'Regular' },
  { key: 'premium', label: 'Premium' },
  { key: 'diesel', label: 'Diésel' },
];

export const RADIUS_OPTIONS = [2, 5, 10, 20] as const;

export const DEFAULT_TANK_LITERS = 45;

export function isInsideMexico(lat: number, lng: number): boolean {
  const b = MEXICO_CONFIG.bounds;
  return lat >= b.minLat && lat <= b.maxLat && lng >= b.minLng && lng <= b.maxLng;
}

export function isQuotaError(err: unknown): boolean {
  if (!err) return false;
  const text = err instanceof Error ? `${err.name} ${err.message}` : String(err);
  return (
    text.includes('RESOURCE_EXHAUSTED') ||
    text.includes('OVER_QUERY_LIMIT') ||
    text.includes('QuotaExceeded') ||
    text.includes('429')
  );
}

export function formatPrice(value: number): string {
  return `$${value.toFixed(2)}`;
}

export function formatMoney(value: number): string {
  return `$${Math.round(value).toLocaleString('es-MX')}`;
}

export function formatDistance(km: number): string {
  if (km < 1) {
    return `${Math.round(km * 1000)} m`;
  }
  return `${km.toFixed(km < 10 ? 1 : 0)} km`;
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatRelativeTime(iso: string | null): string {
  if (!iso) return 'Sin datos';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Sin datos';
  const diffMin = Math.floor((Date.now() - date.getTime()) / 60000);
  if (diffMin < 1) return 'Hace un momento';
  if (diffMin < 60) return `Hace ${diffMin} min`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `Hace ${diffHours} h`;
  return date.toLocaleDateString('es-MX', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('es-MX', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}
