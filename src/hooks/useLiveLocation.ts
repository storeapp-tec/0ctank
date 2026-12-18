import { useCallback, useEffect, useRef, useState } from 'react';

export interface GpsFix {
  lat: number;
  lng: number;
  accuracyMeters: number;
  timestamp: number;
}

export type GpsStatus = 'idle' | 'locating' | 'tracking' | 'error';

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
      return 'Permiso de ubicación denegado. Actívalo en tu navegador o elige un punto en el mapa.';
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
  const lastEmittedRef = useRef<GpsFix | null>(null);
  const onFixRef = useRef(onFix);

  useEffect(() => {
    onFixRef.current = onFix;
  });

  const stopTracking = useCallback(() => {
    if (watchIdRef.current !== null && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    lastEmittedRef.current = null;
    setStatus('idle');
    setError(null);
  }, []);

  const startTracking = useCallback(() => {
    if (!('geolocation' in navigator)) {
      setStatus('error');
      setError('Este navegador no soporta geolocalización GPS.');
      return;
    }

    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }

    lastEmittedRef.current = null;
    setStatus('locating');
    setError(null);

    const id = navigator.geolocation.watchPosition(
      (pos) => {
        const next: GpsFix = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracyMeters: Math.round(pos.coords.accuracy),
          timestamp: pos.timestamp || Date.now(),
        };
        setLastFix(next);
        setStatus('tracking');
        setError(null);

        const prev = lastEmittedRef.current;
        if (!prev || distanceMeters(prev.lat, prev.lng, next.lat, next.lng) >= 35) {
          lastEmittedRef.current = next;
          onFixRef.current(next);
        }
      },
      (geoErr) => {
        if (watchIdRef.current !== null) {
          navigator.geolocation.clearWatch(watchIdRef.current);
          watchIdRef.current = null;
        }
        setStatus('error');
        setError(mapGeoError(geoErr));
      },
      {
        enableHighAccuracy: true,
        maximumAge: 10000,
        timeout: 15000,
      },
    );

    watchIdRef.current = id;
  }, []);

  const clearError = useCallback(() => {
    setError(null);
    if (status === 'error') setStatus('idle');
  }, [status]);

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);

  return { status, error, lastFix, startTracking, stopTracking, clearError };
}
