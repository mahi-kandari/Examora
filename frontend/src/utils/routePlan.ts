import { useEffect, useState } from "react";
import { haversineKm, type Coordinates } from "./travelDistance";

/**
 * Shared route truth.
 *
 * The route map is the one place that asks OSRM how long the drive
 * actually takes. It caches that duration (per exam, with the exact
 * origin/destination it was computed for) and broadcasts an event, so
 * the travel plan, Home and Success can all derive the same leaving
 * time from the real drive instead of a saved estimate that may say
 * 35 minutes for a 9-minute route.
 */

export interface CachedRoute {
  /** OSRM driving duration, whole minutes. */
  minutes: number;
  /** OSRM driving distance, km (1 decimal). */
  km: number;
  origin: Coordinates;
  destination: Coordinates;
  savedAt: number;
}

export interface RouteDeparturePlan {
  /** Real driving time from the route, rounded up. */
  driveMinutes: number;
  /** Traffic allowance added on top of the drive. */
  allowanceMinutes: number;
  /** drive + allowance: the travel time the plan budgets. */
  travelMinutes: number;
  /** Comfortable spare time wanted at the centre before reporting. */
  comfortBufferMinutes: number;
  departureMinutes: number;
  /** departure + travelMinutes (allowance included). */
  arrivalMinutes: number;
}

export const COMFORT_BUFFER_MINUTES = 25;

// v3: v2 could hold a route/distance from a foreign same-name pin
// (Singapore for a Mohali centre); v1/v2 entries are purged, never read.
const CACHE_PREFIX = "examora_route_plan:v3:";
const LEGACY_CACHE_PREFIXES = ["examora_route_plan:v1:", "examora_route_plan:v2:"];
const ROUTE_EVENT = "examora:route-plan";
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** Key includes destination coords: a corrected centre pin can never
 * resurrect a route computed to the old, wrong pin. */
function cacheKey(examId: string, destination: Coordinates): string {
  return `${CACHE_PREFIX}${examId}:${destination.lat.toFixed(4)},${destination.lng.toFixed(4)}`;
}

function purgeLegacy(examId: string): void {
  try {
    for (let i = localStorage.length - 1; i >= 0; i -= 1) {
      const key = localStorage.key(i);
      if (key && LEGACY_CACHE_PREFIXES.some((prefix) => key.startsWith(`${prefix}${examId}`))) {
        localStorage.removeItem(key);
      }
    }
  } catch { /* best-effort */ }
}

export function cacheRoutePlan(
  examId: string,
  route: Omit<CachedRoute, "savedAt">,
): void {
  if (!examId || route.minutes <= 0) return;
  const entry: CachedRoute = { ...route, savedAt: Date.now() };
  purgeLegacy(examId);
  try {
    localStorage.setItem(cacheKey(examId, route.destination), JSON.stringify(entry));
  } catch {
    // Cache is best-effort; the event still updates this page.
  }
  try {
    window.dispatchEvent(new CustomEvent(ROUTE_EVENT, { detail: { examId } }));
  } catch {
    // Non-browser environment: nothing to notify.
  }
}

function isCoordinates(value: unknown): value is Coordinates {
  if (!value || typeof value !== "object") return false;
  const coords = value as Partial<Coordinates>;
  return typeof coords.lat === "number" && Number.isFinite(coords.lat)
    && typeof coords.lng === "number" && Number.isFinite(coords.lng);
}

/**
 * Read the cached route for an exam. When the caller knows the current
 * origin/destination, the cache only counts if it was computed for
 * (roughly) the same pair — a moved home or corrected centre pin must
 * not keep quoting the old drive.
 */
export function readRoutePlan(
  examId?: string | null,
  origin?: Coordinates | null,
  destination?: Coordinates | null,
): CachedRoute | null {
  if (!examId) return null;
  purgeLegacy(examId);
  try {
    let raw = destination ? localStorage.getItem(cacheKey(examId, destination)) : null;
    if (!raw) {
      // Caller doesn't know the destination yet: newest v3 entry for
      // this exam (still origin-validated below).
      let newest: string | null = null;
      let newestAt = -1;
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (!key?.startsWith(`${CACHE_PREFIX}${examId}:`)) continue;
        const value = localStorage.getItem(key);
        if (!value) continue;
        try {
          const at = (JSON.parse(value) as Partial<CachedRoute>).savedAt ?? 0;
          if (at > newestAt) { newestAt = at; newest = value; }
        } catch { /* skip corrupt entry */ }
      }
      raw = newest;
    }
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedRoute>;
    if (
      typeof parsed.minutes !== "number" || !Number.isFinite(parsed.minutes)
      || parsed.minutes <= 0
      || typeof parsed.km !== "number" || !Number.isFinite(parsed.km)
      || !isCoordinates(parsed.origin)
      || !isCoordinates(parsed.destination)
      || typeof parsed.savedAt !== "number"
      || Date.now() - parsed.savedAt > MAX_AGE_MS
    ) {
      return null;
    }
    // Origin moved >500 m or centre pin corrected: old route is void.
    if (origin && haversineKm(origin, parsed.origin) > 0.5) return null;
    if (destination && haversineKm(destination, parsed.destination) > 0.5) return null;
    return parsed as CachedRoute;
  } catch {
    return null;
  }
}

/** Cached route for an exam, updating live when the map recomputes it. */
export function useRoutePlan(
  examId?: string | null,
  origin?: Coordinates | null,
  destination?: Coordinates | null,
): CachedRoute | null {
  const originKey = origin ? `${origin.lat.toFixed(3)},${origin.lng.toFixed(3)}` : "";
  const destinationKey = destination
    ? `${destination.lat.toFixed(3)},${destination.lng.toFixed(3)}`
    : "";
  const [route, setRoute] = useState<CachedRoute | null>(() =>
    readRoutePlan(examId, origin, destination),
  );

  useEffect(() => {
    const refresh = () => setRoute(readRoutePlan(examId, origin, destination));
    refresh();
    const onRoute = (event: Event) => {
      const detail = (event as CustomEvent<{ examId?: string }>).detail;
      if (!detail?.examId || detail.examId === examId) refresh();
    };
    const onStorage = (event: StorageEvent) => {
      if (examId && event.key?.startsWith(`${CACHE_PREFIX}${examId}:`)) refresh();
    };
    window.addEventListener(ROUTE_EVENT, onRoute);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(ROUTE_EVENT, onRoute);
      window.removeEventListener("storage", onStorage);
    };
    // origin/destination identity changes every render; keys are the truth.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [examId, originKey, destinationKey]);

  return route;
}

/**
 * Departure derived from the real drive:
 *   travel    = drive (rounded up) + allowance max(5, 25% of drive)
 *   departure = reporting − travel − 25 min comfort buffer
 *   arrival   = departure + travel  (= reporting − 25)
 * e.g. 9 min drive, 11:00 reporting → travel 14, leave 10:21,
 * arrive 10:35 with 25 min spare.
 */
export function computeRouteDeparture(
  reportingMinutes: number | null,
  routeMinutes: number | null | undefined,
): RouteDeparturePlan | null {
  if (reportingMinutes === null) return null;
  if (typeof routeMinutes !== "number" || !Number.isFinite(routeMinutes) || routeMinutes <= 0) {
    return null;
  }
  const driveMinutes = Math.ceil(routeMinutes);
  const allowanceMinutes = Math.max(5, Math.round(driveMinutes * 0.25));
  const travelMinutes = driveMinutes + allowanceMinutes;
  const departureMinutes = reportingMinutes - travelMinutes - COMFORT_BUFFER_MINUTES;
  return {
    driveMinutes,
    allowanceMinutes,
    travelMinutes,
    comfortBufferMinutes: COMFORT_BUFFER_MINUTES,
    departureMinutes,
    arrivalMinutes: departureMinutes + travelMinutes,
  };
}
