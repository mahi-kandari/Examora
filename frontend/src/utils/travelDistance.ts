import { useEffect, useMemo, useState } from "react";

// @ts-ignore -- plain JS service, no type declarations
import api from "../services/api.js";

/**
 * Distance-aware travel assessment.
 *
 * A same-morning road plan only makes sense when the centre is actually
 * reachable that morning. Beyond LONG_DISTANCE_KM (or a saved travel time
 * over three hours) the plan is long-distance: travel the day before,
 * stay near the centre, report on exam morning. The frontend computes
 * this itself so already-saved exams with fabricated short travel times
 * are corrected on screen even before the backend re-confirms them.
 */

export interface Coordinates {
  lat: number;
  lng: number;
}

export interface TravelExamSource {
  id?: string;
  center_name?: string | null;
  center_address?: string | null;
  center?: string | null;
  center_lat?: number | null;
  center_lng?: number | null;
  lat?: number | null;
  lng?: number | null;
  origin?: string | null;
  travel_minutes?: number | null;
  long_distance?: boolean | null;
  distance_km?: number | null;
}

export type TravelStatus = "checking" | "local" | "long-distance" | "unknown";

export interface TravelAssessment {
  status: TravelStatus;
  /** Straight-line origin→centre distance, rounded, when known. */
  distanceKm: number | null;
  /** Centre city when it can be named (geocode or address), else null. */
  city: string | null;
  origin: Coordinates | null;
  destination: Coordinates | null;
  /** "current" = fresh geolocation this session; "saved" = stored fallback. */
  originSource?: "current" | "saved" | null;
  /** Destination is a locality/city approximation, not the exact centre. */
  approxDestination?: boolean;
}

/** Hard cap on the "checking" state: after this the UI must show the
 * estimated plan instead of hiding departure/slider indefinitely.
 * Geocoding is server-side and sequential (~1 req/sec upstream), so
 * allow it longer; the estimated plan renders meanwhile. */
export const ASSESSMENT_TIMEOUT_MS = 15000;

export const LONG_DISTANCE_KM = 150;
export const LONG_TRAVEL_MINUTES = 180;

export function parseOrigin(value: string | null | undefined): Coordinates | null {
  if (!value) return null;
  const [latText, lngText] = value.split(",");
  const lat = Number(latText);
  const lng = Number(lngText);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

export function readStoredOrigin(savedOrigin?: string | null): Coordinates | null {
  // The device-saved origin is refreshed from current location (below);
  // the copy frozen on an exam record can be from another place entirely,
  // so it is only a last resort.
  try {
    if (localStorage.getItem("examora_location_permission") === "granted") {
      const saved = parseOrigin(localStorage.getItem("examora_user_origin"));
      if (saved) return saved;
    }
  } catch {
    // fall through to exam copy
  }
  return parseOrigin(savedOrigin);
}

export const ORIGIN_EVENT = "examora:origin";
const ORIGIN_SAVED_AT_KEY = "examora_user_origin_saved_at";

export interface OriginResult {
  origin: Coordinates | null;
  source: "current" | "saved" | null;
  /** True when only an old saved origin was available. */
  stale: boolean;
}

let originInFlight: Promise<OriginResult> | null = null;

/**
 * Always-current location. When permission was already granted, fetch a
 * fresh position (maxAge 60s) and update the saved origin; only a denial
 * or timeout falls back to the saved origin, flagged stale so the UI can
 * label it honestly instead of silently routing from somewhere else.
 */
export function refreshCurrentOrigin(savedOrigin?: string | null): Promise<OriginResult> {
  if (originInFlight) return originInFlight;
  const fallback = (): OriginResult => {
    const origin = readStoredOrigin(savedOrigin);
    let stale = true;
    try {
      const at = Number(localStorage.getItem(ORIGIN_SAVED_AT_KEY));
      stale = !Number.isFinite(at) || Date.now() - at > 15 * 60 * 1000;
    } catch { /* stale stays true */ }
    return { origin, source: origin ? "saved" : null, stale: origin ? stale : false };
  };
  const run = async (): Promise<OriginResult> => {
    let granted = false;
    try {
      granted = localStorage.getItem("examora_location_permission") === "granted";
      if (!granted && navigator.permissions?.query) {
        const status = await navigator.permissions.query({ name: "geolocation" as PermissionName });
        granted = status.state === "granted";
      }
    } catch { granted = false; }
    if (!granted || !("geolocation" in navigator)) return fallback();
    return new Promise<OriginResult>((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const origin = { lat: position.coords.latitude, lng: position.coords.longitude };
          try {
            localStorage.setItem("examora_user_origin", `${origin.lat},${origin.lng}`);
            localStorage.setItem("examora_location_permission", "granted");
            localStorage.setItem(ORIGIN_SAVED_AT_KEY, String(Date.now()));
            window.dispatchEvent(new CustomEvent(ORIGIN_EVENT, { detail: origin }));
          } catch { /* storage best-effort */ }
          resolve({ origin, source: "current", stale: false });
        },
        () => resolve(fallback()),
        { timeout: 8000, maximumAge: 60000, enableHighAccuracy: true },
      );
    });
  };
  originInFlight = run().finally(() => { originInFlight = null; });
  return originInFlight;
}

export function haversineKm(a: Coordinates, b: Coordinates): number {
  const earthKm = 6371;
  const toRad = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * earthKm * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function formatDistanceKm(distanceKm: number): string {
  return Math.round(distanceKm).toLocaleString("en-IN");
}

/**
 * Address parts from messy admit-card addresses, comma or not:
 * "HALDUCHAUR HALDWANI UTTARAKHAND;-263142 (Dr: …) Director; NTA"
 * -> locality Halduchaur, city Haldwani, state Uttarakhand, pin 263142.
 */
const INDIAN_STATES = [
  "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh",
  "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jharkhand", "Karnataka",
  "Kerala", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram",
  "Nagaland", "Odisha", "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu",
  "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal",
  "Delhi", "Jammu and Kashmir", "Ladakh", "Puducherry", "Chandigarh",
];

function titleCase(text: string): string {
  return text.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

export interface AddressParts {
  city: string | null;
  state: string | null;
  pin: string | null;
  locality: string | null;
  /** Indian state, "India", or a 6-digit PIN on the card. */
  isIndian: boolean;
}

/** District names students don't use as the city name. */
const CITY_ALIASES: Record<string, string> = {
  "sahibzada ajit singh nagar": "Mohali",
  "sas nagar": "Mohali",
  "bengaluru urban": "Bengaluru",
  "bangalore urban": "Bengaluru",
  "mumbai suburban": "Mumbai",
  "thiruvananthapuram": "Thiruvananthapuram",
};

export function extractAddressParts(address?: string | null): AddressParts {
  const empty: AddressParts = { city: null, state: null, pin: null, locality: null, isIndian: false };
  if (!address) return empty;
  const pin = address.match(/\b(\d{6})\b/)?.[1] ?? null;
  const mentionsIndia = /\bindia\b/i.test(address);
  // Drop parentheticals / sign-off junk ("(Dr: X, ISS) Director; NTA").
  const clean = address
    .replace(/\([^)]*\)/g, " ")
    .replace(/\b(director|principal|registrar|nta|iss)\b.*$/i, " ")
    .replace(/[;\u2013\u2014]/g, ",")
    .replace(/\b\d{6}\b/g, " ")
    .trim();
  const sector = clean.match(/\bsector\s+\d+[a-z]?\b/i)?.[0] ?? null;
  const upper = ` ${clean.toUpperCase().replace(/[^A-Z, ]/g, " ").replace(/\s+/g, " ")} `;
  for (const state of INDIAN_STATES) {
    const match = upper.match(new RegExp(`(^|[ ,])${state.toUpperCase()}([ ,]|$)`));
    if (!match || match.index === undefined) continue;
    const at = match.index;
    const beforeText = upper.slice(0, at).trim();
    const segments = beforeText.split(",").map((x) => x.trim()).filter(Boolean);
    let city: string | null = null;
    let locality: string | null = sector ? titleCase(sector) : null;
    if (segments.length >= 2) {
      // Comma address: the segment before the state is the city /
      // district in full ("Sahibzada Ajit Singh Nagar", not "Nagar").
      const citySegment = segments[segments.length - 1].toLowerCase();
      city = CITY_ALIASES[citySegment] ?? titleCase(citySegment);
      if (!locality) {
        const prev = segments[segments.length - 2];
        if (prev && !/\b(plot|floor|road|street|nagar|area)\b/i.test(prev) && prev.length <= 40) {
          locality = titleCase(prev.toLowerCase());
        }
      }
    } else {
      // No-comma address: "HALDUCHAUR HALDWANI UTTARAKHAND".
      const before = beforeText.replace(/,/g, " ").split(" ").filter(Boolean);
      const cityWord = before[before.length - 1];
      const localityWord = before.length > 1 ? before[before.length - 2] : null;
      city = cityWord ? titleCase(cityWord) : null;
      if (!locality && localityWord && localityWord.length > 2) locality = titleCase(localityWord);
    }
    return { city, state, pin, locality, isIndian: true };
  }
  const segments = clean.split(",").map((x) => x.trim()).filter(Boolean)
    .filter((x) => !/^india$/i.test(x));
  if (segments.length >= 3) {
    const candidate = segments[segments.length - 2];
    if (candidate.length <= 40 && !/\d/.test(candidate)) {
      return {
        city: CITY_ALIASES[candidate.toLowerCase()] ?? titleCase(candidate),
        state: titleCase(segments[segments.length - 1]),
        pin,
        locality: sector ? titleCase(sector) : null,
        isIndian: mentionsIndia || pin !== null,
      };
    }
  }
  return { ...empty, pin, locality: sector ? titleCase(sector) : null, isIndian: mentionsIndia || pin !== null };
}

/** Best-effort city from a postal address (comma or space separated). */
export function cityFromAddress(address?: string | null): string | null {
  return extractAddressParts(address).city;
}

/** Rough intercity road time from straight-line distance: road is
 * ~1.3x the crow-flies line at ~45 km/h average. Labelled approx —
 * there is no live intercity timetable behind this. */
export function approxRoadHours(distanceKm: number): number {
  return (distanceKm * 1.3) / 45;
}

export function formatApproxRoadTime(distanceKm: number): string {
  // Absurd guard: never quote 125 h by road. Beyond ~1,500 km this is
  // a flight journey, and the copy must say so.
  if (distanceKm > 1500 || approxRoadHours(distanceKm) > 48) {
    return "too far for a road journey — plan to fly";
  }
  const hours = approxRoadHours(distanceKm);
  if (hours < 1.5) return "about an hour by road";
  const low = Math.max(1, Math.floor(hours));
  const high = Math.ceil(hours);
  return low === high
    ? `about ${low} h by road (approx.)`
    : `about ${low}–${high} h by road (approx.)`;
}


/**
 * Built-in approximate city pins — last-resort fallback when backend
 * geocoding fails (uvicorn not restarted, auth, timeout, upstream
 * empty) but the card address names a known city. Ivy: "at least
 * show Sahibzada Ajit Singh Nagar or at least Mohali from my
 * location" — never a blank map when the city is known. Quoted only
 * as approx ("Mohali area"), never as the exact centre.
 */
const CITY_FALLBACK_PINS: Record<string, { city: string; lat: number; lng: number }> = {
  "mohali": { city: "Mohali", lat: 30.7046, lng: 76.7179 },
  "sahibzada ajit singh nagar": { city: "Mohali", lat: 30.7046, lng: 76.7179 },
  "sas nagar": { city: "Mohali", lat: 30.7046, lng: 76.7179 },
  "chandigarh": { city: "Chandigarh", lat: 30.7333, lng: 76.7794 },
  "panchkula": { city: "Panchkula", lat: 30.6942, lng: 76.8606 },
  "delhi": { city: "Delhi", lat: 28.6139, lng: 77.2090 },
  "new delhi": { city: "Delhi", lat: 28.6139, lng: 77.2090 },
  "mumbai": { city: "Mumbai", lat: 19.0760, lng: 72.8777 },
  "bengaluru": { city: "Bengaluru", lat: 12.9716, lng: 77.5946 },
  "bangalore": { city: "Bengaluru", lat: 12.9716, lng: 77.5946 },
  "chennai": { city: "Chennai", lat: 13.0827, lng: 80.2707 },
  "hyderabad": { city: "Hyderabad", lat: 17.3850, lng: 78.4867 },
  "pune": { city: "Pune", lat: 18.5204, lng: 73.8567 },
  "jaipur": { city: "Jaipur", lat: 26.9124, lng: 75.7873 },
  "lucknow": { city: "Lucknow", lat: 26.8467, lng: 80.9462 },
  "patna": { city: "Patna", lat: 25.5941, lng: 85.1376 },
  "kolkata": { city: "Kolkata", lat: 22.5726, lng: 88.3639 },
  "ahmedabad": { city: "Ahmedabad", lat: 23.0225, lng: 72.5714 },
  "indore": { city: "Indore", lat: 22.7196, lng: 75.8577 },
  "bhopal": { city: "Bhopal", lat: 23.2599, lng: 77.4126 },
  "haldwani": { city: "Haldwani", lat: 29.2183, lng: 79.5130 },
  "dehradun": { city: "Dehradun", lat: 30.3165, lng: 78.0322 },
  "ludhiana": { city: "Ludhiana", lat: 30.9010, lng: 75.8573 },
  "amritsar": { city: "Amritsar", lat: 31.6340, lng: 74.8723 },
  "jalandhar": { city: "Jalandhar", lat: 31.3260, lng: 75.5762 },
  "patiala": { city: "Patiala", lat: 30.3398, lng: 76.3869 },
  "gurugram": { city: "Gurugram", lat: 28.4595, lng: 77.0266 },
  "gurgaon": { city: "Gurugram", lat: 28.4595, lng: 77.0266 },
  "noida": { city: "Noida", lat: 28.5355, lng: 77.3910 },
  "ghaziabad": { city: "Ghaziabad", lat: 28.6692, lng: 77.4538 },
  "kanpur": { city: "Kanpur", lat: 26.4499, lng: 80.3319 },
  "varanasi": { city: "Varanasi", lat: 25.3176, lng: 82.9739 },
  "agra": { city: "Agra", lat: 27.1767, lng: 78.0081 },
  "nagpur": { city: "Nagpur", lat: 21.1458, lng: 79.0882 },
  "surat": { city: "Surat", lat: 21.1702, lng: 72.8311 },
  "vadodara": { city: "Vadodara", lat: 22.3072, lng: 73.1812 },
  "coimbatore": { city: "Coimbatore", lat: 11.0168, lng: 76.9558 },
  "kochi": { city: "Kochi", lat: 9.9312, lng: 76.2673 },
  "thiruvananthapuram": { city: "Thiruvananthapuram", lat: 8.5241, lng: 76.9366 },
  "guwahati": { city: "Guwahati", lat: 26.1445, lng: 91.7362 },
  "bhubaneswar": { city: "Bhubaneswar", lat: 20.2961, lng: 85.8245 },
  "ranchi": { city: "Ranchi", lat: 23.3441, lng: 85.3096 },
  "raipur": { city: "Raipur", lat: 21.2514, lng: 81.6296 },
  "mysuru": { city: "Mysuru", lat: 12.2958, lng: 76.6394 },
  "mysore": { city: "Mysuru", lat: 12.2958, lng: 76.6394 },
  "visakhapatnam": { city: "Visakhapatnam", lat: 17.6868, lng: 83.2185 },
  "kharar": { city: "Kharar", lat: 30.7463, lng: 76.6477 },
};

/** Approx city pin from the parsed city or a known city named in the
 * address/centre text. Longest key first so "Sahibzada Ajit Singh
 * Nagar" and "New Delhi" beat their substrings. */
export function cityFallbackCentre(
  exam: TravelExamSource,
): GeocodedCentre | null {
  const parts = extractAddressParts(exam.center_address);
  const haystack = ` ${`${exam.center_name || exam.center || ""} ${exam.center_address || ""}`.toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ")} `;
  const keys = Object.keys(CITY_FALLBACK_PINS).sort((a, b) => b.length - a.length);
  const parsedKey = parts.city?.toLowerCase();
  const hit = (parsedKey && CITY_FALLBACK_PINS[parsedKey])
    || keys.map((k) => (haystack.includes(` ${k} `) ? CITY_FALLBACK_PINS[k] : null)).find(Boolean)
    || null;
  if (!hit) return null;
  return {
    lat: hit.lat, lng: hit.lng, city: hit.city,
    precision: "city", approx: true, verified: false, confidence: -50,
  };
}

export interface GeocodedCentre extends Coordinates {
  city: string | null;
  /** "city" when only the centre city resolved, not the named place. */
  precision?: "place" | "city";
  /** Geocode confidence score; place routes require a verified match. */
  confidence?: number;
  /** True only for a named-place match strong enough to quote a route. */
  verified?: boolean;
  /** Locality/city pin agreeing with the card address (e.g. Sector 82,
   * Mohali) when the exact centre is not in OSM. Quote only as approx. */
  approx?: boolean;
}

// v2: v1 cached city-level geocode matches (e.g. "Mohali" the city
// instead of Chandigarh University at Gharuan), so old entries are
// dropped and never read again.
// v3: v2 entries could be missing entirely for messy no-comma
// addresses (Haldwani) because city-level results were filtered out.
// v6: area (suburb/postcode) pins are now accepted as approx and
// locality/PIN queries run in the first batch; v5 entries (and the
// negative results they accompanied) must not mask the fix.
const CENTRE_CACHE_PREFIX = "examora_centre_coords:v6:";

function readCachedCentre(examId: string): GeocodedCentre | null {
  try {
    localStorage.removeItem(`examora_centre_coords:${examId}`);
    localStorage.removeItem(`examora_centre_coords:v2:${examId}`);
    localStorage.removeItem(`examora_centre_coords:v3:${examId}`);
    // v4 could hold a foreign same-name pin (Singapore for a Mohali
    // centre); purge it so it is never re-quoted.
    localStorage.removeItem(`examora_centre_coords:v4:${examId}`);
    localStorage.removeItem(`examora_centre_coords:v5:${examId}`);
    const cached = localStorage.getItem(`${CENTRE_CACHE_PREFIX}${examId}`);
    if (!cached) return null;
    const parsed = JSON.parse(cached) as Partial<GeocodedCentre>;
    if (typeof parsed.lat === "number" && typeof parsed.lng === "number") {
      return {
        lat: parsed.lat,
        lng: parsed.lng,
        city: typeof parsed.city === "string" && parsed.city ? parsed.city : null,
        precision: parsed.precision === "city" ? "city" : "place",
        confidence: typeof parsed.confidence === "number" ? parsed.confidence : undefined,
        verified: parsed.verified === true,
        approx: parsed.approx === true,
      };
    }
  } catch {
    // Cache is best-effort.
  }
  return null;
}

/**
 * Date-sheet centres are typed by hand, often as
 * "Chandigarh University, Gharuan" — name plus locality in one field,
 * with no separate address. Split that so the locality/PIN becomes a
 * verification hint instead of part of the name tokens (which would
 * break exact-name matching and unfairly fail verification).
 */
export function splitCentreName(raw: string): {
  name: string;
  locality: string | null;
  pin: string | null;
} {
  const trimmed = raw.trim();
  const comma = trimmed.indexOf(",");
  if (comma <= 0) return { name: trimmed, locality: null, pin: null };
  const name = trimmed.slice(0, comma).trim();
  const rest = trimmed.slice(comma + 1).trim();
  if (!name || !rest) return { name: trimmed, locality: null, pin: null };
  const pinMatch = rest.match(/\b\d{6}\b/);
  const locality = rest.replace(/\b\d{6}\b/g, "").replace(/[\s,;-]+$/, "").trim();
  return { name, locality: locality || null, pin: pinMatch ? pinMatch[0] : null };
}

interface GeocodeCandidateResult {
  lat?: string | number;
  lon?: string;
  class?: string;
  type?: string;
  name?: string;
  display_name?: string;
  importance?: number;
  approx?: boolean;
  verified?: boolean;
  precision?: string;
  address?: Record<string, string | undefined>;
}

const PLACE_TYPES = new Set([
  "university", "college", "school", "amenity", "building", "office",
  "hospital", "public_building", "townhall", "library", "stadium",
]);
const CITY_LEVEL_TYPES = new Set([
  "city", "town", "state", "county", "state_district", "country",
  "suburb", "neighbourhood", "administrative", "postcode",
]);

function normalise(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Score one geocode candidate for being THE named centre, not the
 * city/state mentioned in its address. Named-place types and a name
 * match win; city-level results are heavily penalised; proximity to
 * the user only breaks ties (far centres are legitimate).
 */
export interface GeocodeHints {
  locality?: string | null;
  city?: string | null;
  pin?: string | null;
  state?: string | null;
  isIndian?: boolean;
}

/** Does a candidate's address agree with the card's PIN/state/locality? */
export function candidateAgrees(
  result: GeocodeCandidateResult,
  hints?: GeocodeHints,
): { pin: boolean; state: boolean; locality: boolean; city: boolean } {
  const display = normalise(result.display_name ?? "");
  const addr = result.address ?? {};
  // Area pins (suburb/postcode) may carry the agreement only in the
  // structured address fields, not the display name — check both.
  const addrText = normalise([
    result.name, addr.suburb, addr.neighbourhood, addr.quarter,
    addr.city_district, addr.city, addr.town, addr.county,
    addr.state_district, addr.state, addr.postcode,
  ].filter(Boolean).join(" "));
  const agreesWith = (hint?: string | null) => Boolean(
    hint && (display.includes(normalise(hint)) || addrText.includes(normalise(hint))),
  );
  return {
    pin: Boolean(hints?.pin && ((result.display_name ?? "").includes(hints.pin) || addr.postcode === hints.pin)),
    state: agreesWith(hints?.state),
    locality: agreesWith(hints?.locality),
    city: agreesWith(hints?.city),
  };
}

/**
 * Hard rejection, before scoring: an Indian card (state/PIN/India)
 * can never resolve to a foreign pin, and a far candidate that agrees
 * with neither the card's PIN nor its state is not this centre —
 * however exact its name. This is the Singapore-for-Mohali guard.
 */
export function isCandidateAcceptable(
  result: GeocodeCandidateResult,
  hints: GeocodeHints | undefined,
  origin: Coordinates | null,
): boolean {
  const lat = Number(result.lat);
  const lng = Number(result.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (!hints?.isIndian) return true;
  const addr = result.address ?? {};
  const countryCode = (addr.country_code ?? "").toLowerCase();
  if (countryCode && countryCode !== "in") return false;
  if (addr.country && normalise(addr.country) !== "india") return false;
  const agrees = candidateAgrees(result, hints);
  if (origin && (hints.pin || hints.state)) {
    const km = haversineKm(origin, { lat, lng });
    if (km > 500 && !agrees.pin && !agrees.state) return false;
  }
  return true;
}

export function scoreGeocodeCandidate(
  result: GeocodeCandidateResult,
  centreName: string,
  origin: Coordinates | null,
  hints?: GeocodeHints,
): number {
  const lat = Number(result.lat);
  const lng = Number(result.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return -Infinity;
  let score = (result.importance ?? 0) * 5;

  const nameTokens = normalise(centreName).split(" ").filter((t) => t.length > 2);
  const haystack = normalise(`${result.name ?? ""} ${result.display_name ?? ""}`);
  const matched = nameTokens.filter((token) => haystack.includes(token)).length;
  const nameMatch = nameTokens.length > 0 && matched === nameTokens.length;
  if (nameMatch) score += 50;
  else if (matched > 0) score += 15 * (matched / nameTokens.length);
  if (result.name && normalise(result.name) === normalise(centreName)) score += 40;
  // Address agreement: the real campus address contains the locality
  // (Gharuan) and PIN from the admit card; a same-name office elsewhere
  // does not. These outweigh a bare exact-name match.
  const display = normalise(result.display_name ?? "");
  if (hints?.locality && display.includes(normalise(hints.locality))) score += 35;
  if (hints?.pin && (result.display_name ?? "").includes(hints.pin)) score += 35;
  if (hints?.city && display.includes(normalise(hints.city))) score += 5;
  if (hints?.state && display.includes(normalise(hints.state))) score += 20;
  if (hints?.isIndian && (result.address?.country_code ?? "").toLowerCase() === "in") score += 15;

  const type = result.type ?? "";
  const cls = result.class ?? "";
  if (PLACE_TYPES.has(type) || cls === "amenity" || cls === "building") score += 30;
  else if (cls === "leisure" || cls === "tourism" || cls === "office") score += 10;

  if (CITY_LEVEL_TYPES.has(type) || cls === "boundary") {
    score -= nameMatch ? 20 : 80;
  } else if (cls === "place" && !nameMatch) {
    score -= 40;
  }

  if (origin) {
    // Strong proximity: between two same-name places, the nearer
    // plausible candidate must win decisively.
    const km = haversineKm(origin, { lat, lng });
    if (km < 5) score += 35;
    else if (km < 10) score += 30;
    else if (km < 20) score += 18;
    else if (km < 50) score += 8;
    else if (km > LONG_DISTANCE_KM) score -= 5;
  }
  return score;
}

/**
 * Geocode the centre via the backend POST /geocode. Browsers calling
 * the upstream geocoder directly get CORS/fair-use blocked (parallel
 * queries, no identifying User-Agent), which left the map blank; the
 * server runs the lookup sequentially with caching instead. Ranked
 * candidates are returned so the route map can fall through to the
 * next pin if a route looks implausible. The best result is cached
 * per exam and shared by every screen.
 */
const geocodeInFlight = new Map<string, Promise<GeocodedCentre[]>>();

// Negative cache: a centre that resolved to nothing is not re-queried
// with a backend geocode call on every screen mount for 10 minutes.
// The map's explicit retry bypasses it via { force: true }.
// v2: v1 negative entries were written when locality/PIN queries
// could time out before running (Tejas); they must not block retry.
const NEGATIVE_CACHE_PREFIX = "examora_centre_negative:v3:";
const NEGATIVE_CACHE_MS = 10 * 60 * 1000;
function negativeCacheKey(exam: TravelExamSource): string {
  const raw = `${exam.center_name || exam.center || ""}|${exam.center_address || ""}`;
  let hash = 0;
  for (let i = 0; i < raw.length; i += 1) hash = (hash * 31 + raw.charCodeAt(i)) | 0;
  return `${NEGATIVE_CACHE_PREFIX}${exam.id || "unknown"}:${hash}`;
}
function readNegativeCache(exam: TravelExamSource): boolean {
  try {
    const at = Number(localStorage.getItem(negativeCacheKey(exam)));
    return Number.isFinite(at) && Date.now() - at < NEGATIVE_CACHE_MS;
  } catch { return false; }
}
function writeNegativeCache(exam: TravelExamSource): void {
  try { localStorage.setItem(negativeCacheKey(exam), String(Date.now())); } catch { /* best-effort */ }
}

export function geocodeCentreCandidates(
  exam: TravelExamSource,
  origin?: Coordinates | null,
  options?: { force?: boolean },
): Promise<GeocodedCentre[]> {
  const examId = exam.id || "unknown";
  const flightKey = `${examId}|${origin ? `${origin.lat.toFixed(3)},${origin.lng.toFixed(3)}` : ""}`;
  const existing = geocodeInFlight.get(flightKey);
  if (existing && !options?.force) return existing;
  const promise = geocodeCentreCandidatesOnce(exam, origin ?? null, options?.force === true).finally(() => {
    if (geocodeInFlight.get(flightKey) === promise) geocodeInFlight.delete(flightKey);
  });
  geocodeInFlight.set(flightKey, promise);
  return promise;
}

export async function geocodeCentre(
  exam: TravelExamSource,
  origin?: Coordinates | null,
): Promise<GeocodedCentre | null> {
  const candidates = await geocodeCentreCandidates(exam, origin);
  return candidates[0] ?? null;
}

async function geocodeCentreCandidatesOnce(
  exam: TravelExamSource,
  origin: Coordinates | null,
  force = false,
): Promise<GeocodedCentre[]> {
  const examId = exam.id || "unknown";
  const cached = readCachedCentre(examId);
  if (cached) {
    return [{ ...cached, city: cached.city || cityFromAddress(exam.center_address) }];
  }
  if (!force && readNegativeCache(exam)) {
    const fallback = cityFallbackCentre(exam);
    return fallback ? [fallback] : [];
  }

  const rawCentre = exam.center_name?.trim() || exam.center?.trim() || "";
  const address = exam.center_address?.trim() || "";
  const split = address && address !== rawCentre
    ? { name: rawCentre, locality: null, pin: null }
    : splitCentreName(rawCentre);
  const centreName = split.name;
  const parts = extractAddressParts(address && address !== rawCentre ? address : null);
  const hints: GeocodeHints = {
    locality: parts.locality || split.locality,
    city: parts.city,
    pin: parts.pin || split.pin,
    state: parts.state,
    isIndian: parts.isIndian || split.pin !== null,
  };
  const scored: Array<{ centre: GeocodedCentre; score: number }> = [];
  const byKey = new Map<string, number>();

  const processResults = (results: GeocodeCandidateResult[]) => {
    for (const result of results) {
      if (!isCandidateAcceptable(result, hints, origin)) continue;
      const lat = Number(result.lat);
      const lng = Number(result.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
      const city =
        result.address?.city
        || result.address?.town
        || result.address?.state_district
        || cityFromAddress(exam.center_address);
      const score = scoreGeocodeCandidate(result, centreName, origin, hints);
      const nameTokens = normalise(centreName).split(" ").filter((t) => t.length > 2);
      const haystack = normalise(`${result.name ?? ""} ${result.display_name ?? ""}`);
      const nameMatch = nameTokens.length > 0
        && nameTokens.every((token) => haystack.includes(token));
      const agrees = candidateAgrees(result, hints);
      const cityLevel = CITY_LEVEL_TYPES.has(result.type ?? "")
        || result.class === "boundary"
        || (result.class === "place" && !nameMatch);
      const entry = {
        centre: {
          lat, lng, city: city || null,
          precision: (cityLevel ? "city" : "place") as "city" | "place",
          confidence: score,
          // A route may only be quoted as exact for a verified named
          // place. When the card gives a locality/PIN, the pin's
          // address must agree with one of them. Name-only centres
          // verify on name + type + proximity at a lower bar.
          verified: nameMatch && (() => {
            if (!hints.locality && !hints.pin && !hints.state) return score >= 75;
            return score >= 90 && (agrees.pin || agrees.state || agrees.locality);
          })(),
          // Locality/city approximation: exact centre not in OSM
          // (Tejas, Sector 82 Mohali) but the pin agrees with the
          // card's locality/PIN. Usable for an approx distance/route,
          // labelled approx — never as the exact centre. Previously
          // such pins scored above the city-fallback cutoff and were
          // discarded, leaving no plan at all.
          // Suburb/postcode area pins (Sector 82 suburb, 140306
          // postcode) are accepted as approx when they agree with
          // the card's locality or PIN plus its state/PIN — the
          // centre name need not match, the area is the point.
          approx: result.approx === true || (!nameMatch && cityLevel && (
            ((agrees.locality || agrees.pin) && (agrees.state || agrees.pin))
            || score <= -40
          )),
        },
        score,
      };
      const existingIndex = byKey.get(key);
      if (existingIndex !== undefined) {
        if (score > scored[existingIndex].score) scored[existingIndex] = entry;
      } else {
        byKey.set(key, scored.length);
        scored.push(entry);
      }
    }
  };
  // One authenticated backend call; the server throttles upstream
  // queries and caches. If the backend is down this throws and the
  // caller falls back to the estimated plan / honest map error —
  // never a direct browser call to the upstream geocoder.
  let candidates: GeocodeCandidateResult[] = [];
  try {
    const response = await api.post(
      "/geocode",
      {
        centre_name: rawCentre,
        centre_address: address,
        origin: origin ? { lat: origin.lat, lng: origin.lng } : null,
      },
      { timeout: 20000 },
    );
    candidates = (response?.data?.candidates ?? []) as GeocodeCandidateResult[];
  } catch (cause) {
    // Backend down / not restarted (404) / auth / timeout: fall
    // through to the built-in city pin below instead of a blank map.
    const status = (cause as { response?: { status?: number } })?.response?.status;
    console.warn("Examora geocode backend unavailable:", status ?? cause);
  }
  processResults(candidates);
  if (!candidates.length) {
    console.warn("Examora geocode returned no candidates for:", rawCentre, address);
  }

  scored.sort((a, b) => b.score - a.score);
  // Named places first. If only city-level results resolved (the
  // Haldwani case: institution not in OSM, city is), accept the best
  // city pin as an approximate centre rather than no map at all —
  // distance/long-distance decisions are still correct at city level.
  // Long-distance may only be quoted from a verified pin or an
  // Indian city-level match. An unverified same-name place (the
  // Singapore match) must never drive the assessment.
  const verifiedPlaces = scored.filter((entry) => entry.centre.verified);
  const approxFallback = scored.filter(
    (entry) => entry.centre.approx
      || (entry.centre.precision === "city" && entry.score <= -40),
  );
  // Verified first, approx area pins after: the route map can fall
  // through to an approx pin if a verified route looks implausible.
  const ranked = [...verifiedPlaces, ...approxFallback]
    .map((entry) => entry.centre);
  if (!ranked.length) {
    // Never blank when the city is known: approx city pin (Mohali
    // for Sahibzada Ajit Singh Nagar) so the map routes to the area.
    const fallback = cityFallbackCentre(exam);
    if (fallback) {
      console.warn("Examora geocode using built-in city pin:", fallback.city);
      return [fallback];
    }
    writeNegativeCache(exam);
  }
  // Only cache a verified place or a city-level approximation; an
  // unverified pin must never be frozen and re-quoted next visit.
  const best = ranked[0];
  if (best && (best.verified || best.precision === "city" || best.approx)) {
    try {
      localStorage.setItem(`${CENTRE_CACHE_PREFIX}${examId}`, JSON.stringify(best));
    } catch {
      // Ignore storage failures; the assessment still works this time.
    }
  }
  return ranked;
}

function storedCentreCoords(exam: TravelExamSource): Coordinates | null {
  const lat = exam.center_lat ?? exam.lat;
  const lng = exam.center_lng ?? exam.lng;
  return typeof lat === "number" && Number.isFinite(lat)
    && typeof lng === "number" && Number.isFinite(lng)
    ? { lat, lng }
    : null;
}

function assess(
  exam: TravelExamSource,
  origin: Coordinates | null,
  destination: (Coordinates & { approx?: boolean; precision?: string; verified?: boolean }) | null,
  city: string | null,
): TravelAssessment {
  const approxDestination = Boolean(destination && !destination.verified
    && (destination.approx || destination.precision === "city"));
  const savedDistance =
    typeof exam.distance_km === "number" && Number.isFinite(exam.distance_km)
      ? exam.distance_km
      : null;
  const distanceKm = origin && destination
    ? haversineKm(origin, destination)
    : savedDistance;
  const savedTravelTooLong =
    typeof exam.travel_minutes === "number"
    && Number.isFinite(exam.travel_minutes)
    && exam.travel_minutes > LONG_TRAVEL_MINUTES;

  // A measured origin→destination distance is the truth; saved
  // long_distance/distance flags may come from an earlier wrong pin
  // (Singapore) and must not override a verified local centre.
  const measured = origin !== null && destination !== null && distanceKm !== null;
  if (
    (measured && distanceKm !== null && distanceKm > LONG_DISTANCE_KM)
    || (!measured && (exam.long_distance === true || savedTravelTooLong
      || (distanceKm !== null && distanceKm > LONG_DISTANCE_KM)))
  ) {
    return {
      status: "long-distance",
      distanceKm: distanceKm === null ? null : Math.round(distanceKm),
      city,
      origin,
      destination,
      approxDestination,
    };
  }
  if (distanceKm !== null) {
    return {
      status: "local",
      distanceKm: Math.round(distanceKm),
      city,
      origin,
      destination,
      approxDestination,
    };
  }
  return { status: "unknown", distanceKm: null, city, origin, destination, approxDestination };
}

function initialAssessment(exam: TravelExamSource | null | undefined): TravelAssessment {
  if (!exam) {
    return { status: "unknown", distanceKm: null, city: null, origin: null, destination: null };
  }
  const origin = readStoredOrigin(exam.origin);
  const city = cityFromAddress(exam.center_address);
  const destination = storedCentreCoords(exam)
    || (exam.id ? readCachedCentre(exam.id) : null);
  if (destination) {
    const cachedCity = "city" in destination ? destination.city : null;
    return assess(exam, origin, destination, cachedCity || city);
  }
  if (exam.long_distance === true || (exam.travel_minutes ?? 0) > LONG_TRAVEL_MINUTES) {
    return assess(exam, origin, null, city);
  }
  // Origin known and a centre address exists: distance is checkable, so
  // hold the departure plan until the geocode lands instead of flashing
  // a same-day plan that may be impossible.
  if (origin && (exam.center_address || exam.center_name || exam.center)) {
    return { status: "checking", distanceKm: null, city, origin, destination: null };
  }
  return assess(exam, origin, null, city);
}

/**
 * Distance assessment for one exam. Synchronous when coordinates are
 * stored/cached; otherwise one cached backend geocode lookup. Re-runs when the
 * exam or its origin changes (e.g. after sharing location).
 */
export function useTravelAssessment(
  exam: TravelExamSource | null | undefined,
): TravelAssessment {
  const examKey = exam
    ? [
        exam.id || "",
        exam.origin || "",
        exam.center_address || "",
        exam.center_name || exam.center || "",
        exam.center_lat ?? exam.lat ?? "",
        exam.center_lng ?? exam.lng ?? "",
        exam.long_distance ? "1" : "0",
        exam.distance_km ?? "",
        exam.travel_minutes ?? "",
      ].join("|")
    : "";
  const [assessment, setAssessment] = useState<TravelAssessment>(() =>
    initialAssessment(exam),
  );

  const examSnapshot = useMemo(() => exam, [examKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const initial = initialAssessment(examSnapshot);
    setAssessment(initial);
    if (!examSnapshot) return;
    let cancelled = false;
    // REGRESSION GUARD: "checking" must never be indefinite. At 8s the
    // assessment falls back to "unknown" and Chronos renders the
    // estimated departure/slider; a late geocode may still upgrade it
    // to local/long-distance afterwards.
    const checkingTimeout = window.setTimeout(() => {
      if (cancelled) return;
      setAssessment((current) => current.status === "checking"
        ? { ...current, status: "unknown" }
        : current);
    }, ASSESSMENT_TIMEOUT_MS);
    // Always-current location: refresh first (when already granted),
    // then assess/geocode from where the user actually is now.
    void (async () => {
      const { origin: freshOrigin, source } = await refreshCurrentOrigin(examSnapshot.origin);
      if (cancelled) return;
      const origin = freshOrigin ?? initial.origin;
      const withSource = (a: TravelAssessment): TravelAssessment =>
        ({ ...a, origin, originSource: source ?? (origin ? "saved" : null) });
      const destination = storedCentreCoords(examSnapshot)
        || (examSnapshot.id ? readCachedCentre(examSnapshot.id) : null);
      if (destination && origin) {
        setAssessment(withSource(assess(examSnapshot, origin, destination,
          ("city" in destination ? destination.city : null) || initial.city)));
        return;
      }
      if (!origin || !(examSnapshot.center_address || examSnapshot.center_name || examSnapshot.center)) {
        setAssessment(withSource(assess(examSnapshot, origin, null, initial.city)));
        return;
      }
      setAssessment({ status: "checking", distanceKm: null, city: initial.city, origin, destination: null, originSource: source });
      const centre = await Promise.race([
        geocodeCentre(examSnapshot, origin).catch(() => null),
        new Promise<null>((resolve) => window.setTimeout(() => resolve(null), ASSESSMENT_TIMEOUT_MS)),
      ]);
      if (cancelled) return;
      setAssessment(centre
        ? withSource(assess(examSnapshot, origin, centre, centre.city || initial.city))
        : { status: "unknown", distanceKm: null, city: initial.city, origin, destination: null, originSource: source });
    })();
    return () => { cancelled = true; window.clearTimeout(checkingTimeout); };
  }, [examSnapshot]);

  return assessment;
}

/** Plain-language long-distance summary shared by every screen. */
export function longDistanceMessage(assessment: TravelAssessment): string {
  const where = assessment.city ? ` in ${assessment.city}` : "";
  const distance = assessment.distanceKm !== null
    ? `about ${formatDistanceKm(assessment.distanceKm)} km away${where}`
    : `far away${where}`;
  const reach = assessment.city ? `reach ${assessment.city}` : "reach the centre city";
  if (assessment.distanceKm !== null && assessment.distanceKm > 1500) {
    return `Your centre is ${distance}. This is a flight journey, not a road trip — plan to fly to ${assessment.city ?? "the centre city"} the day before and stay near the centre the night before your exam.`;
  }
  const road = assessment.distanceKm !== null
    ? ` The road journey alone is ${formatApproxRoadTime(assessment.distanceKm)}.`
    : "";
  return `Your centre is ${distance}.${road} Same-day road travel won't work — plan to ${reach} the day before, by flight or train, and stay near the centre the night before your exam.`;
}
