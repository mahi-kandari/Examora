import { useEffect, useRef, useState } from "react";
import { Car, MapPin, TrainFront } from "lucide-react";
import { Button } from "./design/DesignSystem";
import { cacheRoutePlan } from "../utils/routePlan";
import {
  formatApproxRoadTime,
  formatDistanceKm,
  geocodeCentreCandidates,
  haversineKm,
  LONG_DISTANCE_KM,
  LONG_TRAVEL_MINUTES,
  refreshCurrentOrigin,
  type Coordinates,
} from "../utils/travelDistance";

/**
 * Route from the user's shared location to the exam centre.
 * Free, keyless services only: Leaflet + OpenStreetMap tiles for the map,
 * Nominatim to geocode the centre when coordinates aren't stored, and the
 * OSRM public router for the driving route. Coordinates/address are sent to
 * those services only when this section renders.
 */

interface RouteData {
  origin: Coordinates;
  destination: Coordinates;
  /** [lat, lng] pairs along the route. */
  path: [number, number][];
  minutes: number;
  km: number;
  longDistance: boolean;
  centreOnly?: boolean;
  approxCity?: boolean;
  /** City name for approx chip, e.g. "Mohali area". */
  approxLabel?: string | null;
  /** Approx route may be quoted (locality/city pin agreeing with card). */
  approxEligible?: boolean;
  /** Route computed from a saved (possibly old) origin, labelled as such. */
  staleOrigin?: boolean;
}

interface ExamRouteMapProps {
  examId: string;
  centreName: string;
  centreAddress: string;
  centreLat?: number | null;
  centreLng?: number | null;
  /** Origin saved on the exam record ("lat,lng"), if any. */
  savedOrigin?: string | null;
  onShareLocation: () => void;
  sharingLocation: boolean;
  /** Completed exam: show centre pin if locatable, never prompt to share/leave. */
  completed?: boolean;
}

type MapStatus = "loading" | "ready" | "no-origin" | "error";
type MapError = "library" | "geocode" | "route" | "unverified" | null;

// Leaflet is loaded from CDN in index.html; type only what we use.
interface LeafletMap {
  remove: () => void;
  fitBounds: (bounds: unknown, options?: Record<string, unknown>) => void;
}
interface LeafletStatic {
  map: (element: HTMLElement, options?: Record<string, unknown>) => LeafletMap & {
    attributionControl?: { setPrefix: (prefix: string | false) => void };
  };
  tileLayer: (url: string, options?: Record<string, unknown>) => { addTo: (map: LeafletMap) => void };
  polyline: (path: [number, number][], options?: Record<string, unknown>) => {
    addTo: (map: LeafletMap) => void;
    getBounds: () => unknown;
  };
  marker: (latlng: [number, number], options?: Record<string, unknown>) => { addTo: (map: LeafletMap) => void };
  divIcon: (options: Record<string, unknown>) => unknown;
}

function getLeaflet(): LeafletStatic | null {
  const candidate = (window as unknown as { L?: LeafletStatic }).L;
  return candidate && typeof candidate.map === "function" ? candidate : null;
}

async function fetchRouteOnce(
  origin: Coordinates,
  destination: Coordinates,
): Promise<RouteData | null> {
  const url =
    `https://router.project-osrm.org/route/v1/driving/` +
    `${origin.lng},${origin.lat};${destination.lng},${destination.lat}` +
    `?overview=full&geometries=geojson`;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 10000);
  let response: Response;
  try {
    response = await fetch(url, { signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
  if (!response.ok) return null;
  const data = (await response.json()) as {
    code?: string;
    routes?: Array<{
      duration?: number;
      distance?: number;
      geometry?: { coordinates?: [number, number][] };
    }>;
  };
  const route = data.code === "Ok" ? data.routes?.[0] : undefined;
  const coordinates = route?.geometry?.coordinates;
  if (!route || !coordinates?.length) return null;

  const minutes = Math.max(1, Math.round((route.duration ?? 0) / 60));
  const km = Math.round(((route.distance ?? 0) / 1000) * 10) / 10;
  return {
    origin,
    destination,
    path: coordinates.map(([lng, lat]) => [lat, lng] as [number, number]),
    minutes,
    km,
    longDistance: km > LONG_DISTANCE_KM || minutes > LONG_TRAVEL_MINUTES,
  };
}

async function fetchRoute(
  origin: Coordinates,
  destination: Coordinates,
): Promise<RouteData | null> {
  // One retry: the public OSRM router occasionally times out on the
  // first request, especially on longer routes.
  try {
    return await fetchRouteOnce(origin, destination);
  } catch {
    return fetchRouteOnce(origin, destination).catch(() => null);
  }
}

function longDistanceRoute(
  origin: Coordinates,
  destination: Coordinates,
  distanceKm: number,
): RouteData {
  return {
    origin,
    destination,
    path: [
      [origin.lat, origin.lng],
      [destination.lat, destination.lng],
    ],
    minutes: 0,
    km: Math.round(distanceKm),
    longDistance: true,
  };
}

/** Leaflet loads from CDN; give it a few seconds before declaring failure. */
async function waitForLeaflet(timeoutMs = 5000): Promise<LeafletStatic | null> {
  const started = Date.now();
  let leaflet = getLeaflet();
  while (!leaflet && Date.now() - started < timeoutMs) {
    await new Promise((resolve) => window.setTimeout(resolve, 200));
    leaflet = getLeaflet();
  }
  return leaflet;
}

const HOME_ICON_SVG =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#111114" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/></svg>';
const PIN_ICON_SVG =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>';

export function ExamRouteMap({
  examId,
  centreName,
  centreAddress,
  centreLat,
  centreLng,
  savedOrigin,
  onShareLocation,
  sharingLocation,
  completed = false,
}: ExamRouteMapProps) {
  const [status, setStatus] = useState<MapStatus>("loading");
  const [route, setRoute] = useState<RouteData | null>(null);
  const [mapError, setMapError] = useState<MapError>(null);
  const [attempt, setAttempt] = useState(0);
  const mapElementRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LeafletMap | null>(null);

  const hasStoredCentreCoords =
    typeof centreLat === "number" && Number.isFinite(centreLat)
    && typeof centreLng === "number" && Number.isFinite(centreLng);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      // Always current location when permission is granted; a saved
      // origin is only a labelled fallback, never silently trusted.
      const { origin, source: originSource, stale: originStale } =
        await refreshCurrentOrigin(savedOrigin);
      const staleOrigin = originSource === "saved" && originStale;
      if (!origin && !completed) {
        if (!cancelled) {
          setRoute(null);
          setStatus("no-origin");
        }
        return;
      }
      if (!cancelled) {
        setStatus("loading");
        setMapError(null);
      }

      const fail = (kind: Exclude<MapError, null>, cause?: unknown) => {
        console.warn("Exam route map unavailable:", kind, cause ?? "");
        if (!cancelled) {
          setRoute(null);
          setMapError(kind);
          setStatus("error");
        }
      };

      try {
        const leaflet = await waitForLeaflet();
        if (!leaflet) {
          fail("library");
          return;
        }

        const geocoded = await geocodeCentreCandidates(
          {
            id: examId,
            center_name: centreName,
            center_address: centreAddress,
          },
          origin,
          { force: attempt > 0 },
        );
        // Stored coords go first but are not trusted blindly: if their
        // route is implausible, verified geocoded pins take over.
        const candidates = hasStoredCentreCoords
          ? [
              { lat: centreLat as number, lng: centreLng as number, city: null, precision: "place" as const, verified: false, confidence: 0 },
              ...geocoded.filter((c) => Math.abs(c.lat - (centreLat as number)) > 0.001
                || Math.abs(c.lng - (centreLng as number)) > 0.001),
            ]
          : geocoded;
        if (!candidates.length) {
          fail("geocode", "no candidates and no known city in address");
          return;
        }
        if (!origin) {
          // Completed exam, no saved origin: centre pin only, and only
          // a verified place or city approximation — never a guess.
          const dest = candidates.find((c) => c.verified || c.approx || c.precision === "city");
          if (!dest) {
            fail("unverified");
            return;
          }
          if (!cancelled) {
            setRoute({
              origin: dest, destination: dest, path: [[dest.lat, dest.lng]],
              minutes: 0, km: 0, longDistance: false, centreOnly: true,
              approxCity: dest.precision === "city",
            });
            setStatus("ready");
          }
          return;
        }

        // Try ranked pins and collect every plausible route, then
        // quote the best. Trust rules:
        // - a local route is only quoted for a VERIFIED named place
        //   (stored coords must agree with a verified pin or produce a
        //   route consistent with the straight line AND no verified
        //   candidate contradicts them);
        // - a route >2.5x the straight line is rejected, never shown
        //   as a fallback;
        // - a candidate whose route is >3x the best route loses;
        // - if nothing verifies, say so honestly instead of quoting
        //   a wrong distance confidently.
        const verifiedPins = candidates.filter((c) => c.verified);
        const plausible: RouteData[] = [];
        let longFallback: RouteData | null = null;
        for (const destination of candidates.slice(0, 5)) {
          const straightKm = haversineKm(origin, destination);
          if (straightKm > LONG_DISTANCE_KM) {
            // City-level approximation is acceptable only for the
            // long-distance decision, and only if no verified local
            // pin exists.
            if ((destination.verified || destination.precision === "city"
              || (destination.confidence ?? 0) >= 90)
              && !verifiedPins.some((pin) => haversineKm(origin, pin) <= LONG_DISTANCE_KM)) {
              longFallback ??= { ...longDistanceRoute(origin, destination, straightKm), staleOrigin };
            }
            continue;
          }
          // Exact routes need a verified pin. A locality/city pin that
          // agrees with the card address (Sector 82, Mohali) may be
          // routed to as an APPROXIMATION, labelled as such — better
          // than no map/plan when the centre itself is not in OSM.
          const isApproxPin = destination.precision === "city" || destination.approx === true;
          if (isApproxPin && !destination.approx && destination.precision === "city"
            && (destination.confidence ?? 0) > -40) continue;
          const nextRoute = await fetchRoute(origin, destination);
          if (!nextRoute || nextRoute.longDistance) continue;
          if (straightKm > 1 && nextRoute.km > straightKm * 2.5 && nextRoute.km - straightKm > 5) {
            continue; // implausible: wrong pin, reject outright
          }
          const isVerified = destination.verified === true
            || verifiedPins.some((pin) => haversineKm(pin, destination) <= 0.5);
          plausible.push({ ...nextRoute, staleOrigin, approxCity: !isVerified || isApproxPin, approxEligible: isApproxPin, approxLabel: destination.city ?? null });
        }
        const verifiedRoutes = plausible.filter((r) => !r.approxCity);
        // Verified exact routes win; approx locality routes are the
        // fallback pool, quoted only with the approx label.
        const pool = verifiedRoutes.length ? verifiedRoutes : plausible.filter((r) => r.approxEligible);
        if (pool.length) {
          pool.sort((a, b) => a.km - b.km);
          const best = pool[0];
          // >3x-best candidates are discarded by construction (best wins).
          if (!best.approxCity) {
            cacheRoutePlan(examId, {
              minutes: best.minutes,
              km: best.km,
              origin: best.origin,
              destination: best.destination,
            });
          }
          if (!cancelled) {
            setRoute(best);
            setStatus("ready");
          }
          return;
        }
        if (longFallback) {
          if (!cancelled) {
            setRoute(longFallback);
            setStatus("ready");
          }
          return;
        }
        if (plausible.length || candidates.length) {
          // Pins exist but none verified/plausible: honest failure.
          fail("unverified");
          return;
        }
        fail("route");
      } catch (cause) {
        fail("route", cause);
      }
    };

    // REGRESSION GUARD: the lavender "Drawing your route…" box must
    // never spin indefinitely (server geocode + OSRM retries stacked up).
    // At 12s it becomes an honest error with a retry button; a late
    // success may still replace it.
    const loadTimeout = window.setTimeout(() => {
      if (cancelled) return;
      setStatus((current) => {
        if (current !== "loading") return current;
        setMapError("route");
        return "error";
      });
    }, 20000);
    void load().finally(() => window.clearTimeout(loadTimeout));
    return () => {
      cancelled = true;
      window.clearTimeout(loadTimeout);
    };
    // sharingLocation flips back to false after a share, which re-reads the
    // freshly saved origin and draws the route without a page reload.
  }, [examId, centreName, centreAddress, centreLat, centreLng, hasStoredCentreCoords, savedOrigin, sharingLocation, attempt, completed]);

  useEffect(() => {
    if (status !== "ready" || !route || !mapElementRef.current) return;
    const L = getLeaflet();
    if (!L) return;

    const map = L.map(mapElementRef.current, {
      scrollWheelZoom: false,
      zoomControl: false,
      attributionControl: true,
    });
    map.attributionControl?.setPrefix(false);
    mapRef.current = map;

    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: route.longDistance
        ? '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors'
        : '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors · Route: OSRM',
    }).addTo(map);

    if (route.centreOnly) {
      L.marker([route.destination.lat, route.destination.lng], {
        icon: L.divIcon({
          className: "examora-route-marker",
          html: `<span class="examora-route-marker__badge examora-route-marker__badge--centre">${PIN_ICON_SVG}</span>`,
          iconSize: [34, 34],
          iconAnchor: [17, 17],
        }),
        title: centreName,
        keyboard: false,
      }).addTo(map);
      const d = 0.06;
      map.fitBounds([[route.destination.lat - d, route.destination.lng - d],
        [route.destination.lat + d, route.destination.lng + d]], { padding: [24, 24] });
      return () => { map.remove(); mapRef.current = null; };
    }
    const line = L.polyline(route.path, {
      color: "#6d6df2",
      weight: route.longDistance ? 4 : 6,
      opacity: 0.95,
      lineCap: "round",
      lineJoin: "round",
      ...(route.longDistance ? { dashArray: "2 10" } : {}),
    });
    line.addTo(map);

    L.marker([route.origin.lat, route.origin.lng], {
      icon: L.divIcon({
        className: "examora-route-marker",
        html: `<span class="examora-route-marker__badge examora-route-marker__badge--home">${HOME_ICON_SVG}</span>`,
        iconSize: [34, 34],
        iconAnchor: [17, 17],
      }),
      title: "Your location",
      keyboard: false,
    }).addTo(map);

    L.marker([route.destination.lat, route.destination.lng], {
      icon: L.divIcon({
        className: "examora-route-marker",
        html: `<span class="examora-route-marker__badge examora-route-marker__badge--centre">${PIN_ICON_SVG}</span>`,
        iconSize: [34, 34],
        iconAnchor: [17, 17],
      }),
      title: centreName,
      keyboard: false,
    }).addTo(map);

    map.fitBounds(line.getBounds(), { padding: [36, 36] });

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [status, route, centreName]);

  if (status === "no-origin") {
    return (
      <div className="examora-route-map examora-route-map--prompt">
        <span className="examora-route-map__prompt-icon" aria-hidden="true">
          <MapPin size={20} />
        </span>
        <p>
          Share your location once and we'll draw your route to the centre here.
        </p>
        <Button
          variant="secondary"
          className="examora-detail-full-action"
          onClick={onShareLocation}
          loading={sharingLocation}
        >
          {sharingLocation ? "Getting your location…" : "Share my location"}
        </Button>
      </div>
    );
  }

  if (status === "error") {
    const message = mapError === "library"
      ? "The map couldn't load just now. The address below still opens in Google Maps."
      : mapError === "geocode"
        ? completed
          ? "We couldn't locate this centre on the map. The address below still opens in Google Maps."
          : "We couldn't locate the centre on the map from its address. The address below still opens in Google Maps."
        : mapError === "unverified"
          ? "We couldn't verify the centre's exact location, so we won't quote a route that might be wrong. The address below opens in Google Maps."
          : "We couldn't draw the driving route just now. The address below still opens in Google Maps.";
    return (
      <div>
        <p className="examora-detail-muted">{message}</p>
        <Button
          variant="secondary"
          className="examora-detail-full-action"
          onClick={() => setAttempt((value) => value + 1)}
        >
          Try drawing the map again
        </Button>
      </div>
    );
  }

  return (
    <div className="examora-route-map" aria-label={`Route to ${centreName}`}>
      {status === "loading" || !route ? (
        <div className="examora-route-map__loading" role="status">
          Drawing your route…
        </div>
      ) : (
        <>
          <div ref={mapElementRef} className="examora-route-map__canvas" />
          <span className="examora-route-map__chip">
            {route.centreOnly ? (
              <>
                <MapPin size={15} aria-hidden="true" />
                {route.approxCity ? "Centre city (approx.)" : "Exam centre"}
              </>
            ) : route.longDistance ? (
              <>
                <TrainFront size={15} aria-hidden="true" />
                {formatDistanceKm(route.km)} km · {formatApproxRoadTime(route.km)} · travel the day before
              </>
            ) : (
              <>
                <Car size={15} aria-hidden="true" />
                {route.approxCity ? "Approx. " : ""}{route.minutes} min · {route.km} km{route.approxCity ? ` · ${route.approxLabel ? `${route.approxLabel} area` : "area pin"}` : ""}{route.staleOrigin ? " · from saved location" : ""}
              </>
            )}
          </span>
        </>
      )}
    </div>
  );
}

export default ExamRouteMap;
