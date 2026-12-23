import { useCallback, useEffect, useRef, useState } from "react";

export interface GeofenceStatus {
  distanceKm: number | null;
  isWithinGeofence: boolean;
  proximityMessage: string | null;
  userCoords: { latitude: number; longitude: number } | null;
  error: string | null;
  isLoading: boolean;
  requestGPS: () => void;
}

function isValidCoordinate(value: number | null | undefined, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

export function haversineDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const earthRadiusKm = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2
    + Math.cos((lat1 * Math.PI) / 180)
    * Math.cos((lat2 * Math.PI) / 180)
    * Math.sin(dLon / 2) ** 2;
  const distance = earthRadiusKm * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(distance * 10) / 10;
}

export function useGeofence(
  targetLat?: number | null,
  targetLng?: number | null,
  enabled = false,
  targetGeofenceKm = 2
): GeofenceStatus {
  const targetLatitude = isValidCoordinate(targetLat, -90, 90) ? targetLat : null;
  const targetLongitude = isValidCoordinate(targetLng, -180, 180) ? targetLng : null;
  const hasTarget = targetLatitude !== null && targetLongitude !== null;
  const [status, setStatus] = useState<Omit<GeofenceStatus, "requestGPS">>({
    distanceKm: null,
    isWithinGeofence: false,
    proximityMessage: null,
    userCoords: null,
    error: null,
    isLoading: false,
  });
  const hasNotified = useRef(false);

  const updatePosition = useCallback((latitude: number, longitude: number) => {
    if (targetLatitude === null || targetLongitude === null) return;
    const distanceKm = haversineDistanceKm(latitude, longitude, targetLatitude, targetLongitude);
    const isWithinGeofence = distanceKm <= targetGeofenceKm;
    const proximityMessage = isWithinGeofence
      ? `You are within ${targetGeofenceKm} km of the exam centre.`
      : `You are ${distanceKm} km from the exam centre.`;

    if (isWithinGeofence && !hasNotified.current
      && typeof Notification !== "undefined" && Notification.permission === "granted") {
      try {
        new Notification("Examora centre proximity", {
          body: proximityMessage,
          icon: "/favicon.svg",
        });
        hasNotified.current = true;
      } catch (cause) {
        console.warn("Proximity notification couldn't be shown:", cause);
      }
    } else if (!isWithinGeofence) {
      hasNotified.current = false;
    }

    setStatus({
      distanceKm,
      isWithinGeofence,
      proximityMessage,
      userCoords: { latitude, longitude },
      error: null,
      isLoading: false,
    });
  }, [targetGeofenceKm, targetLatitude, targetLongitude]);

  const requestGPS = useCallback(() => {
    if (!hasTarget) {
      setStatus((current) => ({
        ...current,
        error: "Centre coordinates aren't available for this exam.",
        isLoading: false,
      }));
      return;
    }
    if (!enabled) {
      setStatus((current) => ({
        ...current,
        error: "Location sharing is off for this plan.",
        isLoading: false,
      }));
      return;
    }
    if (!navigator.geolocation) {
      setStatus((current) => ({
        ...current,
        error: "Location isn't supported in this browser.",
        isLoading: false,
      }));
      return;
    }

    setStatus((current) => ({ ...current, isLoading: true, error: null }));
    navigator.geolocation.getCurrentPosition(
      (position) => updatePosition(position.coords.latitude, position.coords.longitude),
      (error) => {
        const message = error.code === error.PERMISSION_DENIED
          ? "Location access is blocked. You can still use the rest of this plan."
          : error.code === error.TIMEOUT
            ? "Location took too long to respond. Try again when ready."
            : "We couldn't read your location. You can try again.";
        setStatus((current) => ({ ...current, isLoading: false, error: message }));
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 10000 }
    );
  }, [enabled, hasTarget, updatePosition]);

  useEffect(() => {
    if (!hasTarget) {
      setStatus((current) => ({
        ...current,
        isLoading: false,
        error: "Centre coordinates aren't available for this exam.",
      }));
      return;
    }
    if (!enabled) {
      setStatus((current) => ({
        ...current,
        isLoading: false,
        error: "Location sharing is off for this plan.",
      }));
      return;
    }
    if (!navigator.geolocation) {
      setStatus((current) => ({
        ...current,
        isLoading: false,
        error: "Location isn't supported in this browser.",
      }));
      return;
    }

    requestGPS();
    const watchId = navigator.geolocation.watchPosition(
      (position) => updatePosition(position.coords.latitude, position.coords.longitude),
      (error) => {
        const message = error.code === error.PERMISSION_DENIED
          ? "Location access is blocked. You can still use the rest of this plan."
          : "Live location updates are unavailable right now.";
        setStatus((current) => ({ ...current, error: message }));
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 10000 }
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, [enabled, hasTarget, requestGPS, updatePosition]);

  return { ...status, requestGPS };
}
