import hashlib
import json
import math
import re
import os
import threading
import time
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

import requests


BACKEND_DIR = Path(__file__).resolve().parent
# Most containers have a read-only application directory. Set
# CHRONOS_CACHE_PATH=/tmp/examora-eta_cache.json (or a mounted volume) there.
CACHE_PATH = Path(os.getenv("CHRONOS_CACHE_PATH", str(BACKEND_DIR / "eta_cache.json")))
GOOGLE_MAPS_API_URL = "https://maps.googleapis.com/maps/api/directions/json"
GEOCODE_CACHE_PATH = Path(os.getenv("GEOCODE_CACHE_PATH", str(BACKEND_DIR / "geocode_cache.json")))
_geocode_cache_lock = threading.Lock()
_geocode_cache: dict[str, Any] | None = None
_nominatim_lock = threading.Lock()
_nominatim_last_request = 0.0


def _parse_exam_date(exam_date_str: Any) -> datetime:
    if isinstance(exam_date_str, datetime):
        return exam_date_str

    if hasattr(exam_date_str, "year") and hasattr(exam_date_str, "month") and hasattr(exam_date_str, "day"):
        return datetime(exam_date_str.year, exam_date_str.month, exam_date_str.day)

    if not isinstance(exam_date_str, str):
        raise ValueError("exam_date_str must be a string or datetime-like value")

    for date_format in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%B %d, %Y"):
        try:
            return datetime.strptime(exam_date_str.strip(), date_format)
        except ValueError:
            continue

    return datetime.fromisoformat(exam_date_str.strip())


def _parse_time_on_exam_date(exam_date: datetime, time_str: str) -> datetime:
    time_text = time_str.strip().upper()
    for time_format in ("%I:%M %p", "%I:%M%p", "%H:%M"):
        try:
            parsed_time = datetime.strptime(time_text, time_format)
            return exam_date.replace(hour=parsed_time.hour, minute=parsed_time.minute, second=0, microsecond=0)
        except ValueError:
            continue
    raise ValueError(f"Unable to parse time value: {time_str}")


def _format_time(value: datetime) -> str:
    return value.strftime("%I:%M %p")


def _load_cache() -> dict[str, Any]:
    if not CACHE_PATH.exists():
        return {}

    try:
        with CACHE_PATH.open("r", encoding="utf-8") as cache_file:
            cache_data = json.load(cache_file)
        return cache_data if isinstance(cache_data, dict) else {}
    except (json.JSONDecodeError, OSError):
        return {}


def _save_cache(cache_data: dict[str, Any]) -> None:
    CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
    with CACHE_PATH.open("w", encoding="utf-8") as cache_file:
        json.dump(cache_data, cache_file, indent=2)


def _cache_key(
    origin: str,
    destination: str,
    reporting_time_str: str,
    exam_date_str: Any,
) -> str:
    """Keep ETA samples isolated by route and exam time."""
    return json.dumps(
        {
            "origin": origin,
            "destination": destination,
            "reporting_time": reporting_time_str,
            "exam_date": str(exam_date_str),
        },
        sort_keys=True,
        separators=(",", ":"),
    )


def get_travel_time_minutes(origin: str, destination: str, departure_datetime: datetime) -> float | None:
    api_key = os.getenv("GOOGLE_MAPS_API_KEY")
    if not api_key:
        raise RuntimeError("GOOGLE_MAPS_API_KEY is not configured")

    response = requests.get(
        GOOGLE_MAPS_API_URL,
        params={
            "origin": origin,
            "destination": destination,
            "departure_time": int(departure_datetime.timestamp()),
            "traffic_model": "best_guess",
            "key": api_key,
        },
        timeout=20,
    )
    response.raise_for_status()
    payload = response.json()

    routes = payload.get("routes") or []
    if not routes:
        return None

    legs = routes[0].get("legs") or []
    if not legs:
        return None

    duration_in_traffic = legs[0].get("duration_in_traffic") or legs[0].get("duration")
    if not duration_in_traffic:
        return None

    return round(duration_in_traffic["value"] / 60, 2)


def precompute_eta_cache(
    origin: str,
    destination: str,
    reporting_time_str: str,
    exam_date_str: Any,
) -> dict[str, float | None]:
    exam_date = _parse_exam_date(exam_date_str)
    reporting_time = _parse_time_on_exam_date(exam_date, reporting_time_str)
    current_departure = max(
        reporting_time - timedelta(hours=3),
        exam_date.replace(hour=5, minute=0, second=0, microsecond=0),
    )

    cache: dict[str, float | None] = {}
    while current_departure <= reporting_time:
        time_key = _format_time(current_departure)
        try:
            cache[time_key] = get_travel_time_minutes(origin, destination, current_departure)
        except Exception:
            cache[time_key] = None
        current_departure += timedelta(minutes=15)

    all_cached_routes = _load_cache()
    all_cached_routes[_cache_key(origin, destination, reporting_time_str, exam_date_str)] = cache
    _save_cache(all_cached_routes)
    return cache


COMFORT_BUFFER_MINUTES = 25


def travel_allowance_minutes(drive_minutes: float) -> int:
    """Traffic allowance on top of a drive: max(5, 25% of the drive)."""
    return max(5, round(drive_minutes * 0.25))


def planned_travel_minutes(drive_minutes: float) -> int:
    """Travel time a plan budgets: drive (rounded up) + allowance."""
    drive = math.ceil(drive_minutes)
    return drive + travel_allowance_minutes(drive)


def distance_based_planned_travel_minutes(distance_km: float | None) -> int | None:
    """Planned travel from straight-line distance, or None if unknown.

    Drive estimate is distance at 30 km/h; the allowance and the
    25-minute comfort buffer are added by callers/the plan, never
    baked into a fixed 30-40 minute guess. A centre 7 km away plans
    ~19 min travel, not 35.
    """
    if distance_km is None or distance_km <= 0:
        return None
    drive_minutes = distance_km / 30 * 60
    return planned_travel_minutes(drive_minutes)


def calculate_safe_departure_simple(
    reporting_time_str: str,
    exam_date_str: Any,
    buffer_minutes: int = 45,
    distance_km: float | None = None,
) -> tuple[str, str]:
    """Free (no external API) safe-departure estimate.

    When the origin-to-centre distance is known, travel is derived
    from it (30 km/h + allowance) and departure leaves a 25-minute
    comfort buffer before reporting:
    ``departure = reporting - planned_travel - 25``.

    Without a distance it falls back to leaving ``buffer_minutes``
    before reporting, assuming the trip consumes whatever remains
    after a ~30 minute arrival cushion. Returns
    ``(safe_departure_time, predicted_arrival_time)`` as
    ``'%I:%M %p'`` strings.
    """
    exam_date = _parse_exam_date(exam_date_str)
    reporting_time = _parse_time_on_exam_date(exam_date, reporting_time_str)
    planned_travel = distance_based_planned_travel_minutes(distance_km)
    if planned_travel is not None:
        safe_departure = reporting_time - timedelta(
            minutes=planned_travel + COMFORT_BUFFER_MINUTES
        )
        predicted_arrival = safe_departure + timedelta(minutes=planned_travel)
        return _format_time(safe_departure), _format_time(predicted_arrival)
    safe_departure = reporting_time - timedelta(minutes=buffer_minutes)
    assumed_travel = max(buffer_minutes - 30, 5)
    predicted_arrival = safe_departure + timedelta(minutes=assumed_travel)
    return _format_time(safe_departure), _format_time(predicted_arrival)


def calculate_safe_departure(
    origin: str,
    destination: str,
    reporting_time_str: str,
    exam_date_str: Any,
    buffer_minutes: int = 30,
) -> tuple[str, str]:
    exam_date = _parse_exam_date(exam_date_str)
    reporting_time = _parse_time_on_exam_date(exam_date, reporting_time_str)
    target_arrival = reporting_time - timedelta(minutes=buffer_minutes)

    cached_routes = _load_cache()
    cache = cached_routes.get(
        _cache_key(origin, destination, reporting_time_str, exam_date_str),
        {},
    )
    if not cache:
        cache = precompute_eta_cache(origin, destination, reporting_time_str, exam_date_str)

    sorted_departure_times = sorted(
        cache.keys(),
        key=lambda time_str: datetime.strptime(time_str, "%I:%M %p"),
    )

    safe_departure_time = None
    predicted_arrival_time = None

    for departure_time_str in reversed(sorted_departure_times):
        travel_minutes = cache.get(departure_time_str)
        if travel_minutes is None:
            continue

        departure_time = _parse_time_on_exam_date(exam_date, departure_time_str)
        arrival_time = departure_time + timedelta(minutes=float(travel_minutes))

        if arrival_time <= target_arrival:
            safe_departure_time = departure_time
            predicted_arrival_time = arrival_time
            break

    if safe_departure_time is None:
        safe_departure_time = reporting_time - timedelta(hours=1)
        travel_minutes = cache.get(_format_time(safe_departure_time))
        if travel_minutes is not None:
            predicted_arrival_time = safe_departure_time + timedelta(minutes=float(travel_minutes))
        else:
            predicted_arrival_time = target_arrival

    return _format_time(safe_departure_time), _format_time(predicted_arrival_time)


LONG_DISTANCE_KM = 150
LONG_TRAVEL_MINUTES = 180


def parse_coordinates(value: Any) -> tuple[float, float] | None:
    """Parse a "lat,lng" string into (lat, lng), or None."""
    if not isinstance(value, str):
        return None
    parts = value.split(",")
    if len(parts) != 2:
        return None
    try:
        lat, lng = float(parts[0].strip()), float(parts[1].strip())
    except ValueError:
        return None
    if abs(lat) > 90 or abs(lng) > 180:
        return None
    return lat, lng


def haversine_km(a: tuple[float, float], b: tuple[float, float]) -> float:
    earth_km = 6371.0
    lat1, lng1 = math.radians(a[0]), math.radians(a[1])
    lat2, lng2 = math.radians(b[0]), math.radians(b[1])
    h = (
        math.sin((lat2 - lat1) / 2) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin((lng2 - lng1) / 2) ** 2
    )
    return 2 * earth_km * math.asin(min(1.0, math.sqrt(h)))


_PLACE_TYPES = {
    "university", "college", "school", "amenity", "building", "office",
    "hospital", "public_building", "townhall", "library", "stadium",
}
_CITY_LEVEL_TYPES = {
    "city", "town", "state", "county", "state_district", "country",
    "suburb", "neighbourhood", "administrative", "postcode",
}


def _score_geocode_candidate(
    result: dict[str, Any],
    centre_name: str,
    origin: tuple[float, float] | None,
    hints: dict[str, str | None] | None = None,
) -> float:
    """Named place beats the city named inside its address.

    Mirrors the frontend scorer in travelDistance.ts: name match and
    place types score up, city/state-level results score heavily down,
    proximity to the user only breaks ties.
    """
    try:
        lat, lng = float(result["lat"]), float(result["lon"])
    except (KeyError, TypeError, ValueError):
        return float("-inf")
    score = float(result.get("importance") or 0) * 5
    tokens = [t for t in re.split(r"[^a-z0-9]+", centre_name.lower()) if len(t) > 2]
    haystack = f"{result.get('name') or ''} {result.get('display_name') or ''}".lower()
    matched = sum(1 for token in tokens if token in haystack)
    name_match = bool(tokens) and matched == len(tokens)
    if name_match:
        score += 50
    elif matched:
        score += 15 * matched / len(tokens)
    if (result.get("name") or "").strip().lower() == centre_name.strip().lower():
        score += 40
    # Address agreement (locality/PIN from the admit card) outweighs a
    # bare exact-name match elsewhere — the Chandigarh University,
    # Gharuan vs same-name-place-south-of-Mohali lesson.
    display = (result.get("display_name") or "").lower()
    if hints:
        if hints.get("locality") and hints["locality"].lower() in display:
            score += 35
        if hints.get("pin") and hints["pin"] in (result.get("display_name") or ""):
            score += 35
        if hints.get("city") and hints["city"].lower() in display:
            score += 5
        if hints.get("state") and hints["state"].lower() in display:
            score += 20
        if hints.get("is_indian") and ((result.get("address") or {}).get("country_code") or "").lower() == "in":
            score += 15
    result_type = result.get("type") or ""
    result_class = result.get("class") or ""
    if result_type in _PLACE_TYPES or result_class in ("amenity", "building"):
        score += 30
    elif result_class in ("leisure", "tourism", "office"):
        score += 10
    if result_type in _CITY_LEVEL_TYPES or result_class == "boundary":
        score -= 20 if name_match else 80
    elif result_class == "place" and not name_match:
        score -= 40
    if origin is not None:
        km = haversine_km(origin, (lat, lng))
        if km < 5:
            score += 35
        elif km < 10:
            score += 30
        elif km < 20:
            score += 18
        elif km < 50:
            score += 8
        elif km > LONG_DISTANCE_KM:
            score -= 5
    return score


_INDIAN_STATES = [
    "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh",
    "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jharkhand", "Karnataka",
    "Kerala", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram",
    "Nagaland", "Odisha", "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu",
    "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal",
    "Delhi", "Jammu and Kashmir", "Ladakh", "Puducherry", "Chandigarh",
]


_CITY_ALIASES = {
    "sahibzada ajit singh nagar": "Mohali",
    "sas nagar": "Mohali",
    "bengaluru urban": "Bengaluru",
    "bangalore urban": "Bengaluru",
    "mumbai suburban": "Mumbai",
}


def _address_parts(address: str) -> dict[str, Any]:
    """City/state/PIN/locality/is_indian from messy admit-card addresses.
    Comma form keeps the full district segment ("Sahibzada Ajit Singh
    Nagar" -> Mohali, not "Nagar"); no-comma Haldwani form still works.
    Mirrors frontend extractAddressParts."""
    pin_match = re.search(r"\b(\d{6})\b", address)
    pin = pin_match.group(1) if pin_match else None
    mentions_india = bool(re.search(r"\bindia\b", address, flags=re.I))
    clean = re.sub(r"\([^)]*\)", " ", address)
    clean = re.sub(r"\b(director|principal|registrar|nta|iss)\b.*$", " ", clean, flags=re.I)
    clean = re.sub(r"[;\u2013\u2014]", ",", clean)
    clean = re.sub(r"\b\d{6}\b", " ", clean)
    sector_match = re.search(r"\bsector\s+\d+[a-z]?\b", clean, flags=re.I)
    sector = sector_match.group(0).title() if sector_match else None
    upper = " " + re.sub(r"\s+", " ", re.sub(r"[^A-Z, ]", " ", clean.upper())) + " "
    for state in _INDIAN_STATES:
        match = re.search(rf"(^|[ ,]){re.escape(state.upper())}([ ,]|$)", upper)
        if not match:
            continue
        at = match.start()
        before_text = upper[:at].strip()
        segments = [x.strip() for x in before_text.split(",") if x.strip()]
        locality = sector
        if len(segments) >= 2:
            city_segment = segments[-1].lower()
            city = _CITY_ALIASES.get(city_segment, city_segment.title())
            if not locality:
                prev = segments[-2]
                if prev and len(prev) <= 40 and not re.search(r"\b(plot|floor|road|street|nagar|area)\b", prev, flags=re.I):
                    locality = prev.title()
        else:
            before = before_text.replace(",", " ").split()
            city = before[-1].title() if before else None
            if not locality and len(before) > 1 and len(before[-2]) > 2:
                locality = before[-2].title()
        return {"city": city, "state": state, "pin": pin,
                "locality": locality, "is_indian": True}
    return {"city": None, "state": None, "pin": pin, "locality": sector,
            "is_indian": mentions_india or pin is not None}


def _candidate_agrees(result: dict[str, Any], hints: dict[str, Any]) -> dict[str, bool]:
    display = (result.get("display_name") or "").lower()
    addr = result.get("address") or {}
    # Area pins (suburb/postcode) may carry agreement only in the
    # structured address fields, not the display name — check both.
    addr_text = " ".join(str(addr.get(k) or "") for k in (
        "suburb", "neighbourhood", "quarter", "city_district", "city",
        "town", "county", "state_district", "state", "postcode",
    )).lower()
    addr_text = f"{(result.get('name') or '').lower()} {addr_text}"

    def agrees_with(hint: Any) -> bool:
        return bool(hint and (str(hint).lower() in display or str(hint).lower() in addr_text))

    return {
        "pin": bool(hints.get("pin") and (hints["pin"] in (result.get("display_name") or "") or addr.get("postcode") == hints["pin"])),
        "state": agrees_with(hints.get("state")),
        "locality": agrees_with(hints.get("locality")),
        "city": agrees_with(hints.get("city")),
    }


def _is_candidate_acceptable(
    result: dict[str, Any],
    hints: dict[str, Any],
    origin: tuple[float, float] | None,
) -> bool:
    """Indian card -> never a foreign pin; far + no PIN/state agreement
    -> reject outright (Singapore-for-Mohali guard). Mirrors frontend."""
    try:
        lat, lng = float(result["lat"]), float(result["lon"])
    except (KeyError, TypeError, ValueError):
        return False
    if not hints.get("is_indian"):
        return True
    addr = result.get("address") or {}
    country_code = (addr.get("country_code") or "").lower()
    if country_code and country_code != "in":
        return False
    if addr.get("country") and addr["country"].strip().lower() != "india":
        return False
    if origin is not None and (hints.get("pin") or hints.get("state")):
        agrees = _candidate_agrees(result, hints)
        if haversine_km(origin, (lat, lng)) > 500 and not agrees["pin"] and not agrees["state"]:
            return False
    return True


def approx_road_hours(distance_km: float) -> float | None:
    """Rough intercity road time: road ~1.3x straight line at ~45 km/h.
    Approx only. Beyond ~1,500 km / 48 h this is a flight journey —
    return None instead of quoting absurd road hours."""
    hours = distance_km * 1.3 / 45
    if distance_km > 1500 or hours > 48:
        return None
    return hours


def _geocode_cache_key(centre_name: str, centre_address: str, origin) -> str:
    origin_part = f"{origin[0]:.1f},{origin[1]:.1f}" if origin else ""
    raw = "|".join([
        re.sub(r"\s+", " ", centre_name.strip().lower()),
        re.sub(r"\s+", " ", centre_address.strip().lower()),
        origin_part,
    ])
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _load_geocode_cache() -> dict[str, Any]:
    global _geocode_cache
    if _geocode_cache is None:
        try:
            data = json.loads(GEOCODE_CACHE_PATH.read_text(encoding="utf-8"))
            _geocode_cache = data if isinstance(data, dict) else {}
        except Exception:
            _geocode_cache = {}
    return _geocode_cache


def _save_geocode_cache() -> None:
    try:
        tmp = GEOCODE_CACHE_PATH.with_suffix(".tmp")
        tmp.write_text(json.dumps(_geocode_cache or {}), encoding="utf-8")
        tmp.replace(GEOCODE_CACHE_PATH)
    except Exception:
        pass  # cache is best-effort; geocoding still works uncached


def _nominatim_search(params: dict[str, Any]) -> list[dict[str, Any]]:
    """One Nominatim request, globally throttled to ~1 req/sec.

    Browsers calling Nominatim directly hit CORS/fair-use blocks
    (parallel queries from the frontend), so all geocoding now goes
    through the backend: sequential, identified, cached.
    """
    global _nominatim_last_request
    contact = os.getenv("NOMINATIM_CONTACT", "").strip()
    user_agent = "Examora/1.0 (exam travel planner" + (f"; {contact}" if contact else "") + ")"
    with _nominatim_lock:
        wait = 1.05 - (time.monotonic() - _nominatim_last_request)
        if wait > 0:
            time.sleep(wait)
        try:
            response = requests.get(
                "https://nominatim.openstreetmap.org/search",
                params=params,
                headers={"User-Agent": user_agent},
                timeout=5,
            )
            response.raise_for_status()
            data = response.json()
            return data if isinstance(data, list) else []
        finally:
            _nominatim_last_request = time.monotonic()


# Built-in approx city pins: if upstream geocoding returns nothing
# usable (exact centre absent, upstream down) but the card names a
# known city, return that city as an approx area candidate instead
# of an empty list that blanks the map. Mirrors frontend fallback.
_CITY_FALLBACK_PINS = {
    "mohali": ("Mohali", 30.7046, 76.7179),
    "chandigarh": ("Chandigarh", 30.7333, 76.7794),
    "delhi": ("Delhi", 28.6139, 77.2090),
    "mumbai": ("Mumbai", 19.0760, 72.8777),
    "bengaluru": ("Bengaluru", 12.9716, 77.5946),
    "chennai": ("Chennai", 13.0827, 80.2707),
    "hyderabad": ("Hyderabad", 17.3850, 78.4867),
    "pune": ("Pune", 18.5204, 73.8567),
    "jaipur": ("Jaipur", 26.9124, 75.7873),
    "lucknow": ("Lucknow", 26.8467, 80.9462),
    "patna": ("Patna", 25.5941, 85.1376),
    "kolkata": ("Kolkata", 22.5726, 88.3639),
    "ahmedabad": ("Ahmedabad", 23.0225, 72.5714),
    "indore": ("Indore", 22.7196, 75.8577),
    "bhopal": ("Bhopal", 23.2599, 77.4126),
    "haldwani": ("Haldwani", 29.2183, 79.5130),
    "dehradun": ("Dehradun", 30.3165, 78.0322),
}


def geocode_candidates(
    centre_name: str,
    centre_address: str = "",
    origin: tuple[float, float] | None = None,
) -> list[dict[str, Any]]:
    """Scored centre candidates via server-side Nominatim.

    Max ~6 sequential queries (locality/PIN area fallbacks first),
    early exit on a verified address-agreeing hit, in-memory + file
    cache (positive 30 days, negative 10 minutes). Each candidate:
    {lat, lng, lon, name, display_name, class, type, address,
    importance, precision, approx, verified, score}.
    """
    raw_name = (centre_name or "").strip()
    address = (centre_address or "").strip()
    # Name-only centre typed as "Name, Locality": split the locality
    # out as a verification hint (mirrors frontend splitCentreName).
    split_locality = None
    split_pin = None
    if raw_name and (not address or address == raw_name) and "," in raw_name:
        head, _, tail = raw_name.partition(",")
        if head.strip() and tail.strip():
            pin_match = re.search(r"\b\d{6}\b", tail)
            split_pin = pin_match.group(0) if pin_match else None
            split_locality = re.sub(r"\b\d{6}\b", "", tail).strip(" ,;-") or None
            raw_name = head.strip()
            if address == centre_name.strip():
                address = ""
    # Strip a duplicated name prefix from the address.
    address_only = address
    if raw_name and address.lower().startswith(raw_name.lower()):
        address_only = address[len(raw_name):].lstrip(" ,;-")
    parts = _address_parts(address_only or address)
    name = raw_name.title()
    core = re.sub(
        r"\b(group of institutions|institutions?|of technology|.*\broad)\b.*$",
        "", name, flags=re.I,
    ).strip()
    city, state = parts["city"], parts["state"]
    pin = parts["pin"] or split_pin
    locality = parts["locality"] or split_locality
    is_indian = bool(parts.get("is_indian")) or split_pin is not None

    cache_key = _geocode_cache_key(raw_name, address, origin)
    with _geocode_cache_lock:
        cached = _load_geocode_cache().get(cache_key)
        if isinstance(cached, dict) and isinstance(cached.get("candidates"), list):
            age = time.time() - float(cached.get("at") or 0)
            ttl = 30 * 24 * 3600 if cached["candidates"] else 600
            if age < ttl:
                return cached["candidates"]

    india = ", India" if is_indian else ""
    candidate_queries = [
        f"{name}, {locality}, {city}{india}" if name and locality and city else "",
        f"{locality}, {city}" + (f", {state}" if state else "") + india if locality and city else "",
        f"{pin}, {state}, India" if pin and state else "",
        f"{name}, {city}{india}" if name and city else "",
        f"{name} {pin}" if name and pin else "",
        f"{name}, {locality}{india}" if name and locality else "",
        f"{name}, {state}{india}" if name and state else "",
        f"{core}, {city}{india}" if core and core != name and city else "",
        f"{name}, India" if name and is_indian else name,
        f"{city}, {state}{india}" if city and state else "",
        pin or "",
        f"{city}{india}" if city else "",
    ]
    queries: list[str] = []
    for candidate in candidate_queries:
        if candidate and candidate not in queries:
            queries.append(candidate)
    queries = queries[:6]

    params_base: dict[str, Any] = {"format": "json", "limit": 5, "addressdetails": 1}
    if is_indian:
        params_base["countrycodes"] = "in"
    if origin is not None:
        params_base["viewbox"] = (
            f"{origin[1] - 0.5},{origin[0] + 0.5},"
            f"{origin[1] + 0.5},{origin[0] - 0.5}"
        )
        params_base["bounded"] = 0
    hints = {"locality": locality, "city": city, "pin": pin,
             "state": state, "is_indian": is_indian}
    entries: dict[tuple[float, float], dict[str, Any]] = {}
    for query_index, query in enumerate(queries):
        try:
            results = _nominatim_search({**params_base, "q": query})
        except Exception:
            continue
        for result in results:
            if not isinstance(result, dict):
                continue
            if not _is_candidate_acceptable(result, hints, origin):
                continue
            try:
                lat, lng = float(result["lat"]), float(result["lon"])
            except (KeyError, TypeError, ValueError):
                continue
            score = _score_geocode_candidate(result, raw_name, origin, hints)
            key = (round(lat, 4), round(lng, 4))
            if key in entries and entries[key]["score"] >= score:
                continue
            tokens = [t for t in re.split(r"[^a-z0-9]+", raw_name.lower()) if len(t) > 2]
            haystack = f"{result.get('name') or ''} {result.get('display_name') or ''}".lower()
            name_match = bool(tokens) and all(t in haystack for t in tokens)
            agrees = _candidate_agrees(result, hints)
            if not locality and not pin and not state:
                verified = name_match and score >= 75
            else:
                verified = name_match and score >= 90 and (
                    agrees["pin"] or agrees["state"] or agrees["locality"])
            city_level = (
                (result.get("type") or "") in _CITY_LEVEL_TYPES
                or (result.get("class") or "") == "boundary"
                or ((result.get("class") or "") == "place" and not name_match)
            )
            approx = not name_match and city_level and (
                ((agrees["locality"] or agrees["pin"]) and (agrees["state"] or agrees["pin"]))
                or score <= -40
            )
            entries[key] = {
                "lat": lat, "lng": lng, "lon": str(lng),
                "name": result.get("name"),
                "display_name": result.get("display_name"),
                "class": result.get("class"),
                "type": result.get("type"),
                "address": result.get("address") or {},
                "importance": result.get("importance"),
                "precision": "city" if city_level else "place",
                "approx": bool(approx),
                "verified": bool(verified),
                "score": score,
            }
        ranked_now = sorted(entries.values(), key=lambda e: e["score"], reverse=True)
        best_verified = max((e["score"] for e in ranked_now if e["verified"]), default=None)
        # Never stop on a bare exact-name hit; only address-agreeing
        # verified hits end early. An approx area pin plus one more
        # name query is enough (Tejas: exact centre absent from OSM).
        if best_verified is not None and best_verified >= 140:
            break
        if query_index >= 3 and (
            (best_verified is not None and best_verified >= 90)
            or any(e["approx"] for e in ranked_now)
        ):
            break

    candidates = sorted(
        entries.values(),
        key=lambda e: (e["verified"], e["approx"], e["score"]),
        reverse=True,
    )[:10]
    if city and not any(e["verified"] or e["approx"] for e in candidates):
        pin = _CITY_FALLBACK_PINS.get(city.lower())
        if pin:
            label, lat, lng = pin
            candidates.append({
                "lat": lat, "lng": lng, "lon": str(lng),
                "name": label, "display_name": f"{label}, India (approx. city pin)",
                "class": "place", "type": "city",
                "address": {"city": label, "state": state, "country": "India",
                            "country_code": "in"},
                "importance": 0, "precision": "city", "approx": True,
                "verified": False, "score": -50,
            })
    with _geocode_cache_lock:
        cache = _load_geocode_cache()
        cache[cache_key] = {"at": time.time(), "candidates": candidates}
        _save_geocode_cache()
    return candidates


def geocode_address(
    address: str,
    origin: tuple[float, float] | None = None,
) -> tuple[float, float] | None:
    """Best centre pin for a combined "name, address" string.

    Only a verified pin, or an Indian city/area approximation, may
    drive distance/long-distance. Unverified same-name places
    (Singapore) return nothing rather than a wrong quote.
    """
    segments = [part.strip() for part in address.split(",") if part.strip()]
    centre_name = segments[0] if segments else address
    rest = ", ".join(segments[1:]) if len(segments) > 1 else ""
    candidates = geocode_candidates(centre_name, rest, origin)
    for predicate in (
        lambda e: e["verified"],
        lambda e: e["approx"],
        lambda e: e["precision"] == "city" and e["score"] <= -40,
    ):
        for entry in candidates:
            if predicate(entry):
                return entry["lat"], entry["lng"]
    return None

def assess_long_distance(
    origin: str | None,
    destination: str | None,
) -> tuple[bool, float | None]:
    """(is_long_distance, distance_km) for an origin/destination pair.

    Origin is a "lat,lng" string from the browser; destination may be
    coordinates or a postal address (geocoded once via Nominatim).
    Unknown distance returns (False, None) — callers must not fabricate
    a same-day plan from that alone when other signals say otherwise.
    """
    origin_coords = parse_coordinates(origin)
    if origin_coords is None or not destination:
        return False, None
    destination_coords = parse_coordinates(destination) or geocode_address(destination, origin_coords)
    if destination_coords is None:
        return False, None
    distance_km = haversine_km(origin_coords, destination_coords)
    return distance_km > LONG_DISTANCE_KM, round(distance_km)
