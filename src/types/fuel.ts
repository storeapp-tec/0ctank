export type FuelKey = 'regular' | 'premium' | 'diesel';

export type SortMode = 'price' | 'distance';

export type AppView = 'map' | 'data';

export interface FuelOption {
  key: FuelKey;
  label: string;
}

export interface NormalizedStation {
  id: string;
  name: string;
  lat: number;
  lng: number;
  prices: Partial<Record<FuelKey, number>>;
}

export interface StationResult extends NormalizedStation {
  selectedPrice: number;
  distanceKm: number;
  priceRank: number;
  priceTier: 'low' | 'mid' | 'high';
}

export interface CacheStatus {
  state: 'ready' | 'syncing' | 'empty' | 'error';
  stationCount: number;
  lastSyncedAt: string | null;
  nextSyncAt: string;
  cacheBytes: number;
  maxCacheBytes: number;
  errorMessage: string | null;
  cooldownUntil: string | null;
  autoClearedNote: string | null;
}

export interface PriceStats {
  min: number;
  max: number;
  avg: number;
}

export interface MapBounds {
  north: number;
  south: number;
  east: number;
  west: number;
}

export interface StationsResponse {
  fuel: FuelKey;
  origin: { lat: number; lng: number };
  radiusKm: number | null;
  sort: SortMode;
  totalInRadius: number;
  stats: PriceStats | null;
  cache: CacheStatus;
  stations: StationResult[];
  warning?: string;
}

export interface UserPoint {
  lat: number;
  lng: number;
  source: 'default' | 'area' | 'gps';
}

export interface RouteSummary {
  stationId: string;
  distanceMeters: number;
  durationMillis: number;
}
