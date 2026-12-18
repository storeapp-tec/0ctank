import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export interface GpsFix {
  lat: number;
  lng: number;
  accuracyMeters: number;
  timestamp: number;
}

export type GpsStatus = 'idle' | 'locating' | 'tracking' | 'error';

export interface StartTrackingOptions {
  silent?: boolean;
}

function distanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function mapGeoError(err: GeolocationPositionError): string {
  switch (err.code) {
    case err.PERMISSION_DENIED:
      return 'Permiso de ubicación denegado. Actívalo en tu navegador para centrar el mapa.';
    case err.POSITION_UNAVAILABLE:
      return 'No se pudo obtener señal GPS en este momento.';
    case err.TIMEOUT:
      return 'Tiempo de espera agotado al obtener tu ubicación.';
    default:
      return 'No fue posible acceder a la ubicación del dispositivo.';
  }
}

export function useLiveLocation(onFix: (fix: GpsFix) => void) {
  const [status, setStatus] = useState<GpsStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [lastFix, setLastFix] = useState<GpsFix | null>(null);

  const watchIdRef = useRef<number | null>(null);
  const sessionIdRef = useRef<number>(0);
  const silentRef = useRef<boolean>(false);
  const hasHighAccuracyRef = useRef<boolean>(false);
  const hasFixInSessionRef = useRef<boolean>(false);
  const lastEmittedRef = useRef<GpsFix | null>(null);
  const lastFixRef = useRef<GpsFix | null>(null);
  const onFixRef = useRef(onFix);

  useEffect(() => {
    onFixRef.current = onFix;
  });

  const clearWatchOnly = useCallback(() => {
    if (watchIdRef.current !== null && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
  }, []);

  const stopTracking = useCallback(() => {
    sessionIdRef.current += 1;
    clearWatchOnly();
    hasHighAccuracyRef.current = false;
    hasFixInSessionRef.current = false;
    lastEmittedRef.current = null;
    setStatus('idle');
    setError(null);
  }, [clearWatchOnly]);

  const startWatch = useCallback(
    (sessionId: number, highAccuracy: boolean) => {
      clearWatchOnly();

      const handleSuccess = (pos: GeolocationPosition) => {
        if (sessionIdRef.current !== sessionId) return;

        const next: GpsFix = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracyMeters: Math.round(pos.coords.accuracy),
          timestamp: pos.timestamp || Date.now(),
        };

        if (highAccuracy) {
          hasHighAccuracyRef.current = true;
        }
        hasFixInSessionRef.current = true;
        const prevFix = lastFixRef.current;
        const shouldUpdateFix =
          !prevFix ||
          distanceMeters(prevFix.lat, prevFix.lng, next.lat, next.lng) >= 5 ||
          (prevFix.accuracyMeters > 30 && next.accuracyMeters < prevFix.accuracyMeters * 0.7);
        if (shouldUpdateFix) {
          lastFixRef.current = next;
          setLastFix(next);
        }
        setStatus('tracking');
        setError(null);

        const prev = lastEmittedRef.current;
        const movedEnough = !prev || distanceMeters(prev.lat, prev.lng, next.lat, next.lng) >= 35;
        const muchMoreAccurate =
          prev !== null && prev.accuracyMeters > 100 && next.accuracyMeters < prev.accuracyMeters * 0.5;

        if (movedEnough || muchMoreAccurate) {
          lastEmittedRef.current = next;
          onFixRef.current(next);
        }
      };

      const handleError = (geoErr: GeolocationPositionError) => {
        if (sessionIdRef.current !== sessionId) return;

        // If high-accuracy GPS times out indoors, fall back once to network/Wi-Fi location.
        if (highAccuracy && geoErr.code === geoErr.TIMEOUT) {
          startWatch(sessionId, false);
          return;
        }

        // Keep showing the active tracking state if we already got a valid fix in this session.
        if (hasFixInSessionRef.current && geoErr.code !== geoErr.PERMISSION_DENIED) {
          return;
        }

        clearWatchOnly();
        if (silentRef.current) {
          setStatus('idle');
          setError(null);
        } else {
          setStatus('error');
          setError(mapGeoError(geoErr));
        }
      };

      watchIdRef.current = navigator.geolocation.watchPosition(handleSuccess, handleError, {
        enableHighAccuracy: highAccuracy,
        maximumAge: highAccuracy ? 15_000 : 30_000,
        timeout: highAccuracy ? 15_000 : 20_000,
      });
    },
    [clearWatchOnly],
  );

  const startTracking = useCallback(
    (options?: StartTrackingOptions) => {
      const isSilent = options?.silent ?? false;

      if (!('geolocation' in navigator)) {
        if (!isSilent) {
          setStatus('error');
          setError('Este navegador no soporta geolocalización GPS.');
        }
        return;
      }

      // If a watch is already running, never tear it down (prevents GPS icon blinking on Android).
      if (watchIdRef.current !== null) {
        if (!isSilent) {
          silentRef.current = false;
        }
        return;
      }

      const sessionId = sessionIdRef.current + 1;
      sessionIdRef.current = sessionId;
      silentRef.current = isSilent;
      hasHighAccuracyRef.current = false;
      hasFixInSessionRef.current = false;
      lastEmittedRef.current = null;

      setStatus('locating');
      setError(null);

      // Grab a fast cached/network fix immediately so the map jumps in < 1s while GPS locks.
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (sessionIdRef.current !== sessionId || hasHighAccuracyRef.current) return;
          const quick: GpsFix = {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracyMeters: Math.round(pos.coords.accuracy),
            timestamp: pos.timestamp || Date.now(),
          };
          hasFixInSessionRef.current = true;
          lastFixRef.current = quick;
          setLastFix(quick);
          setStatus('tracking');
          setError(null);

          if (!lastEmittedRef.current) {
            lastEmittedRef.current = quick;
            onFixRef.current(quick);
          }
        },
        () => {
          // Ignore quick-fix failure; the active watchPosition handles errors and retries.
        },
        {
          enableHighAccuracy: false,
          maximumAge: 180_000,
          timeout: 5_000,
        },
      );

      // Single continuous high-accuracy watch (falls back to network on timeout).
      startWatch(sessionId, true);
    },
    [startWatch],
  );

  const clearError = useCallback(() => {
    setError(null);
    setStatus((prev) => (prev === 'error' ? 'idle' : prev));
  }, []);

  useEffect(() => {
    return () => {
      sessionIdRef.current += 1;
      clearWatchOnly();
    };
  }, [clearWatchOnly]);

  return useMemo(
    () => ({ status, error, lastFix, startTracking, stopTracking, clearError }),
    [status, error, lastFix, startTracking, stopTracking, clearError],
  );
}
