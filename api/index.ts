import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { XMLParser } from 'fast-xml-parser';

type FuelKey = 'regular' | 'premium' | 'diesel';
type SortMode = 'price' | 'distance';

interface NormalizedStation {
  id: string;
  name: string;
  lat: number;
  lng: number;
  prices: Partial<Record<FuelKey, number>>;
}

interface StationResult extends NormalizedStation {
  selectedPrice: number;
  distanceKm: number;
  priceRank: number;
  priceTier: 'low' | 'mid' | 'high';
}

interface CacheStatus {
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

interface PriceStats {
  min: number;
  max: number;
  avg: number;
}

interface StationsResponse {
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

const TTL_MS = 24 * 60 * 60 * 1000;
const MANUAL_COOLDOWN_MS = 60 * 1000;
const MAX_CACHE_BYTES = 10 * 1024 * 1024; // 10 MB auto-cleanup ceiling
const IS_SERVERLESS = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
const CACHE_DIR = IS_SERVERLESS
  ? path.join(os.tmpdir(), '0ctank_fuel_cache')
  : path.resolve(process.cwd(), '.fuel_cache');
const CACHE_FILE_NAME = 'mx.json';

const MEXICO_BOUNDS = {
  minLat: 14.3,
  maxLat: 32.8,
  minLng: -118.5,
  maxLng: -86.5,
} as const;

const ALLOWED_FUELS: ReadonlySet<FuelKey> = new Set(['regular', 'premium', 'diesel']);
const ALLOWED_SORTS: ReadonlySet<SortMode> = new Set(['price', 'distance']);

// Hardcoded official Mexico CRE endpoints (no user-supplied URLs).
const CRE_PLACES_URL = 'https://publicacionexterna.azurewebsites.net/publicaciones/places';
const CRE_PRICES_URL = 'https://publicacionexterna.azurewebsites.net/publicaciones/prices';

interface DiskCachePayload {
  syncedAt: string;
  stations: NormalizedStation[];
}

function getNextDailyUtcIso(now = new Date()): string {
  const next = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 6, 5, 0, 0),
  );
  if (next.getTime() <= now.getTime()) {
    next.setUTCDate(next.getUTCDate() + 1);
  }
  return next.toISOString();
}

function ensureCacheDir(): boolean {
  try {
    if (!fs.existsSync(CACHE_DIR)) {
      fs.mkdirSync(CACHE_DIR, { recursive: true });
    }
    return true;
  } catch {
    return false;
  }
}

function resolveCacheFile(fileName: string): string {
  const resolved = path.resolve(CACHE_DIR, fileName);
  if (!resolved.startsWith(CACHE_DIR + path.sep)) {
    throw new Error('Invalid cache path');
  }
  return resolved;
}

const state: {
  stations: NormalizedStation[];
  status: Omit<CacheStatus, 'cooldownUntil' | 'nextSyncAt'>;
  lastManualRefreshAt: number;
  inFlight: Promise<void> | null;
  diskLoaded: boolean;
} = {
  stations: [],
  status: {
    state: 'empty',
    stationCount: 0,
    lastSyncedAt: null,
    cacheBytes: 0,
    maxCacheBytes: MAX_CACHE_BYTES,
    errorMessage: null,
    autoClearedNote: null,
  },
  lastManualRefreshAt: 0,
  inFlight: null,
  diskLoaded: false,
};

function sanitizeText(raw: unknown, maxLen = 140): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

const UPPER_KEEP = new Set([
  'SA',
  'S.A.',
  'CV',
  'C.V.',
  'RL',
  'R.L.',
  'BP',
  'G500',
  'OXXO',
  'PEMEX',
  'ARCO',
  'CDMX',
  'KM',
  'II',
  'III',
  'IV',
]);
const LOWER_WORDS = new Set(['de', 'del', 'la', 'las', 'el', 'los', 'y', 'e', 'en', 'a']);

function shortenMxName(raw: string): string {
  const cleaned = sanitizeText(raw, 140);
  if (!cleaned) return 'Estación sin nombre';
  const titled = cleaned
    .split(' ')
    .map((word, idx) => {
      const bare = word.replace(/[.,()]/g, '').toUpperCase();
      if (UPPER_KEEP.has(bare)) return word.toUpperCase();
      const lower = word.toLowerCase();
      if (idx > 0 && LOWER_WORDS.has(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
  const stripped = titled
    .replace(/,?\s*S\.?A\.?\s+DE\s+C\.?V\.?/gi, '')
    .replace(/,?\s*S\.?\s+DE\s+R\.?L\.?\s+DE\s+C\.?V\.?/gi, '')
    .replace(/,?\s*S\.?A\.?P\.?I\.?\s+DE\s+C\.?V\.?/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/[,.\-–]+$/, '')
    .trim();
  return stripped.length >= 3 ? stripped : titled;
}

function parseFloatStrict(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  const n = Number(raw.trim().replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

function isValidMxPrice(value: number | null): value is number {
  return value !== null && value >= 8 && value <= 60;
}

function removeAllCacheFiles(): void {
  try {
    if (!fs.existsSync(CACHE_DIR)) return;
    for (const name of fs.readdirSync(CACHE_DIR)) {
      const filePath = resolveCacheFile(name);
      if (fs.lstatSync(filePath).isFile()) {
        fs.unlinkSync(filePath);
      }
    }
  } catch {
    // Ignore read-only / cleanup errors.
  }
}

function pruneUnexpectedFiles(): void {
  try {
    if (!fs.existsSync(CACHE_DIR)) return;
    for (const name of fs.readdirSync(CACHE_DIR)) {
      if (name === CACHE_FILE_NAME) continue;
      const filePath = resolveCacheFile(name);
      if (fs.lstatSync(filePath).isFile()) {
        fs.unlinkSync(filePath);
      }
    }
  } catch {
    // Ignore cleanup errors.
  }
}

function getCacheBytesOnDisk(): number {
  try {
    const filePath = resolveCacheFile(CACHE_FILE_NAME);
    if (!fs.existsSync(filePath)) return 0;
    return fs.statSync(filePath).size;
  } catch {
    return 0;
  }
}

function loadDiskCache(): void {
  if (state.diskLoaded) return;
  state.diskLoaded = true;
  if (!ensureCacheDir()) return;
  pruneUnexpectedFiles();

  try {
    const filePath = resolveCacheFile(CACHE_FILE_NAME);
    if (!fs.existsSync(filePath)) return;

    const stat = fs.statSync(filePath);
    if (stat.size > MAX_CACHE_BYTES) {
      fs.unlinkSync(filePath);
      state.status.autoClearedNote = 'Se borró la caché anterior porque superaba 10 MB.';
      return;
    }
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as DiskCachePayload;
    if (!Array.isArray(parsed?.stations) || parsed.stations.length === 0) return;

    state.stations = parsed.stations;
    state.status.state = 'ready';
    state.status.stationCount = parsed.stations.length;
    state.status.lastSyncedAt = typeof parsed.syncedAt === 'string' ? parsed.syncedAt : null;
    state.status.cacheBytes = stat.size;
  } catch {
    removeAllCacheFiles();
  }
}

function isCacheFresh(): boolean {
  if (state.stations.length === 0 || !state.status.lastSyncedAt) return false;
  const age = Date.now() - new Date(state.status.lastSyncedAt).getTime();
  return Number.isFinite(age) && age < TTL_MS;
}

async function fetchWithTimeout(url: string, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: { 'User-Agent': '0ctankFuelSync/1.0' },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function syncMexicoCRE(force = false): Promise<void> {
  if (state.inFlight) return state.inFlight;
  if (!force && isCacheFresh()) return;

  const task = (async () => {
    state.status.state = 'syncing';
    state.status.errorMessage = null;

    try {
      const [placesRes, pricesRes] = await Promise.all([
        fetchWithTimeout(CRE_PLACES_URL, 22000),
        fetchWithTimeout(CRE_PRICES_URL, 22000),
      ]);

      if (!placesRes.ok || !pricesRes.ok) {
        const code = placesRes.ok ? pricesRes.status : placesRes.status;
        throw new Error(`La API de la CRE respondió con código ${code}.`);
      }

      const [placesXml, pricesXml] = await Promise.all([placesRes.text(), pricesRes.text()]);

      const parser = new XMLParser({
        ignoreAttributes: false,
        attributeNamePrefix: '@_',
        textNodeName: '#text',
        processEntities: false,
        parseTagValue: false,
        parseAttributeValue: false,
        trimValues: true,
        isArray: (name) => name === 'place' || name === 'gas_price',
      });

      const pricesParsed = parser.parse(pricesXml) as {
        places?: {
          place?: Array<{
            '@_place_id'?: string;
            gas_price?: Array<{ '@_type'?: string; '#text'?: string } | string>;
          }>;
        };
      };

      const priceMap = new Map<string, Partial<Record<FuelKey, number>>>();
      for (const p of pricesParsed?.places?.place ?? []) {
        const id = sanitizeText(p?.['@_place_id'], 40);
        if (!id || !Array.isArray(p.gas_price)) continue;
        const record: Partial<Record<FuelKey, number>> = {};
        for (const gp of p.gas_price) {
          if (!gp || typeof gp !== 'object') continue;
          const fuelType = sanitizeText(gp['@_type'], 20).toLowerCase() as FuelKey;
          if (!ALLOWED_FUELS.has(fuelType)) continue;
          const val = parseFloatStrict(gp['#text']);
          if (isValidMxPrice(val)) {
            record[fuelType] = Math.round(val * 100) / 100;
          }
        }
        if (Object.keys(record).length > 0) {
          priceMap.set(id, record);
        }
      }

      const placesParsed = parser.parse(placesXml) as {
        places?: {
          place?: Array<{
            '@_place_id'?: string;
            name?: string;
            location?: { x?: string; y?: string };
          }>;
        };
      };

      const stations: NormalizedStation[] = [];
      for (const p of placesParsed?.places?.place ?? []) {
        const id = sanitizeText(p?.['@_place_id'], 40);
        if (!id) continue;
        const prices = priceMap.get(id);
        if (!prices) continue;
        const lng = parseFloatStrict(p?.location?.x);
        const lat = parseFloatStrict(p?.location?.y);
        if (
          lat === null ||
          lng === null ||
          lat < MEXICO_BOUNDS.minLat ||
          lat > MEXICO_BOUNDS.maxLat ||
          lng < MEXICO_BOUNDS.minLng ||
          lng > MEXICO_BOUNDS.maxLng
        ) {
          continue;
        }
        stations.push({
          id: `mx-${id}`,
          name: shortenMxName(sanitizeText(p?.name, 140)),
          lat,
          lng,
          prices,
        });
      }

      if (stations.length === 0) {
        throw new Error('No se encontraron estaciones válidas en la respuesta de la CRE.');
      }

      const syncedAt = new Date().toISOString();
      const serialized = JSON.stringify({ syncedAt, stations } satisfies DiskCachePayload);
      const byteLength = Buffer.byteLength(serialized, 'utf8');

      let savedBytes = 0;
      let autoClearedNote: string | null = null;
      if (byteLength > MAX_CACHE_BYTES) {
        removeAllCacheFiles();
        autoClearedNote =
          'El archivo superó 10 MB; no se guardó en disco y se mantiene solo en memoria temporal.';
      } else if (ensureCacheDir()) {
        pruneUnexpectedFiles();
        try {
          fs.writeFileSync(resolveCacheFile(CACHE_FILE_NAME), serialized, 'utf8');
          savedBytes = byteLength;
        } catch {
          savedBytes = 0;
        }
      }

      state.stations = stations;
      state.status = {
        state: 'ready',
        stationCount: stations.length,
        lastSyncedAt: syncedAt,
        cacheBytes: savedBytes,
        maxCacheBytes: MAX_CACHE_BYTES,
        errorMessage: null,
        autoClearedNote,
      };
    } catch (err) {
      const msg =
        err instanceof Error && err.name === 'AbortError'
          ? 'La API de la CRE tardó demasiado en responder.'
          : err instanceof Error
            ? err.message
            : 'No se pudieron descargar los precios de la CRE.';
      state.status.errorMessage = msg;
      state.status.state = state.stations.length > 0 ? 'ready' : 'error';
      state.status.cacheBytes = getCacheBytesOnDisk();
      throw new Error(msg);
    } finally {
      state.inFlight = null;
    }
  })();

  state.inFlight = task;
  return task;
}

function clearCache(): void {
  removeAllCacheFiles();
  state.stations = [];
  state.lastManualRefreshAt = 0;
  state.status = {
    state: 'empty',
    stationCount: 0,
    lastSyncedAt: null,
    cacheBytes: 0,
    maxCacheBytes: MAX_CACHE_BYTES,
    errorMessage: null,
    autoClearedNote: null,
  };
}

function scheduleDailyRefresh(): void {
  const nextIso = getNextDailyUtcIso();
  const delay = Math.max(60_000, new Date(nextIso).getTime() - Date.now());
  const timer = setTimeout(async () => {
    try {
      await syncMexicoCRE(true);
    } catch {
      // Recorded in state.status.errorMessage
    }
    scheduleDailyRefresh();
  }, delay);
  timer.unref();
}

function serializeCacheStatus(): CacheStatus {
  const cooldownEnd = state.lastManualRefreshAt + MANUAL_COOLDOWN_MS;
  return {
    ...state.status,
    nextSyncAt: getNextDailyUtcIso(),
    cooldownUntil: cooldownEnd > Date.now() ? new Date(cooldownEnd).toISOString() : null,
  };
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function computeStats(prices: number[]): PriceStats | null {
  if (prices.length === 0) return null;
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  for (const p of prices) {
    if (p < min) min = p;
    if (p > max) max = p;
    sum += p;
  }
  return { min, max, avg: sum / prices.length };
}

export function initLocalSync(): void {
  loadDiskCache();
  scheduleDailyRefresh();
  if (!isCacheFresh()) {
    syncMexicoCRE().catch(() => {});
  }
}

export function createApiApp(): express.Express {
  loadDiskCache();

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '8kb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.get('/api/sync/status', (_req, res) => {
    loadDiskCache();
    res.json(serializeCacheStatus());
  });

  app.post('/api/sync/refresh', async (_req, res) => {
    const now = Date.now();
    const remainingMs = state.lastManualRefreshAt + MANUAL_COOLDOWN_MS - now;
    if (remainingMs > 0) {
      res.status(429).json({
        error: `Espera ${Math.ceil(remainingMs / 1000)} s antes de volver a actualizar.`,
        cache: serializeCacheStatus(),
      });
      return;
    }

    state.lastManualRefreshAt = now;
    try {
      await syncMexicoCRE(true);
      res.json({ cache: serializeCacheStatus() });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Error al actualizar.';
      res.status(502).json({ error: message, cache: serializeCacheStatus() });
    }
  });

  app.delete('/api/sync/cache', (_req, res) => {
    clearCache();
    res.json({ cache: serializeCacheStatus() });
  });

  app.get('/api/stations', async (req, res) => {
    loadDiskCache();

    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      res.status(400).json({ error: 'Coordenadas inválidas.' });
      return;
    }

    const rawNorth = req.query.north;
    const rawSouth = req.query.south;
    const rawEast = req.query.east;
    const rawWest = req.query.west;
    const hasBoundsParams =
      rawNorth !== undefined ||
      rawSouth !== undefined ||
      rawEast !== undefined ||
      rawWest !== undefined;

    let bounds: { north: number; south: number; east: number; west: number } | null = null;
    if (hasBoundsParams) {
      const north = Number(rawNorth);
      const south = Number(rawSouth);
      const east = Number(rawEast);
      const west = Number(rawWest);
      if (
        !Number.isFinite(north) ||
        !Number.isFinite(south) ||
        !Number.isFinite(east) ||
        !Number.isFinite(west) ||
        north < -90 ||
        north > 90 ||
        south < -90 ||
        south > 90 ||
        east < -180 ||
        east > 180 ||
        west < -180 ||
        west > 180 ||
        north <= south ||
        east <= west
      ) {
        res.status(400).json({ error: 'Límites de zona inválidos.' });
        return;
      }
      bounds = { north, south, east, west };
    }

    const rawRadius = Number(req.query.radius ?? 5);
    const radiusKm = Number.isFinite(rawRadius) ? Math.max(1, Math.min(35, rawRadius)) : 5;

    const rawLimit = Number(req.query.limit ?? 80);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(200, Math.round(rawLimit))) : 80;

    const rawFuel = String(req.query.fuel ?? 'regular').toLowerCase() as FuelKey;
    const fuel: FuelKey = ALLOWED_FUELS.has(rawFuel) ? rawFuel : 'regular';

    const rawSort = String(req.query.sort ?? 'price').toLowerCase() as SortMode;
    const sort: SortMode = ALLOWED_SORTS.has(rawSort) ? rawSort : 'price';

    let warning: string | undefined;
    if (!isCacheFresh()) {
      try {
        await syncMexicoCRE();
      } catch (err) {
        if (state.stations.length > 0) {
          warning = 'Mostrando la última copia guardada.';
        } else {
          const message = err instanceof Error ? err.message : 'Error al consultar la CRE.';
          res.status(502).json({ error: message, cache: serializeCacheStatus() });
          return;
        }
      }
    }

    const latDelta = radiusKm / 111.32;
    const cosLat = Math.max(0.15, Math.cos((lat * Math.PI) / 180));
    const lngDelta = radiusKm / (111.32 * cosLat);

    const matches: Array<{
      station: NormalizedStation;
      selectedPrice: number;
      distanceKm: number;
    }> = [];

    for (const st of state.stations) {
      const price = st.prices[fuel];
      if (typeof price !== 'number') continue;
      if (bounds) {
        if (
          st.lat < bounds.south ||
          st.lat > bounds.north ||
          st.lng < bounds.west ||
          st.lng > bounds.east
        ) {
          continue;
        }
        const distanceKm = haversineKm(lat, lng, st.lat, st.lng);
        matches.push({ station: st, selectedPrice: price, distanceKm });
      } else {
        if (Math.abs(st.lat - lat) > latDelta || Math.abs(st.lng - lng) > lngDelta) continue;
        const distanceKm = haversineKm(lat, lng, st.lat, st.lng);
        if (distanceKm > radiusKm) continue;
        matches.push({ station: st, selectedPrice: price, distanceKm });
      }
    }

    const stats = computeStats(matches.map((m) => m.selectedPrice));
    const sortedByPrice = [...matches].sort((a, b) => a.selectedPrice - b.selectedPrice);
    const rankMap = new Map<string, number>();
    sortedByPrice.forEach((m, idx) => rankMap.set(m.station.id, idx + 1));

    const span = stats ? stats.max - stats.min : 0;
    const lowCut = stats ? stats.min + span * 0.33 : 0;
    const highCut = stats ? stats.min + span * 0.67 : 0;

    if (sort === 'distance') {
      matches.sort((a, b) => a.distanceKm - b.distanceKm || a.selectedPrice - b.selectedPrice);
    } else {
      matches.sort((a, b) => a.selectedPrice - b.selectedPrice || a.distanceKm - b.distanceKm);
    }

    const stations: StationResult[] = matches.slice(0, limit).map((m) => {
      const tier: 'low' | 'mid' | 'high' =
        span < 0.005 || m.selectedPrice <= lowCut
          ? 'low'
          : m.selectedPrice >= highCut
            ? 'high'
            : 'mid';
      return {
        ...m.station,
        selectedPrice: m.selectedPrice,
        distanceKm: Math.round(m.distanceKm * 100) / 100,
        priceRank: rankMap.get(m.station.id) ?? 1,
        priceTier: tier,
      };
    });

    const payload: StationsResponse = {
      fuel,
      origin: { lat, lng },
      radiusKm: bounds ? null : radiusKm,
      sort,
      totalInRadius: matches.length,
      stats,
      cache: serializeCacheStatus(),
      stations,
      warning,
    };

    res.json(payload);
  });

  return app;
}

const apiApp = createApiApp();

export default apiApp;
