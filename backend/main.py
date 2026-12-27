import math
import os
import re
import secrets
import threading
import uuid
from pathlib import Path

try:
    from dotenv import load_dotenv
    _backend_dir = Path(__file__).resolve().parent
    # Project-root .env first, then backend/.env with override so keys
    # placed in backend/.env win over blank placeholders in the root file.
    load_dotenv(_backend_dir.parent / ".env")
    load_dotenv(_backend_dir / ".env", override=True)
except ImportError:
    pass

import logging
import time
from datetime import datetime, timezone
from typing import Any

from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.interval import IntervalTrigger
from fastapi import BackgroundTasks, FastAPI, File, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

import firebase_admin
from firebase_admin import auth as firebase_auth
from firebase_admin import credentials, firestore

from backend.core import ExamExtractor, normalize_time_24h
from backend.chronos import (
    LONG_TRAVEL_MINUTES,
    assess_long_distance,
    calculate_safe_departure,
    calculate_safe_departure_simple,
    distance_based_planned_travel_minutes,
    geocode_candidates,
    precompute_eta_cache,
)
from backend.notification_engine import process_notifications
from backend.notifications import send_push

# ------------------------------
# Setup
# ------------------------------
BASE_DIR = Path(__file__).resolve().parent.parent
UPLOAD_DIR = BASE_DIR / "uploads"

UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

# ------------------------------
# Logging
# ------------------------------
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

# Firebase initialization
# Cloud hosts (Render) have no key file on disk: paste the whole service
# account JSON into FIREBASE_CREDENTIALS_JSON. Locally, FIREBASE_CREDENTIALS
# may point at a file path (or hold JSON), and backend/serviceAccountKey.json
# is used as a dev fallback when present. Secret values are never logged.
firebase_credentials_json = os.getenv("FIREBASE_CREDENTIALS_JSON")
firebase_credentials = os.getenv("FIREBASE_CREDENTIALS")
if not firebase_admin._apps:
    cred = None
    if firebase_credentials_json:
        try:
            import json
            cred = credentials.Certificate(json.loads(firebase_credentials_json))
            logger.info("Firebase credentials loaded from FIREBASE_CREDENTIALS_JSON")
        except Exception:
            logger.warning("Could not parse FIREBASE_CREDENTIALS_JSON")
    if cred is None and firebase_credentials:
        if os.path.exists(firebase_credentials):
            cred = credentials.Certificate(firebase_credentials)
        elif (BASE_DIR / firebase_credentials).exists():
            cred = credentials.Certificate(str(BASE_DIR / firebase_credentials))
        else:
            try:
                import json
                cred_dict = json.loads(firebase_credentials)
                cred = credentials.Certificate(cred_dict)
            except Exception:
                logger.warning("Could not parse FIREBASE_CREDENTIALS JSON string")
    if cred is None:
        _local_key = Path(__file__).resolve().parent / "serviceAccountKey.json"
        if _local_key.exists():
            cred = credentials.Certificate(str(_local_key))
            logger.info("Firebase credentials loaded from local serviceAccountKey.json")

    if cred:
        firebase_admin.initialize_app(cred)
    else:
        try:
            firebase_admin.initialize_app()
        except Exception as err:
            logger.warning(f"Default Firebase initialization: {err}")

try:
    db = firestore.client()
    exams_collection = db.collection("exams")
except Exception as e:
    logger.warning(f"Firestore client initialization: {e}")
    db = None
    exams_collection = None

# ------------------------------
# FastAPI app
# ------------------------------
def _scheduler_interval_minutes() -> int:
    """Return a valid notification interval from the environment."""
    raw_interval = os.getenv("SCHEDULER_INTERVAL_MINUTES", "15")
    try:
        interval = int(raw_interval)
        if interval > 0:
            return interval
    except (TypeError, ValueError):
        pass

    logger.warning(
        "Invalid SCHEDULER_INTERVAL_MINUTES=%r; defaulting to 15 minutes",
        raw_interval,
    )
    return 15


def run_notification_job(*, dry_run: bool = False) -> dict | None:
    """Run one notification pass without allowing a failure to stop APScheduler."""
    logger.info("Notification job started")
    try:
        summary = process_notifications(dry_run=dry_run)
    except Exception:  # noqa: BLE001 - the next scheduled run must still happen
        logger.exception("Notification job failed; the next scheduled run will continue")
        return None

    logger.info("Notification job completed with summary: %s", summary)
    return summary


# Single instance only: the in-process scheduler would double-send
# notifications if this service were scaled to multiple instances/workers.
# Exam times are naive local times, so pin the scheduler to IST (the host
# also gets TZ=Asia/Kolkata via render.yaml).
scheduler = BackgroundScheduler(timezone="Asia/Kolkata")
scheduler.add_job(
    run_notification_job,
    trigger=IntervalTrigger(minutes=_scheduler_interval_minutes()),
    id="process_notifications",
    replace_existing=True,
    max_instances=1,
    coalesce=True,
)


app = FastAPI(title="Examora Engine")


@app.get("/health")
def health() -> dict:
    """Unauthenticated liveness check for Render; exposes no secrets."""
    return {"status": "ok", "service": "examora-backend", "firestore": db is not None}


@app.on_event("startup")
def start_scheduler() -> None:
    """Start scheduled notification processing after FastAPI has started."""
    if os.getenv("GOOGLE_MAPS_API_KEY"):
        logger.info("Google Maps API key is configured. Traffic data will be available.")
    else:
        logger.warning(
            "Google Maps API key is missing. Traffic estimates and dynamic graphs "
            "will fall back to static/simple estimates."
        )

    if not scheduler.running:
        scheduler.start()
        logger.info("Scheduler started")



@app.on_event("shutdown")
def stop_scheduler() -> None:
    """Gracefully stop the scheduler when FastAPI shuts down."""
    if scheduler.running:
        scheduler.shutdown()
        logger.info("Scheduler stopped")

def _get_cors_origins() -> list[str]:
    """Return configured browser origins, defaulting to the local Vite origins."""
    default_origins = "http://localhost:5173,http://127.0.0.1:5173"
    configured_origins = os.getenv("CORS_ORIGINS", default_origins)
    return [
        origin.strip().rstrip("/")
        for origin in configured_origins.split(",")
        if origin.strip()
    ]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_get_cors_origins(),
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ------------------------------
# Pydantic Models
# ------------------------------
class ConfirmationUpdate(BaseModel):
    corrected_fields: dict[str, Any]


# ------------------------------
# Helpers
# ------------------------------
def _serialize_doc(doc_id: str, data: dict[str, Any]) -> dict[str, Any]:
    payload = dict(data)
    payload["id"] = doc_id
    return payload

# ------------------------------
# Rate limiting (per user)
# ------------------------------
# NOTE: in-memory token buckets are per-process only. They reset on restart
# and are NOT shared across uvicorn workers or multiple instances, so the
# effective limit multiplies with worker/instance count. Move this to a
# shared store (e.g. Redis) before running more than one process.
_RATE_LIMITS: dict[str, tuple[int, float]] = {
    "upload": (10, 3600.0),   # 10 uploads / hour / user
    "confirm": (30, 3600.0),  # 30 confirms / hour / user
    "geocode": (60, 3600.0),  # 60 geocodes / hour / user (server-cached)
}
_rate_buckets: dict[tuple[str, str], list[float]] = {}
_rate_lock = threading.Lock()


def _enforce_rate_limit(bucket: str, user_id: str) -> None:
    """Consume one token from ``bucket`` for ``user_id`` or raise 429."""
    capacity, window_seconds = _RATE_LIMITS[bucket]
    refill_per_second = capacity / window_seconds
    now = time.monotonic()
    with _rate_lock:
        tokens, updated_at = _rate_buckets.get((bucket, user_id), [float(capacity), now])
        tokens = min(float(capacity), tokens + (now - updated_at) * refill_per_second)
        if tokens < 1.0:
            _rate_buckets[(bucket, user_id)] = [tokens, now]
            raise HTTPException(
                status_code=429,
                detail="Too many requests. Please try again later.",
            )
        _rate_buckets[(bucket, user_id)] = [tokens - 1.0, now]


# ------------------------------
# Confirm payload allowlist
# ------------------------------
# Exactly the fields the frontend sends (Confirm.tsx + ExamDetail.tsx
# location-share). Anything else -- userId, status, notifications_sent,
# raw_ocr_text, confirmation_status, traffic_data, ... -- is stripped and
# never persisted, so a client cannot mass-assign server-owned fields.
# ``origin`` is accepted only to compute the travel plan and is not stored.
_CONFIRM_STRING_LIMITS: dict[str, int] = {
    "exam_title": 200,
    "exam_date": 32,
    "exam_start_time": 32,
    "reporting_time": 32,
    "center": 500,
    "center_name": 200,
    "center_address": 500,
    "gate_details": 300,
    "gate_closing_time": 64,
}
_CONFIRM_LIST_LIMITS: dict[str, tuple[int, int]] = {
    # field -> (max items, max chars per item)
    "required_documents": (20, 200),
    "extracted_instructions": (20, 500),
}


def _validate_corrected_fields(raw: Any) -> tuple[dict[str, Any], str | None]:
    """Return (allowlisted fields, transient origin) or raise 422."""
    if not isinstance(raw, dict):
        raise HTTPException(status_code=422, detail="corrected_fields must be an object")
    clean: dict[str, Any] = {}
    for field, limit in _CONFIRM_STRING_LIMITS.items():
        if field not in raw or raw[field] is None:
            continue
        value = raw[field]
        if not isinstance(value, str):
            raise HTTPException(status_code=422, detail=f"{field} must be text")
        value = value.strip()
        if len(value) > limit:
            raise HTTPException(status_code=422, detail=f"{field} is too long")
        clean[field] = value
    for field, (max_items, max_chars) in _CONFIRM_LIST_LIMITS.items():
        if field not in raw or raw[field] is None:
            continue
        value = raw[field]
        if not isinstance(value, list) or len(value) > max_items:
            raise HTTPException(status_code=422, detail=f"{field} must be a list of at most {max_items} items")
        items: list[str] = []
        for item in value:
            if not isinstance(item, str):
                raise HTTPException(status_code=422, detail=f"{field} items must be text")
            item = item.strip()
            if len(item) > max_chars:
                raise HTTPException(status_code=422, detail=f"{field} item is too long")
            if item:
                items.append(item)
        clean[field] = items
    if "location_permission" in raw and raw["location_permission"] is not None:
        if raw["location_permission"] not in ("granted", "denied"):
            raise HTTPException(status_code=422, detail="location_permission must be granted or denied")
        clean["location_permission"] = raw["location_permission"]
    if "location_shared" in raw and raw["location_shared"] is not None:
        if not isinstance(raw["location_shared"], bool):
            raise HTTPException(status_code=422, detail="location_shared must be true or false")
        clean["location_shared"] = raw["location_shared"]
    origin: str | None = None
    raw_origin = raw.get("origin")
    if raw_origin is not None:
        if not isinstance(raw_origin, str) or len(raw_origin.strip()) > 200:
            raise HTTPException(status_code=422, detail="origin is invalid")
        origin = raw_origin.strip() or None
    return clean, origin


# ------------------------------
# Upload validation
# ------------------------------
_MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MB


def _detect_upload_type(header: bytes) -> str | None:
    """Return the canonical extension from magic bytes, or None."""
    if header.startswith(b"%PDF-"):
        return ".pdf"
    if header.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if header.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if len(header) >= 12 and header[:4] == b"RIFF" and header[8:12] == b"WEBP":
        return ".webp"
    return None


def _sanitised_stored_filename(original_name: str | None, extension: str) -> str:
    stem = Path(original_name or "upload").stem
    stem = re.sub(r"[^A-Za-z0-9._-]+", "_", stem).strip("._-")[:60] or "upload"
    timestamp = datetime.utcnow().strftime("%Y%m%d_%H%M%S_%f")
    return f"{timestamp}_{stem}{extension}"


def _generate_static_traffic_data(
    reporting_time_str: str,
    exam_date_str: str,
    distance_km: float | None = None,
) -> dict[str, float]:
    """Build a realistic-looking bell-curve of *estimated* travel times.

    This is used as a visual fallback when the user granted location access
    but the Google Directions API is unavailable (no key, quota exhausted,
    etc.).  The data mirrors what ``precompute_eta_cache`` would return so
    the frontend chart renders the same way.
    """
    from backend.chronos import _parse_exam_date, _parse_time_on_exam_date, _format_time
    from datetime import timedelta

    exam_date = _parse_exam_date(exam_date_str)
    reporting_time = _parse_time_on_exam_date(exam_date, reporting_time_str)
    start_time = max(reporting_time - timedelta(hours=3), exam_date.replace(hour=5, minute=0, second=0, microsecond=0))
    cursor = start_time

    # --- Generate the time slots ---
    slots: list[datetime] = []
    while cursor <= reporting_time:
        slots.append(cursor)
        cursor += timedelta(minutes=15)

    if not slots:
        return {}

    n = len(slots)
    # Peak of the bell curve is around 45 % through the series
    peak_index = int(n * 0.45)
    sigma = max(n * 0.3, 1)

    # A known short route caps the whole curve: a centre 7 km away
    # must never be estimated at 30-40 minutes. Cap is the planned
    # travel (distance at 30 km/h + allowance); the curve rises
    # toward it instead of toward a fixed peak.
    cap = distance_based_planned_travel_minutes(distance_km)
    if cap is not None:
        base_travel = max(5.0, cap * 0.75)
        peak_extra = max(0.0, cap - base_travel)
    else:
        base_travel = 22.0  # minutes — baseline
        peak_extra = 18.0   # extra minutes added at peak

    data: dict[str, float] = {}
    for i, slot in enumerate(slots):
        weight = math.exp(-0.5 * ((i - peak_index) / sigma) ** 2)
        travel = round(base_travel + peak_extra * weight, 1)
        data[_format_time(slot)] = travel

    return data

# ------------------------------
# Background Processing (OCR + LLM)
# ------------------------------
# Only these extractor outputs may be persisted; anything else the OCR/LLM
# pipeline returns (including a full raw_ocr_text) is dropped here too.
_EXTRACTED_FIELDS = {
    "exam_title", "exam_date", "exam_start_time", "reporting_time",
    "center", "gate_details", "required_documents",
    "extracted_instructions", "ocr_confidence", "confidence", "exams",
    "raw_ocr_text_length", "raw_ocr_text_sha256",
}


def _process_exam_in_background(doc_id: str, file_path: Path):
    """Runs OCR + LLM extraction and updates Firestore.

    The uploaded admit-card file is always deleted afterwards, whether
    extraction succeeds or fails; it is never kept on disk.
    """
    try:
        logger.info(f"Starting background processing for {doc_id}")
        extractor = ExamExtractor()
        extracted = extractor.process_file(str(file_path))
        safe_extracted = {
            key: value for key, value in extracted.items()
            if key in _EXTRACTED_FIELDS
        }
        db.collection("exams").document(doc_id).update({
            **safe_extracted,
            "status": "completed",
            "confirmation_status": False,
            # Full OCR text (personal admit-card contents) is not stored;
            # only its length/hash from the extractor are kept.
            "raw_ocr_text": "",
        })
        logger.info(f"Background processing complete for {doc_id}")
    except Exception as e:
        logger.error(f"Background processing failed for {doc_id}: {e}")
        # Only deliberate, user-facing validation messages are surfaced;
        # internal errors stay in the server log.
        message = (
            str(e)[:200] if isinstance(e, ValueError) and str(e)
            else "We couldn't read this document. Try a clear photo or PDF."
        )
        try:
            db.collection("exams").document(doc_id).update({
                "status": "error",
                "error_message": message,
            })
        except Exception:
            logger.exception(f"Could not mark {doc_id} as error")
    finally:
        try:
            file_path.unlink(missing_ok=True)
        except OSError:
            logger.warning(f"Could not delete uploaded file for {doc_id}")

# ------------------------------
# Endpoints
# ------------------------------
@app.post("/upload")
async def upload_exam(
    request: Request,
    file: UploadFile = File(...),
    background_tasks: BackgroundTasks = None,
):
    if exams_collection is None:
        raise HTTPException(
            status_code=503,
            detail="Firestore is not configured. Set FIREBASE_CREDENTIALS and restart the backend.",
        )

    # Authenticate FIRST, before reading the file body or writing anything
    # to disk, so unauthenticated requests cannot store files.
    user_id = _require_authenticated_user(request)["uid"]
    _enforce_rate_limit("upload", user_id)

    # Read in chunks with a hard size cap enforced while reading.
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await file.read(1024 * 1024)
        if not chunk:
            break
        total += len(chunk)
        if total > _MAX_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail="File is larger than 10 MB")
        chunks.append(chunk)
    contents = b"".join(chunks)
    if not contents:
        raise HTTPException(status_code=400, detail="File is empty")

    # Type is decided by magic bytes, never by the client-supplied
    # filename extension or Content-Type.
    extension = _detect_upload_type(contents[:16])
    if extension is None:
        raise HTTPException(
            status_code=415,
            detail="Only PDF, JPG, PNG or WEBP files are supported",
        )

    stored_filename = _sanitised_stored_filename(file.filename, extension)
    file_path = (UPLOAD_DIR / stored_filename).resolve()
    if file_path.parent != UPLOAD_DIR.resolve():
        raise HTTPException(status_code=400, detail="Invalid filename")
    file_path.write_bytes(contents)

    try:
        doc_ref = exams_collection.document()
        doc_ref.set({
            "filename": stored_filename,
            "upload_timestamp": datetime.utcnow().isoformat(),
            "status": "processing",
            "userId": user_id,
        })
    except Exception:
        file_path.unlink(missing_ok=True)
        raise

    # Kick off background processing (does OCR + AI in the background);
    # it deletes the uploaded file when extraction finishes or fails.
    if background_tasks is not None:
        background_tasks.add_task(_process_exam_in_background, doc_ref.id, file_path)
    else:  # pragma: no cover - FastAPI always injects BackgroundTasks
        _process_exam_in_background(doc_ref.id, file_path)

    # Return instantly – frontend will poll Firestore
    return {"id": doc_ref.id}


def _apply_confirmation(doc_ref, existing_data, corrected_fields, origin, exam_id):
    """Travel plan + persistence for one confirmed exam.

    Shared by the single-exam confirm endpoint and board date-sheet
    batch confirm, so every subject gets the same Chronos plan.
    """
    update_data = dict(corrected_fields)
    update_data["confirmation_status"] = True
    update_data["corrected_data"] = dict(update_data)

    location_shared = bool(origin or corrected_fields.get("location_shared") or corrected_fields.get("location_permission") == "granted")
    update_data["location_permission"] = "granted" if location_shared else "denied"
    update_data["location_shared"] = location_shared

    reporting_time = corrected_fields.get("reporting_time") or existing_data.get("reporting_time")
    exam_date = corrected_fields.get("exam_date") or existing_data.get("exam_date")
    raw_destination = (
        corrected_fields.get("center_address")
        or corrected_fields.get("center")
        or existing_data.get("center_address")
        or existing_data.get("center")
    )
    destination = (
        raw_destination.strip()
        if isinstance(raw_destination, str) and raw_destination.strip()
        else None
    )

    # Distance guard first: a centre hundreds of kilometres away must
    # never receive a fabricated same-morning departure. Coordinates in
    # (server-side) win over geocoding the postal address.
    # Centre coordinates are server/existing data only; clients cannot set them.
    centre_lat = existing_data.get("center_lat")
    centre_lng = existing_data.get("center_lng")
    destination_for_distance = (
        f"{centre_lat},{centre_lng}"
        if isinstance(centre_lat, (int, float)) and isinstance(centre_lng, (int, float))
        else destination
    )
    long_distance, distance_km = assess_long_distance(origin, destination_for_distance)
    if long_distance:
        logger.info(
            "Long-distance centre for %s (~%s km); skipping same-day travel plan",
            exam_id,
            distance_km,
        )

    # Build the chart series independently of the departure recommendation.
    # Only real Directions results are stored; the UI has an explicit
    # unavailable state when location or an API key is absent.
    traffic_data: dict[str, float] | None = None
    if not long_distance and origin and destination and reporting_time and exam_date and os.getenv("GOOGLE_MAPS_API_KEY"):
        try:
            eta_samples = precompute_eta_cache(
                origin,
                destination,
                reporting_time,
                exam_date,
            )
            traffic_data = {
                departure_time: float(duration)
                for departure_time, duration in eta_samples.items()
                if isinstance(duration, (int, float)) and not isinstance(duration, bool)
            }
            if not traffic_data:
                traffic_data = None
                logger.warning("Directions returned no usable ETA samples for %s", exam_id)
        except Exception:  # noqa: BLE001 - traffic data must not block confirmation
            logger.exception("Traffic data calculation failed for %s", exam_id)

    # If the user shared their location but we couldn't get real data,
    # generate static estimated data so they still see a static dummy graph.
    # Real route durations over three hours are long-distance too, even
    # when the straight-line distance stayed under the threshold.
    if traffic_data and min(traffic_data.values()) > LONG_TRAVEL_MINUTES:
        long_distance = True
        traffic_data = None
        logger.info("Route duration over %s min for %s; marking long-distance", LONG_TRAVEL_MINUTES, exam_id)

    if traffic_data is None and not long_distance and location_shared and reporting_time and exam_date:
        try:
            traffic_data = _generate_static_traffic_data(reporting_time, exam_date, distance_km)
            traffic_data_source = "estimated"
            logger.info("Generated static fallback traffic data for %s", exam_id)
        except Exception:  # noqa: BLE001
            logger.exception("Static traffic fallback also failed for %s", exam_id)
            traffic_data_source = None
    elif traffic_data:
        traffic_data_source = "live"
    else:
        traffic_data_source = None

    update_data["traffic_data"] = traffic_data
    update_data["traffic_data_source"] = traffic_data_source
    update_data["long_distance"] = long_distance
    update_data["distance_km"] = distance_km

    if long_distance:
        # No same-day departure exists to suggest. The frontend shows
        # travel-the-day-before guidance from long_distance/distance_km.
        update_data["safe_departure_time"] = None
        update_data["predicted_arrival_time"] = None
        update_data["travel_minutes"] = None
    elif not destination:
        # Without an address, a Directions result would be unreliable. The
        # notification engine will use its reporting-time fallback instead.
        update_data["safe_departure_time"] = None
        update_data["predicted_arrival_time"] = None
        update_data["travel_minutes"] = None
        logger.warning("No centre address for %s; skipping travel calculation", exam_id)
    elif reporting_time and exam_date:
        try:
            if origin and os.getenv("GOOGLE_MAPS_API_KEY"):
                try:
                    safe_dep, predicted_arr = calculate_safe_departure(
                        origin,
                        destination,
                        reporting_time,
                        exam_date,
                    )
                    logger.info("Calculated Directions-based travel plan for %s", exam_id)
                except Exception:  # noqa: BLE001 - always retain free fallback
                    logger.exception(
                        "Directions calculation failed for %s; using simple fallback",
                        exam_id,
                    )
                    safe_dep, predicted_arr = calculate_safe_departure_simple(
                        reporting_time,
                        exam_date,
                        distance_km=distance_km,
                    )
            else:
                safe_dep, predicted_arr = calculate_safe_departure_simple(
                    reporting_time,
                    exam_date,
                    distance_km=distance_km,
                )
            update_data["safe_departure_time"] = safe_dep
            update_data["predicted_arrival_time"] = predicted_arr
            planned_travel = distance_based_planned_travel_minutes(distance_km)
            if traffic_data_source == "estimated" and planned_travel is not None:
                update_data["travel_minutes"] = planned_travel
            elif traffic_data:
                # Live samples: budget the slowest sampled drive.
                update_data["travel_minutes"] = round(max(traffic_data.values()))
            else:
                update_data["travel_minutes"] = planned_travel
        except Exception as exc:
            logger.exception("Chronos calculation failed for %s: %s", exam_id, exc)
            update_data["safe_departure_time"] = None
            update_data["predicted_arrival_time"] = None
    else:
        update_data["safe_departure_time"] = None
        update_data["predicted_arrival_time"] = None
        logger.warning("Missing exam date or reporting time for %s; skipping travel calculation", exam_id)

    doc_ref.update(update_data)

    updated_snapshot = doc_ref.get()
    updated_data = updated_snapshot.to_dict() or {}

    return updated_data

@app.put("/confirm/{exam_id}")
def confirm_exam(exam_id: str, payload: ConfirmationUpdate, request: Request):
    if exams_collection is None:
        raise HTTPException(
            status_code=503,
            detail="Firestore is not configured. Set FIREBASE_CREDENTIALS and restart the backend.",
        )

    # Authenticate and rate-limit before touching Firestore.
    user_id = _require_authenticated_user(request)["uid"]
    _enforce_rate_limit("confirm", user_id)
    # Allowlist + type/length validation; server-owned fields sent by the
    # client (userId, status, ...) are stripped, never persisted.
    corrected_fields, origin = _validate_corrected_fields(payload.corrected_fields or {})

    doc_ref = exams_collection.document(exam_id)
    snapshot = doc_ref.get()
    existing_data = (snapshot.to_dict() or {}) if snapshot.exists else {}
    # Missing and someone else's exam look identical: 404, no leaking.
    if not snapshot.exists or existing_data.get("userId") != user_id:
        raise HTTPException(status_code=404, detail="Exam not found")

    updated_data = _apply_confirmation(doc_ref, existing_data, corrected_fields, origin, exam_id)
    return _serialize_doc(exam_id, updated_data)

class BatchConfirmationUpdate(BaseModel):
    corrected_fields: dict[str, Any]
    exams: list[dict[str, Any]]


def _validate_board_rows(raw: Any) -> list[dict[str, Any]]:
    """Checked board rows from the client: 1-20, typed, 24-hour."""
    if not isinstance(raw, list) or not 1 <= len(raw) <= 20:
        raise HTTPException(status_code=422, detail="exams must contain 1 to 20 rows")
    rows: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    for item in raw:
        if not isinstance(item, dict):
            raise HTTPException(status_code=422, detail="each exam row must be an object")
        subject = item.get("subject") or item.get("title") or item.get("exam_title")
        exam_date = item.get("date") or item.get("exam_date")
        if not isinstance(subject, str) or not subject.strip() or len(subject.strip()) > 200:
            raise HTTPException(status_code=422, detail="each exam row needs a subject")
        if not isinstance(exam_date, str):
            raise HTTPException(status_code=422, detail="each exam row needs a date")
        try:
            parsed_date = datetime.strptime(exam_date.strip(), "%Y-%m-%d").date().isoformat()
        except ValueError:
            raise HTTPException(status_code=422, detail="exam row date must be YYYY-MM-DD")
        start_time = item.get("start_time") or item.get("exam_start_time")
        reporting_time = item.get("reporting_time")
        for label, value in (("start_time", start_time), ("reporting_time", reporting_time)):
            if value is not None and normalize_time_24h(value) is None:
                raise HTTPException(status_code=422, detail=f"exam row {label} is invalid")
        key = (subject.strip().lower(), parsed_date)
        if key in seen:
            continue
        seen.add(key)
        rows.append({
            "subject": subject.strip(),
            "date": parsed_date,
            "start_time": normalize_time_24h(start_time),
            "reporting_time": normalize_time_24h(reporting_time),
        })
    if not rows:
        raise HTTPException(status_code=422, detail="exams must contain 1 to 20 rows")
    rows.sort(key=lambda row: (row["date"], row["start_time"] or "", row["subject"].lower()))
    return rows


@app.post("/confirm/{exam_id}/batch")
def confirm_board_exams(exam_id: str, payload: BatchConfirmationUpdate, request: Request):
    """Save a board date-sheet card as one exam plan per subject.

    The uploaded doc becomes the earliest checked exam; every other
    checked row gets its own doc. All share centre/documents/
    instructions and a group_id, and each runs the same travel-plan
    confirmation as a single exam. Ownership and the corrected-fields
    allowlist are identical to PUT /confirm/{exam_id}.
    """
    if exams_collection is None:
        raise HTTPException(
            status_code=503,
            detail="Firestore is not configured. Set FIREBASE_CREDENTIALS and restart the backend.",
        )
    user_id = _require_authenticated_user(request)["uid"]
    _enforce_rate_limit("confirm", user_id)
    corrected_fields, origin = _validate_corrected_fields(payload.corrected_fields or {})
    rows = _validate_board_rows(payload.exams)

    doc_ref = exams_collection.document(exam_id)
    snapshot = doc_ref.get()
    existing_data = (snapshot.to_dict() or {}) if snapshot.exists else {}
    if not snapshot.exists or existing_data.get("userId") != user_id:
        raise HTTPException(status_code=404, detail="Exam not found")

    group_id = uuid.uuid4().hex
    exam_ids: list[str] = []
    for index, row in enumerate(rows):
        row_fields = dict(corrected_fields)
        row_fields["exam_title"] = row["subject"]
        row_fields["exam_date"] = row["date"]
        if row["start_time"]:
            row_fields["exam_start_time"] = row["start_time"]
        if row["reporting_time"]:
            row_fields["reporting_time"] = row["reporting_time"]
        if index == 0:
            target_ref, target_existing = doc_ref, existing_data
        else:
            target_ref = exams_collection.document()
            target_existing = {
                "userId": user_id,
                "status": "completed",
                "confirmation_status": False,
                "filename": existing_data.get("filename"),
                "upload_timestamp": existing_data.get("upload_timestamp"),
                "center": existing_data.get("center"),
                "gate_details": existing_data.get("gate_details"),
                "required_documents": existing_data.get("required_documents"),
                "extracted_instructions": existing_data.get("extracted_instructions"),
                "ocr_confidence": existing_data.get("ocr_confidence"),
                "confidence": existing_data.get("confidence"),
                "exams": rows,
            }
            target_ref.set(target_existing)
        updated = _apply_confirmation(
            target_ref, target_existing, row_fields, origin, target_ref.id
        )
        target_ref.update({
            "source": "board-date-sheet",
            "group_id": group_id,
            "exams": rows,
        })
        exam_ids.append(target_ref.id)
    logger.info("Board batch confirm %s: %d exams, group %s", exam_id, len(exam_ids), group_id)
    return {
        "group_id": group_id,
        "exam_ids": exam_ids,
        "count": len(exam_ids),
        "next_exam_id": exam_ids[0],
    }


class GeocodeOrigin(BaseModel):
    lat: float
    lng: float


class GeocodeRequest(BaseModel):
    centre_name: str = ""
    centre_address: str = ""
    origin: GeocodeOrigin | None = None


@app.post("/geocode")
def geocode_centre(payload: GeocodeRequest, request: Request):
    """Server-side centre geocoding.

    Browsers calling Nominatim directly get CORS/fair-use blocked
    (parallel queries, no identifying User-Agent), which left the
    route map blank. The backend runs the same scored lookup
    sequentially at ~1 req/sec with caching; the frontend keeps its
    own verified/approx ranking over the returned candidates.
    """
    user_id = _require_authenticated_user(request)["uid"]
    _enforce_rate_limit("geocode", user_id)
    centre_name = payload.centre_name.strip()[:200]
    centre_address = payload.centre_address.strip()[:500]
    if not centre_name and not centre_address:
        raise HTTPException(status_code=422, detail="centre_name or centre_address is required")
    origin = None
    if payload.origin is not None:
        if abs(payload.origin.lat) > 90 or abs(payload.origin.lng) > 180:
            raise HTTPException(status_code=422, detail="origin coordinates are invalid")
        origin = (payload.origin.lat, payload.origin.lng)
    candidates = geocode_candidates(centre_name, centre_address, origin)
    return {"candidates": candidates, "best": candidates[0] if candidates else None}


@app.post("/trigger-notifications")
def trigger_notifications(request: Request):
    """Run the scheduled notification pass.

    Protected by a shared secret so it can be safely called by an external free
    cron service (e.g. cron-job.org). Set NOTIFICATIONS_CRON_SECRET in the env
    and send it as the `X-Cron-Secret` header.
    """
    expected_secret = os.getenv("NOTIFICATIONS_CRON_SECRET")
    if not expected_secret:
        raise HTTPException(status_code=503, detail="Notification trigger not configured")
    if not secrets.compare_digest(request.headers.get("X-Cron-Secret", ""), expected_secret):
        raise HTTPException(status_code=401, detail="Invalid cron secret")

    summary = process_notifications()
    return {"status": "ok", **summary}


# Minimum seconds between test notifications per user (in-memory; resets on
# restart, which is fine for a test button).
_TEST_NOTIFICATION_MIN_INTERVAL_SECONDS = 10
_last_test_notification_at: dict[str, float] = {}


def _require_authenticated_user(request: Request) -> dict:
    """Verify the Firebase Bearer token, exactly as /upload does."""
    auth_header = request.headers.get("Authorization", "")
    if not auth_header.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing authentication token")
    token = auth_header.removeprefix("Bearer ").strip()
    try:
        decoded_token = firebase_auth.verify_id_token(token)
    except Exception as exc:
        logger.warning("Token verification failed: %s", exc)
        raise HTTPException(status_code=401, detail="Invalid authentication token") from exc
    if not decoded_token.get("uid"):
        raise HTTPException(status_code=401, detail="Invalid authentication token")
    return decoded_token


def _next_upcoming_exam(user_id: str) -> tuple[str, dict] | None:
    """Return (exam_id, exam) for the user's soonest upcoming exam, if any."""
    today = datetime.now().date()
    best: tuple[datetime, str, dict] | None = None
    for snap in exams_collection.where("userId", "==", user_id).stream():
        exam = snap.to_dict() or {}
        if exam.get("completed"):
            continue
        raw_date = exam.get("exam_date")
        exam_date = None
        if isinstance(raw_date, str):
            for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%B %d, %Y"):
                try:
                    exam_date = datetime.strptime(raw_date.strip(), fmt)
                    break
                except ValueError:
                    continue
        if exam_date is None or exam_date.date() < today:
            continue
        if best is None or exam_date < best[0]:
            best = (exam_date, snap.id, exam)
    if best is None:
        return None
    return best[1], best[2]


@app.post("/notifications/test")
def send_test_notification(request: Request):
    """Send a test notification to the requesting user only.

    Requires the same Firebase Bearer auth as /upload. Always stores an
    in-app notification (users/{uid}/notifications) so it appears in the
    bell centre; also sends a real FCM push when the user has a stored
    device token.
    """
    if db is None or exams_collection is None:
        raise HTTPException(
            status_code=503,
            detail="Firestore is not configured. Set FIREBASE_CREDENTIALS and restart the backend.",
        )

    decoded_token = _require_authenticated_user(request)
    user_id = decoded_token["uid"]

    now_monotonic = time.monotonic()
    last_sent = _last_test_notification_at.get(user_id, 0.0)
    if now_monotonic - last_sent < _TEST_NOTIFICATION_MIN_INTERVAL_SECONDS:
        raise HTTPException(
            status_code=429,
            detail="Wait a few seconds before sending another test notification.",
        )
    _last_test_notification_at[user_id] = now_monotonic

    profile_snapshot = db.collection("users").document(user_id).get()
    profile = (profile_snapshot.to_dict() or {}) if profile_snapshot.exists else {}

    raw_name = (
        profile.get("firstName")
        or profile.get("displayName")
        or decoded_token.get("name")
        or ""
    )
    first_name = str(raw_name).strip().split()[0] if str(raw_name).strip() else ""

    next_exam = _next_upcoming_exam(user_id)
    exam_id = next_exam[0] if next_exam else None
    exam = next_exam[1] if next_exam else {}
    exam_title = str(exam.get("exam_title") or "").strip()
    reporting_time = str(exam.get("reporting_time") or "").strip()

    title = "Test notification"
    greeting = f"Hi {first_name} — " if first_name else ""
    body = f"{greeting}this is how Examora reminders will look."
    if exam_title:
        body += f" Next up: {exam_title}"
        if reporting_time:
            body += f", reporting {reporting_time}"
        body += "."

    notification = {
        "userId": user_id,
        "examId": exam_id,
        "type": "test",
        "category": "exams",
        "title": title,
        "body": body,
        "createdAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "read": False,
        "details": {
            "examTitle": exam_title,
            "reportingTime": reporting_time,
        },
    }
    db.collection("users").document(user_id).collection("notifications").add(notification)

    token = profile.get("notificationToken")
    if not token:
        return {
            "sent": False,
            "stored": True,
            "reason": "no_token",
        }

    payload = {"type": "test", "url": "/notifications"}
    if exam_id:
        payload["examId"] = exam_id
    sent = send_push(token, title, body, payload)
    result: dict[str, Any] = {"sent": sent, "stored": True}
    if not sent:
        result["reason"] = "push_failed"
    return result
