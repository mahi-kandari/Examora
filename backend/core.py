import hashlib
import math

from PIL import Image, ImageEnhance
import numpy as np
import json
import re
import os
import io
import logging
from datetime import date as _date

import fitz  # PyMuPDF - PDF text layer + rendering
import requests

# Load .env here too (not only in main.py) so the extractor sees the
# API keys even when imported on its own. Root .env first, then
# backend/.env with override — backend/.env takes precedence.
try:
    from pathlib import Path as _Path
    from dotenv import load_dotenv as _load_dotenv
    _backend_dir = _Path(__file__).resolve().parent
    _load_dotenv(_backend_dir.parent / ".env")
    _load_dotenv(_backend_dir / ".env", override=True)
except ImportError:
    pass

# Heavy local-only engines (easyocr, pytesseract, cv2, ollama) are
# imported lazily inside the methods that need them, so a cloud
# deployment using OCR.space + Groq does not need them installed.

# Configure logging so you can debug later if something breaks
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)


# ---------- DOCUMENT LIST NORMALISATION ----------
_ID_OPTIONS = [
    ("Aadhaar Card", re.compile(r"\baadha?ar\b", re.IGNORECASE)),
    ("PAN Card", re.compile(r"\bpan(?:\s*card)?\b", re.IGNORECASE)),
    ("Driving License", re.compile(r"\bdriving\s+licen[cs]e\b", re.IGNORECASE)),
    ("Voter ID", re.compile(r"\b(?:voter\s*(?:id|card)|epic(?:\s*card)?)\b", re.IGNORECASE)),
    ("College ID", re.compile(r"\b(?:college|institute|university|student)\s*(?:id|identity)(?:\s*card)?\b", re.IGNORECASE)),
    # Passport, but never "passport size photo".
    ("Passport", re.compile(r"\bpassport\b(?!\s*(?:size|sized|photo))", re.IGNORECASE)),
]
_ADMIT_CARD = re.compile(r"\b(?:admit\s*card|hall\s*ticket)\b", re.IGNORECASE)
_GENERIC_ID = re.compile(r"\b(?:photo\s*)?(?:id|identity)(?:\s*(?:proof|card))?\b|\bidentity\s+proof\b", re.IGNORECASE)
_ID_FILLER = re.compile(
    r"\b(?:one|any|either|original|valid|photo|id|identity|proof|card|cards|document|documents|"
    r"government|govt|issued|following|of|the|a|an|or|and|bring|carry|with|in|originals?)\b",
    re.IGNORECASE,
)


def _id_options_in(item):
    found = []
    for label, pattern in _ID_OPTIONS:
        match = pattern.search(item)
        if match:
            found.append((match.start(), label))
    return [label for _, label in sorted(found)]


def _is_id_only_item(item, options):
    """True when the item is only about photo-ID alternatives."""
    if not options and not _GENERIC_ID.search(item):
        return False
    rest = item
    for _, pattern in _ID_OPTIONS:
        rest = pattern.sub(" ", rest)
    rest = _ID_FILLER.sub(" ", rest)
    return re.sub(r"[^a-z]", " ", rest, flags=re.IGNORECASE).strip() == ""


def normalize_required_documents(documents):
    """
    Collapse photo-ID alternatives into ONE checklist item.

    Admit cards ask for one ID from a list ("any one of Aadhaar / Driving
    Licence / PAN"); expanding the alternatives into separate items reads
    as "bring all of them". Returns e.g.
    "One original photo ID (Aadhaar Card or Driving License)" as a single
    entry (no commas, so comma-separated editing never re-splits it).
    Distinct mandatory items stay separate; near-duplicates are removed.
    """
    if isinstance(documents, str):
        raw = documents.split(",")
    elif isinstance(documents, list):
        raw = [item for item in documents if isinstance(item, str)]
    else:
        return documents
    items = [item.strip() for item in raw if item.strip()]

    id_options = []
    id_item_count = 0
    first_id_index = -1
    kept = []
    for item in items:
        options = _id_options_in(item)
        if _is_id_only_item(item, options):
            if first_id_index == -1:
                first_id_index = len(kept)
            id_item_count += 1
            for option in options:
                if option not in id_options:
                    id_options.append(option)
            kept.append(None)
        else:
            kept.append(item)

    if id_item_count:
        if len(id_options) >= 2:
            merged = "One original photo ID (" + " or ".join(id_options) + ")"
        elif len(id_options) == 1:
            only_item = next(
                (item for item in items if _is_id_only_item(item, _id_options_in(item))), None
            )
            if id_item_count == 1 and only_item and not _GENERIC_ID.search(only_item):
                merged = only_item
            else:
                merged = f"Original photo ID: {id_options[0]}"
        else:
            merged = "One original photo ID"
        kept[first_id_index] = merged

    seen = set()
    deduped = []
    for item in kept:
        if not item:
            continue
        key = re.sub(r"[^a-z0-9]+", " ", item.lower()).strip()
        if not key or key in seen:
            continue
        seen.add(key)
        deduped.append(item)

    # The admit card is always required and always first. Extraction
    # sometimes omits it (it IS the card being read) or buries it mid-list.
    admit_index = next(
        (i for i, item in enumerate(deduped) if _ADMIT_CARD.search(item)), -1
    )
    if admit_index == -1:
        result = ["Admit Card / Hall Ticket"] + deduped
    else:
        result = [deduped[admit_index]] + [
            item
            for i, item in enumerate(deduped)
            if i != admit_index and not _ADMIT_CARD.search(item)
        ]
    return result[:12]



# ---------- INSTRUCTION NORMALISATION ----------
# Board cards often print one instruction as a sentence followed by a
# comma list ("carry only a blue pen, pencil, eraser, scale, ...").
# Models split that list into one-word "instructions". Merge fragments
# back into the previous complete instruction deterministically.
_INSTRUCTION_VERBS = {
    "must", "carry", "bring", "wear", "report", "reach", "arrive",
    "do", "not", "allowed", "permitted", "prohibited", "keep",
    "ensure", "check", "show", "produce", "enter", "leave",
    "switch", "avoid", "follow", "use", "write", "fill", "sign",
}
_INSTRUCTION_PRIORITY = re.compile(
    r"gate|report|reach|arrive|admit card|identity|document|uniform|prohibited|not permitted|not allowed",
    re.IGNORECASE,
)


def _is_instruction_fragment(item):
    words = re.findall(r"[A-Za-z']+", item)
    if not words:
        return True
    first = item.lstrip("-•* ").split(None, 1)[0] if item.strip() else ""
    lowercase_start = first[:1].islower()
    has_verb = any(word.lower() in _INSTRUCTION_VERBS for word in words)
    # Short list items ("pencil", "geometry instruments") and lowercase
    # continuations are fragments. A short complete order with a verb
    # ("Wear school uniform.") stays its own instruction.
    if lowercase_start and not has_verb:
        return True
    if len(words) < 4 and not has_verb:
        return True
    return False


def normalize_instructions(instructions):
    """Merge fragmented instructions into complete sentences.

    Fragments (<4 words with no verb, or lowercase continuations) join
    the previous instruction with commas. Duplicates drop, cap is 8,
    and gate/reporting/document instructions survive the cap.
    """
    if isinstance(instructions, str):
        raw = [instructions]
    elif isinstance(instructions, list):
        raw = [item for item in instructions if isinstance(item, str)]
    else:
        return instructions
    merged = []
    for item in raw:
        cleaned = re.sub(r"\s+", " ", item).strip(" -•*")
        if not cleaned:
            continue
        if merged and _is_instruction_fragment(cleaned):
            fragment = cleaned.rstrip(".")
            previous = merged[-1].rstrip()
            if re.match(r"(?i)^(and|or|with|in|on|at|to|for)\b", fragment):
                merged[-1] = previous.rstrip(".") + " " + fragment + "."
            else:
                merged[-1] = previous.rstrip(".") + ", " + fragment + "."
        else:
            merged.append(cleaned)
    deduped = []
    seen = set()
    for item in merged:
        key = re.sub(r"[^a-z0-9]+", " ", item.lower()).strip()
        if key and key not in seen:
            seen.add(key)
            deduped.append(item)
    if len(deduped) > 8:
        priority = [i for i, item in enumerate(deduped) if _INSTRUCTION_PRIORITY.search(item)]
        keep = set(priority[:8])
        for i in range(len(deduped)):
            if len(keep) >= 8:
                break
            keep.add(i)
        deduped = [item for i, item in enumerate(deduped) if i in sorted(keep)]
    return deduped[:8]


# ---------- LLM OUTPUT VALIDATION ----------
# The model must return exactly these 10 keys. Anything else is stripped,
# types are validated/coerced, and every string/list is length-capped, so
# a prompt-injected or malfunctioning model cannot smuggle extra fields
# (userId, status, ...) or unbounded text into Firestore.
EXTRACTED_KEYS = [
    'exam_title', 'exam_date', 'exam_start_time', 'reporting_time',
    'center', 'gate_details', 'required_documents',
    'extracted_instructions', 'ocr_confidence', 'exams',
]
_STRING_LIMITS = {
    'exam_title': 200,
    'exam_date': 32,
    'exam_start_time': 32,
    'reporting_time': 32,
    'center': 500,
    'gate_details': 300,
}
_LIST_LIMITS = {
    # field -> (max items, max chars per item)
    'required_documents': (12, 200),
    'extracted_instructions': (24, 500),
}
MAX_PDF_PAGES = 10

# ---------- EXTRACTION PIPELINE CONFIG ----------
# EXTRACTION_MODE:
#   auto  (default) cloud APIs when their keys are set, local otherwise
#   cloud OCR.space + Groq (falls back to local on any API failure)
#   local EasyOCR + Ollama only, never calls the cloud APIs
# Keys come from the environment only (.env locally, host env vars in
# production) — never hardcode them.
OCR_SPACE_URL = "https://api.ocr.space/parse/image"
GROQ_URL = "https://api.groq.com/openai/v1/chat/completions"
# llama-3.3-70b-versatile was retired from Groq's free tier (Aug 2026)
# and now 404s; gpt-oss-120b is the current free-tier replacement.
GROQ_DEFAULT_MODEL = "openai/gpt-oss-120b"
_GROQ_RETIRED_MODELS = {
    "llama-3.3-70b-versatile": GROQ_DEFAULT_MODEL,
    "llama-3.1-70b-versatile": GROQ_DEFAULT_MODEL,
    "llama3-70b-8192": GROQ_DEFAULT_MODEL,
    "llama-3.1-8b-instant": "openai/gpt-oss-20b",
    "llama3-8b-8192": "openai/gpt-oss-20b",
    "mixtral-8x7b-32768": GROQ_DEFAULT_MODEL,
    "gemma2-9b-it": "openai/gpt-oss-20b",
}


def groq_model():
    """Configured Groq model, with retired IDs mapped to replacements.

    A stale GROQ_MODEL in .env (e.g. the retired llama-3.3-70b-versatile)
    must not 404 every extraction, so known-retired IDs are swapped with
    a warning instead of being sent to the API.
    """
    model = (os.getenv("GROQ_MODEL") or "").strip() or GROQ_DEFAULT_MODEL
    replacement = _GROQ_RETIRED_MODELS.get(model.lower())
    if replacement:
        logger.warning(
            "GROQ_MODEL=%s is retired on Groq; using %s instead. "
            "Update GROQ_MODEL in your .env to silence this.",
            model, replacement,
        )
        return replacement
    return model


# ---------- TIME NORMALISATION (24-hour storage) ----------
# Times are stored as 24-hour "HH:MM" everywhere. The old 12-hour
# strings lost their meridiem in the wild ("2:00 PM" -> "02:00"), which
# silently turned afternoon exams into 2 AM plans. Display layers
# format back to 12-hour with AM/PM.
_TIME_RE = re.compile(r"^(\d{1,2})[:.](\d{2})\s*([AaPp])\.?[Mm]\.?$|^(\d{1,2})[:.](\d{2})$")


def normalize_time_24h(value):
    """'2:00 PM' -> '14:00', '14:00' -> '14:00', '02:00' -> '02:00'.

    Returns None for anything that is not a plausible clock time.
    A bare 12-hour-looking value keeps its hour here; the source-text
    meridiem check below is what repairs a dropped PM.
    """
    if not isinstance(value, str):
        return None
    match = _TIME_RE.match(value.strip())
    if not match:
        return None
    if match.group(3):  # explicit meridiem
        hour, minute = int(match.group(1)), int(match.group(2))
        if not 1 <= hour <= 12 or minute > 59:
            return None
        hour %= 12
        if match.group(3).upper() == "P":
            hour += 12
    else:
        hour, minute = int(match.group(4)), int(match.group(5))
        if hour > 23 or minute > 59:
            return None
    return f"{hour:02d}:{minute:02d}"


def _source_time_24h(raw_text, label_patterns):
    """First labelled time WITH meridiem in the card text, as 24h.

    Deterministic ground truth: if the card says "Reporting Time
    2:00 PM", that beats whatever the LLM returned.
    """
    for pattern in label_patterns:
        match = re.search(pattern, raw_text, re.IGNORECASE)
        if match:
            normalized = normalize_time_24h(
                f"{match.group(1)}:{match.group(2)} {match.group(3)}"
            )
            if normalized:
                return normalized
    return None


_TIME_WITH_MERIDIEM = r"(\d{1,2})[:.](\d{2})\s*([AP]M)"
_SOURCE_TIME_PATTERNS = {
    "reporting_time": [
        r"reporting\s*(?:/\s*)?(?:entry\s*)?time(?:\s*at\s*cent(?:re|er))?[^0-9]{0,30}?" + _TIME_WITH_MERIDIEM,
        r"entry\s*time\s*at\s*cent(?:re|er)[^0-9]{0,30}?" + _TIME_WITH_MERIDIEM,
        r"reporting\s*time[^0-9]{0,30}?" + _TIME_WITH_MERIDIEM,
        r"gate\s*entry\s*time[^0-9]{0,30}?" + _TIME_WITH_MERIDIEM,
        r"(?:must\s+)?report\b[^.\n]{0,60}?\bby\s+" + _TIME_WITH_MERIDIEM,
        r"reach\s+the\s+(?:exam\s+)?cent(?:re|er)\s+by\s+" + _TIME_WITH_MERIDIEM,
    ],
    "exam_start_time": [
        r"time\s*of\s*test[^0-9]{0,30}?" + _TIME_WITH_MERIDIEM,
        r"exam(?:ination)?\s*time[^0-9]{0,30}?" + _TIME_WITH_MERIDIEM,
        r"(?:exam(?:ination)?|test)\s+(?:will\s+)?start(?:s)?\s+at\s+" + _TIME_WITH_MERIDIEM,
        r"shift\s*time[^0-9]{0,30}?" + _TIME_WITH_MERIDIEM,
    ],
    "gate_closing": [
        r"gate\s*clos(?:e|es|ing|ure)(?:\s*time)?(?:\s*of\s*cent(?:re|er))?[^0-9]{0,30}?" + _TIME_WITH_MERIDIEM,
        r"entry\s+gate\s+will\s+close\s+at\s+" + _TIME_WITH_MERIDIEM,
        r"gate\s+will\s+close\s+at\s+" + _TIME_WITH_MERIDIEM,
    ],
}


def repair_times_from_source(data, raw_text):
    """Override LLM times with labelled meridiem times from the card.

    Only fires when the card text itself carries AM/PM next to a label,
    so it can fix a dropped PM ("02:00" for a 2:00 PM reporting) but
    never invents a meridiem the card did not state.
    """
    if not raw_text:
        return data
    for field in ("reporting_time", "exam_start_time"):
        source = _source_time_24h(raw_text, _SOURCE_TIME_PATTERNS[field])
        if source and data.get(field) != source:
            logger.info(
                "Time repair: %s %r -> %r (meridiem from card text).",
                field, data.get(field), source,
            )
            data[field] = source
    gate = _source_time_24h(raw_text, _SOURCE_TIME_PATTERNS["gate_closing"])
    if gate:
        data["gate_details"] = f"Gate closes at {gate}"
    return data
# OCR.space free tier rejects files over 1 MB; stay safely under it.
OCR_SPACE_MAX_BYTES = 950_000
# A PDF text layer with at least this many characters is trusted as-is
# and OCR is skipped entirely.
PDF_TEXT_LAYER_MIN_CHARS = 200


def extraction_mode():
    mode = os.getenv("EXTRACTION_MODE", "auto").strip().lower()
    return mode if mode in ("auto", "cloud", "local") else "auto"


def _env_timeout(name, default):
    try:
        return max(5, min(120, int(os.getenv(name, default))))
    except (TypeError, ValueError):
        return default


def _use_cloud_ocr():
    return extraction_mode() != "local" and bool(os.getenv("OCR_SPACE_API_KEY"))


def _use_cloud_llm():
    return extraction_mode() != "local" and bool(os.getenv("GROQ_API_KEY"))


def _clean_string(value, limit):
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        value = str(value)
    if not isinstance(value, str):
        return None  # nested objects/lists are never valid scalar fields
    value = value.strip()[:limit]
    return value or None


def _clean_string_list(value, max_items, max_chars):
    if value is None:
        return None
    if isinstance(value, str):
        value = [value]
    if not isinstance(value, list):
        return None
    items = []
    for item in value:
        cleaned = _clean_string(item, max_chars)
        if cleaned:
            items.append(cleaned)
        if len(items) >= max_items:
            break
    return items


def _clean_confidence(value):
    """ocr_confidence uses a 0-1 scale (0.70/0.85/0.95 in the prompt).

    A 0-100 value from the model is rescaled; anything else is dropped.
    """
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, str):
        try:
            value = float(value.strip().rstrip('%'))
        except ValueError:
            return None
    if not isinstance(value, (int, float)) or not math.isfinite(value):
        return None
    value = float(value)
    if 1.0 < value <= 100.0:
        value /= 100.0
    return max(0.0, min(1.0, value))


MAX_BOARD_EXAM_ROWS = 20

def _clean_exam_date(value):
    """Normalise a board-row date to YYYY-MM-DD, or None."""
    if not isinstance(value, str):
        return None
    text = value.strip()
    match = re.match(r"^(\d{4})-(\d{1,2})-(\d{1,2})$", text)
    if match:
        year, month, day = (int(match.group(i)) for i in (1, 2, 3))
    else:
        match = re.match(r"^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$", text)
        if not match:
            return None
        day, month, year = (int(match.group(i)) for i in (1, 2, 3))
    try:
        return _date(year, month, day).isoformat()
    except ValueError:
        return None



_PAGE_MARKER = re.compile(
    r"\[\s*page\s*\d+\s*(?:of|/)\s*\d+\s*\]|\bpage\s*\d+\s*(?:of|/)\s*\d+\b"
    r"|-{2,}\s*page\s*\d+\s*-{2,}",
    re.IGNORECASE,
)
_FURNITURE_LINE = re.compile(
    r"(registration\s*(?:number|no\.?)\s*[:\-]?\s*\d+.*\bip\s*address\b|"
    r"\bip\s*address\s*[:\-]?\s*\d{1,3}(?:\.\d{1,3}){3}\b|"
    r"\bdate\s*and\s*time\s*[:\-]?\s*\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\b.*\d{1,2}[:.]\d{2}|"
    r"\b(?:downloaded|generated|printed)\s*(?:on|at)\b.*\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})",
    re.IGNORECASE,
)
_FURNITURE_WORDS = re.compile(
    r"\b(?:page|ip\s*address|registration|download(?:ed)?|generated|printed|date\s*and\s*time)\b",
    re.IGNORECASE,
)
# A line carrying real exam content must never be dropped wholesale just
# because a page footer landed on the same OCR line (OCR sometimes
# returns a whole page with few/no line breaks). Such lines only lose
# the furniture substrings.
_SUBSTANTIVE_WORDS = re.compile(
    r"\b(?:examination|exam|test|course|subject|venue|reporting|"
    r"gate\s*closing|cent(?:re|er)|admit\s*card|hall\s*ticket|"
    r"date\s*sheet|shift)\b",
    re.IGNORECASE,
)
_FURNITURE_SUBSTRINGS = [
    _PAGE_MARKER,
    re.compile(
        r"\bregistration\s*(?:number|no\.?)\s*[:\-]?\s*\d+\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\bip\s*address\s*[:\-]?\s*\d{1,3}(?:\.\d{1,3}){3}\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\bdate\s*and\s*time\s*[:\-]?\s*"
        r"\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\s+"
        r"\d{1,2}[:.]\d{2}(?::\d{2})?\s*(?:[AP]M)?\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(?:downloaded|generated|printed)\s*(?:on|at)\b\s*[:\-]?\s*"
        r"\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}"
        r"(?:\s+\d{1,2}[:.]\d{2}(?::\d{2})?\s*(?:[AP]M)?)?\b",
        re.IGNORECASE,
    ),
]


def _strip_furniture_substrings(line):
    for pattern in _FURNITURE_SUBSTRINGS:
        line = pattern.sub(" ", line)
    return re.sub(r"\s+", " ", line).strip(" -|:,")


def strip_document_furniture(text):
    """Remove repeated page headers/footers before any parsing.

    Scanned multi-page cards repeat a download header on every page
    ("Registration Number ... IP Address ... Date and Time ...
    [Page N of M]"). Left in, each repetition looks like a dated
    table row and a single exam becomes a fake date sheet. Strip
    those lines, page markers, and exact repeated furniture lines;
    keep the first copy of any other repeated line.

    A long line, or one carrying exam keywords, is never dropped
    whole: OCR can collapse a page into few lines with the footer
    glued onto real content, and dropping it would blank the whole
    extraction. Those lines only lose the furniture substrings.
    """
    if not text:
        return text or ""
    lines = [re.sub(r"\s+", " ", line).strip() for line in text.splitlines()]
    counts = {}
    for line in lines:
        key = _PAGE_MARKER.sub("", line).strip().lower()
        if key:
            counts[key] = counts.get(key, 0) + 1
    out, kept = [], set()
    for line in lines:
        if not line:
            continue
        substantive = len(line) > 160 or bool(_SUBSTANTIVE_WORDS.search(line))
        if _FURNITURE_LINE.search(line) and not substantive:
            continue
        key = _PAGE_MARKER.sub("", line).strip().lower()
        if counts.get(key, 0) >= 2 and _FURNITURE_WORDS.search(line) \
                and not substantive:
            continue
        if key in kept and counts.get(key, 0) >= 2:
            continue
        kept.add(key)
        line = _strip_furniture_substrings(line)
        if line:
            out.append(line)
    return "\n".join(out)


_SUBJECT_STOPWORDS = {
    "and", "the", "date", "time", "post", "code", "roll", "number", "no",
    "exam", "examination", "candidate", "name", "dob", "birth",
    "advertisement", "advt", "dated", "issued", "application",
    "registration", "centre", "center", "reporting", "gate", "closing",
    "subject", "subjects", "day", "shift", "morning", "evening",
    "page", "pm", "am", "ip", "address", "download", "downloaded",
    "generated", "printed",
}
_SUBJECT_REJECT_PHRASES = re.compile(
    r"\b(?:post\s*code|advertisement|advt\.?|date\s*of\s*birth|d\.?o\.?b\.?|"
    r"roll\s*(?:no|number)|registration|application|reporting\s*time|"
    r"gate\s*closing|date\s*and\s*time|ip\s*address|page\s*\d+)\b"
    r"|\[\s*page\b|\d{1,3}(?:\.\d{1,3}){3}"
    r"|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}"
    r"|\d{1,2}[:.]\d{2}(?:\s*[AP]M)?\b|\b[AP]M\b",
    re.IGNORECASE,
)
_BOARD_EVIDENCE = re.compile(
    r"\b(?:date\s*sheet|datesheet|subject\s*(?:code|name)|"
    r"day\s*and\s*date|date\s*and\s*day)\b",
    re.IGNORECASE,
)
_EXCLUDED_DATE_LABEL = re.compile(
    r"\b(?:d\.?o\.?b\.?|date\s*of\s*birth|advertisement|advt\.?|dated|"
    r"issued|issue\s*date|application|applied|registration\s*date|"
    r"notification)\b",
    re.IGNORECASE,
)


def _is_plausible_subject(subject):
    """A board subject is a real subject name, never card furniture.

    Rejects stopword-only fragments ("and"), code-only values,
    and labels such as "Post Code 17" that a generic date scan
    can mistake for a subject row on single-exam cards.
    """
    if not subject or not isinstance(subject, str):
        return False
    text = re.sub(r"\s+", " ", subject).strip(" -–—|:,")
    alpha = len(re.sub(r"[^A-Za-z]", "", text))
    if alpha < 3:
        return False
    if _SUBJECT_REJECT_PHRASES.search(text):
        return False
    words = re.findall(r"[A-Za-z]+", text.lower())
    if not words:
        return False
    meaningful = [w for w in words if w not in _SUBJECT_STOPWORDS]
    if not meaningful or sum(len(w) for w in meaningful) < 3:
        return False
    # Digits-heavy strings (times, page markers, codes) are not subjects.
    if len(re.findall(r"\d", text)) > max(4, alpha // 2):
        return False
    return True


def _has_board_evidence(raw_text):
    return bool(raw_text and _BOARD_EVIDENCE.search(raw_text))


def validate_exam_rows(value, explicit_board=False):
    """Validate optional board date-sheet rows from the LLM.

    Each row is exactly {subject, date, start_time, reporting_time}
    with 24-hour times. Rows are capped, de-duplicated on
    subject+date, and sorted by date. Fewer than two valid rows is
    not a board card, so it collapses to an empty list and the
    single-exam path stays in charge.
    """
    if not isinstance(value, list):
        return []
    rows = []
    seen = set()
    for item in value[:MAX_BOARD_EXAM_ROWS * 2]:
        if not isinstance(item, dict):
            continue
        subject = _clean_string(
            item.get("subject") or item.get("title") or item.get("exam_title"), 200
        )
        exam_date = _clean_exam_date(item.get("date") or item.get("exam_date"))
        if not subject or not exam_date or not _is_plausible_subject(subject):
            continue
        key = (subject.lower(), exam_date)
        if key in seen:
            continue
        seen.add(key)
        rows.append({
            "subject": subject,
            "date": exam_date,
            "start_time": normalize_time_24h(item.get("start_time") or item.get("exam_start_time")),
            "reporting_time": normalize_time_24h(item.get("reporting_time")),
        })
        if len(rows) >= MAX_BOARD_EXAM_ROWS:
            break
    rows.sort(key=lambda row: (row["date"], row["start_time"] or "", row["subject"].lower()))
    if len(rows) < 2:
        return []
    # Multi-exam means distinct subjects in one exam window.
    # Dates years apart are advertisement/DOB artefacts, not a
    # board table (unless the card explicitly says date sheet).
    if len({row["subject"].lower() for row in rows}) < 2:
        return []
    # Identical-date rows are a board table only with explicit
    # date-sheet evidence and distinct plausible subjects (above).
    # Repeated page headers share one date and one slot.
    if len({row["date"] for row in rows}) == 1 and not explicit_board:
        return []
    if not explicit_board:
        # Collapse identical date+reporting+start slots: repetitions
        # of one exam, not separate subjects.
        slots = {}
        for row in rows:
            slots.setdefault(
                (row["date"], row["reporting_time"], row["start_time"]), row
            )
        rows = list(slots.values())
        if len(rows) < 2:
            return []
        first = _date.fromisoformat(rows[0]["date"])
        last = _date.fromisoformat(rows[-1]["date"])
        if (last - first).days > 120:
            return []
    return rows


_MONTHS = {name: index + 1 for index, name in enumerate(
    ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
)}
_BOARD_DATE_RE = re.compile(
    r"\b(?:(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})"
    r"|(\d{4})-(\d{1,2})-(\d{1,2})"
    r"|(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{4}))\b",
    re.IGNORECASE,
)
_BOARD_SKIP = re.compile(
    r"\b(?:date\s*sheet|admit\s*card|hall\s*ticket|roll\s*(?:no|number)|"
    r"candidate|centre|center|reporting|gate|instructions?|subject\s*code)\b",
    re.IGNORECASE,
)


def parse_board_rows_from_text(raw_text):
    """Deterministic fallback for CBSE/board date-sheet tables.

    Board cards list one subject per line/row with its date. When the
    LLM misses the table (common with the small local model), recover
    rows directly: a line carrying a date plus a plausible subject.
    Only 2+ distinct subject+date rows count, so an ordinary
    single-exam card never becomes multi-exam by accident.
    """
    raw_text = strip_document_furniture(raw_text)
    if not raw_text:
        return []
    rows = []
    for raw_line in raw_text.splitlines():
        line = re.sub(r"\s+", " ", raw_line).strip(" |\t")
        if len(line) < 8:
            continue
        match = _BOARD_DATE_RE.search(line)
        if not match:
            continue
        # Never treat DOB / advertisement / issue / application
        # dates as exam rows.
        if _EXCLUDED_DATE_LABEL.search(line[:match.end()]):
            continue
        if match.group(1):
            exam_date = _clean_exam_date(
                f"{match.group(3)}-{int(match.group(2)):02d}-{int(match.group(1)):02d}"
            )
        elif match.group(4):
            exam_date = _clean_exam_date(
                f"{match.group(4)}-{int(match.group(5)):02d}-{int(match.group(6)):02d}"
            )
        else:
            exam_date = _clean_exam_date(
                f"{match.group(9)}-{_MONTHS[match.group(8).lower()[:3]]:02d}-{int(match.group(7)):02d}"
            )
        if not exam_date:
            continue
        # Subject = the line with date, times, weekday and table
        # furniture removed. Prefer text after the date (typical
        # "15-02-2027 Monday English Core" layout), else before it.
        after = line[match.end():].strip(" -–—|:,")
        before = line[:match.start()].strip(" -–—|:,")
        subject = after if len(re.sub(r"[^A-Za-z]", "", after)) >= 3 else before
        subject = re.sub(
            r"\b(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|"
            r"Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b", " ", subject, flags=re.IGNORECASE,
        )
        subject = re.sub(r"\b\d{1,2}[:.]\d{2}\s*(?:[AP]M)?\b", " ", subject, flags=re.IGNORECASE)
        subject = re.sub(r"^\d{1,4}\s+", "", subject)  # subject code column
        subject = re.sub(r"\s+", " ", subject).strip(" -–—|:,")
        if _BOARD_SKIP.search(subject) or not _is_plausible_subject(subject):
            continue
        if len(subject) > 80:
            continue
        time_match = re.search(r"\b(\d{1,2}[:.]\d{2}\s*[AP]M)\b", line, re.IGNORECASE)
        rows.append({
            "subject": subject,
            "date": exam_date,
            "start_time": normalize_time_24h(time_match.group(1)) if time_match else None,
            "reporting_time": None,
        })
    explicit = _has_board_evidence(raw_text)
    validated = validate_exam_rows(rows, explicit_board=explicit)
    # Deterministic fallback only with board evidence, or a
    # clear table of 3+ plausible DISTINCT subject+date rows. Generic dates
    # on a single-exam card must never invent a board card.
    if not explicit and len(validated) < 3:
        return []
    return validated


def repair_board_rows(data, raw_text):
    """Fill/merge board rows and repair each row's meridiem.

    LLM rows win; the deterministic table parser only fills in when
    the LLM found fewer than two. Shared reporting/start times fill
    row gaps, and a row time that is exactly 12 hours behind the
    shared afternoon time gets its dropped PM restored.
    """
    raw_text = strip_document_furniture(raw_text)
    rows = validate_exam_rows(
        data.get("exams") or [], explicit_board=_has_board_evidence(raw_text)
    )
    if len(rows) < 2:
        rows = parse_board_rows_from_text(raw_text)
    shared_start = data.get("exam_start_time")
    shared_reporting = data.get("reporting_time")
    for row in rows:
        for key, shared in (("start_time", shared_start), ("reporting_time", shared_reporting)):
            value = row.get(key)
            if not value and shared:
                row[key] = shared
            elif value and shared:
                hour = int(value[:2]); shared_hour = int(shared[:2])
                if shared_hour >= 12 and hour == shared_hour - 12:
                    row[key] = f"{hour + 12:02d}:{value[3:]}"
    data["exams"] = rows if len(rows) >= 2 else []
    if data["exams"]:
        logger.info("Board date-sheet card: %d exam rows detected.", len(data["exams"]))
    return data


# ---------- DETERMINISTIC SINGLE-EXAM FALLBACK ----------
# Tabular NTA/SWAYAM-style cards print one row under a header row
# (Course | Date of Examination | Time of Test | Reporting / Entry
# Time at Centre | Gate Closing Time of Centre | Venue of the Test),
# so label and value are NOT adjacent in OCR text. When the LLM
# fails or returns blank, recover the logistics directly from that
# row instead of presenting an empty review form. Only fills fields
# the LLM left empty; never invents a board date sheet.
_TIME_TOKEN = re.compile(r"\b(\d{1,2})[:.](\d{2})\s*([AP]M)\b", re.IGNORECASE)
_DATE_TOKEN = re.compile(r"\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b")
_EXCLUDED_DATE_CONTEXT = re.compile(
    r"\b(?:date\s*of\s*birth|d\.?o\.?b\.?|issue\s*date|issued|"
    r"advertisement|advt\.?|notification|registration\s*date|"
    r"application\s*date|date\s*and\s*time|downloaded|generated|printed)\b",
    re.IGNORECASE,
)


def _token_time(match):
    return normalize_time_24h(
        f"{match.group(1)}:{match.group(2)} {match.group(3)}"
    )


def parse_single_exam_from_text(raw_text):
    """Recover single-exam logistics from card text, or {}.

    Handles labelled layout ("Date of Examination: 17.06.2026",
    "Time of Test: 03.00 PM to 06.00 PM") and the tabular NTA row
    (headers first, then course/mode/date/shift/time-range/
    reporting/gate/venue values in order). Past exam dates are
    kept as printed; nothing here rejects them.
    """
    text = strip_document_furniture(raw_text)
    if not text:
        return {}
    flat = re.sub(r"\s+", " ", text)
    found = {}

    # Course/title: "(code) - Android Mobile Application Development"
    # in the table row, else a labelled course/subject/post line.
    match = re.search(
        r"\(\s*[A-Za-z]{2,}\d[\w]*\s*\)\s*[-\u2013]\s*(.+?)"
        r"(?=\s+(?:CBT|OMR)\b|\s+\d{1,2}[-/.]\d{1,2}[-/.]\d{4}\b|$)",
        flat,
    )
    if not match:
        match = re.search(
            r"\b(?:course(?:\s*code\s*&\s*name|\s*name)?|subject|"
            r"post\s*applied\s*for|exam(?:ination)?\s*name|test\s*name)"
            r"\s*[:\-]\s*(.+?)"
            r"(?=\s+(?:mode|date|shift|time|reporting|gate|venue|cent(?:re|er))\b"
            r"|\s+\d{1,2}[-/.]\d{1,2}[-/.]\d{4}\b|$)",
            flat, re.IGNORECASE,
        )
    if match:
        title = re.sub(r"\s+", " ", match.group(1)).strip(" -|:,")
        # A header-only capture ("& Name Mode of Exam ...") is not a title.
        if len(title) >= 4 and not re.search(
            r"\b(?:mode\s*of\s*exam|date\s*of\s*examination)\b",
            title, re.IGNORECASE,
        ):
            found["exam_title"] = title[:200]

    # Exam date: labelled first, else the first date after the
    # "Date of Examination/Test" header that is not a DOB/issue/
    # download date. The tabular value row follows the header row.
    date_value = None
    labelled = re.search(
        r"\b(?:date\s*of\s*(?:examination|test|exam)|exam(?:ination)?\s*date)"
        r"\b[^0-9]{0,40}?(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b",
        flat, re.IGNORECASE,
    )
    if labelled:
        date_value = _clean_exam_date(
            f"{labelled.group(3)}-{int(labelled.group(2)):02d}-{int(labelled.group(1)):02d}"
        )
    if not date_value:
        header = re.search(
            r"\bdate\s*of\s*(?:examination|test|exam)\b", flat, re.IGNORECASE
        )
        search_from = header.end() if header else 0
        for cand in _DATE_TOKEN.finditer(flat, search_from):
            context = flat[max(0, cand.start() - 40):cand.start()]
            if _EXCLUDED_DATE_CONTEXT.search(context):
                continue
            date_value = _clean_exam_date(
                f"{cand.group(3)}-{int(cand.group(2)):02d}-{int(cand.group(1)):02d}"
            )
            if date_value:
                break
    if date_value:
        found["exam_date"] = date_value

    # Times: a range is start/end. In the tabular row the next two
    # times after the range are reporting then gate closing (the
    # header order); labelled times anywhere win over that sequence.
    range_match = re.search(
        r"\b(\d{1,2})[:.](\d{2})\s*([AP]M)\s*(?:to|[-\u2013])\s*"
        r"(\d{1,2})[:.](\d{2})\s*([AP]M)\b",
        flat, re.IGNORECASE,
    )
    following = []
    if range_match:
        start = normalize_time_24h(
            f"{range_match.group(1)}:{range_match.group(2)} {range_match.group(3)}"
        )
        end = normalize_time_24h(
            f"{range_match.group(4)}:{range_match.group(5)} {range_match.group(6)}"
        )
        if start:
            found["exam_start_time"] = start
        if end:
            found["exam_end_time"] = end
        following = [
            _token_time(m)
            for m in _TIME_TOKEN.finditer(flat, range_match.end())
        ]
        following = [t for t in following if t]
    reporting = _source_time_24h(flat, _SOURCE_TIME_PATTERNS["reporting_time"])
    gate = _source_time_24h(flat, _SOURCE_TIME_PATTERNS["gate_closing"])
    if not reporting and following and re.search(
        r"\breporting\b", flat, re.IGNORECASE
    ):
        reporting = following[0]
    if not gate and len(following) >= 2 and re.search(
        r"\bgate\s*closing\b", flat, re.IGNORECASE
    ):
        gate = following[1]
    if reporting:
        found["reporting_time"] = reporting
    if gate:
        found["gate_details"] = f"Gate closes at {gate}"
    if "exam_start_time" not in found:
        start = _source_time_24h(flat, _SOURCE_TIME_PATTERNS["exam_start_time"])
        if start:
            found["exam_start_time"] = start

    # Venue: "(CENTRECODE) - NAME ADDRESS ... PIN" in the table row,
    # else a labelled venue/centre value, else the address-like text
    # after the gate time up to its PIN code.
    venue = None
    match = re.search(
        r"\(\s*[A-Z]{2}\d{3,}\s*\)\s*[-\u2013]\s*(.+?)"
        r"(?=\s+(?:admit\s*card\s*issue|director|registration)\b|$)",
        flat,
    )
    if match:
        venue = match.group(1)
    if not venue:
        match = re.search(
            r"\b(?:venue(?:\s*of\s*the\s*test)?|exam(?:ination)?\s*cent(?:re|er)|"
            r"test\s*cent(?:re|er))\s*[:\-]\s*(.+?)"
            r"(?=\s+(?:admit\s*card\s*issue|director|registration|"
            r"reporting|gate\s*closing)\b|$)",
            flat, re.IGNORECASE,
        )
        if match and len(match.group(1).strip()) >= 10:
            venue = match.group(1)
    if venue:
        venue = re.sub(r"\s+", " ", venue).strip(" -|:,;")
        venue = re.sub(r";\s*-\s*(\d{6})\b", r"-\1", venue)
        pin = re.search(r"\b\d{6}\b", venue)
        if pin:
            venue = venue[:pin.end()]
        # Drop a trailing header fragment if OCR glued rows together.
        venue = re.split(
            r"\s+(?:course\s*code|date\s*of\s*examination)\b",
            venue, flags=re.IGNORECASE,
        )[0].strip(" -|:,;")
        if len(venue) >= 10:
            found["center"] = venue[:500]
    return found


def _is_essentially_blank(data):
    """True when a review form would show (almost) nothing.

    Board cards with real rows are never blank. A single exam needs
    at least two of title/date/start/centre to be worth reviewing;
    below that the honest answer is a clear read error, not an
    empty form presented as a successful extraction.
    """
    if not isinstance(data, dict):
        return True
    if data.get("exams"):
        return False
    filled = sum(
        1 for key in ("exam_title", "exam_date", "exam_start_time", "center")
        if data.get(key)
    )
    return filled < 2


EXTRACTION_BLANK_MESSAGE = (
    "We couldn't read the exam details from this document. "
    "Try a clearer photo or PDF, or enter the details manually."
)


def validate_extracted_data(data):
    """Return a dict with exactly the 10 known keys, validated/coerced."""
    if not isinstance(data, dict):
        data = {}
    clean = {}
    for key in EXTRACTED_KEYS:
        value = data.get(key)
        if key in ("exam_start_time", "reporting_time"):
            # Stored 24-hour; unparseable values are dropped, not kept
            # as ambiguous strings the planner would misread.
            clean[key] = normalize_time_24h(value) if isinstance(value, str) else None
        elif key in _STRING_LIMITS:
            clean[key] = _clean_string(value, _STRING_LIMITS[key])
        elif key in _LIST_LIMITS:
            max_items, max_chars = _LIST_LIMITS[key]
            clean[key] = _clean_string_list(value, max_items, max_chars)
        elif key == "exams":
            clean[key] = validate_exam_rows(value)
        else:  # ocr_confidence
            clean[key] = _clean_confidence(value)
    if clean.get("extracted_instructions") is not None:
        clean["extracted_instructions"] = normalize_instructions(
            clean["extracted_instructions"]
        )
    # Gate details: rewrite any embedded 12-hour time to 24-hour so
    # "Gate closes at 2:40 PM" is stored as "Gate closes at 14:40".
    gate = clean.get("gate_details")
    if gate:
        def _gate_time(match):
            normalized = normalize_time_24h(match.group(0))
            return normalized or match.group(0)
        clean["gate_details"] = re.sub(
            r"\b\d{1,2}[:.]\d{2}\s*[AP]M\b", _gate_time, gate, flags=re.IGNORECASE
        )
    return clean


class ExamExtractor:
    """
    The Final Core Engine for Examora.
    Handles PDFs and Images automatically.
    """
    def __init__(self):
        # EasyOCR loads lazily on first local use: cloud/text-layer
        # extractions never pay its startup cost or need it installed.
        self._reader = None
        logger.info(
            "ExamExtractor ready (mode=%s, cloud_ocr=%s, cloud_llm=%s).",
            extraction_mode(), _use_cloud_ocr(), _use_cloud_llm(),
        )

    @property
    def reader(self):
        if self._reader is None:
            import easyocr

            logger.info("Initializing EasyOCR (gpu=True detects Metal/CUDA)...")
            self._reader = easyocr.Reader(['en'], gpu=True)
            logger.info("EasyOCR ready.")
        return self._reader

    # ---------- PDF TO IMAGE CONVERTER (In-Memory) ----------
    def _pdf_to_numpy(self, pdf_path, dpi=300, page_number=0):
        """
        Opens a PDF, renders the requested page at 300 DPI,
        and returns a NumPy array (RGB) that EasyOCR can read directly.
        """
        doc = fitz.open(pdf_path)
        try:
            page = doc[page_number]
            # Scale matrix: 300 DPI = 300/72 zoom factor
            mat = fitz.Matrix(dpi / 72, dpi / 72)
            pix = page.get_pixmap(matrix=mat)
            # Convert pixmap to PIL Image, then to NumPy
            img_data = pix.tobytes("png")
            img = Image.open(io.BytesIO(img_data))
            return np.array(img)
        except Exception as e:
            logger.error(f"Failed to convert PDF page {page_number + 1} to image: {e}")
            raise e
        finally:
            doc.close()

    def _pdf_to_numpy_all_pages(self, pdf_path, dpi=300):
        """
        Renders every page in a PDF to NumPy arrays for page-by-page OCR.
        """
        doc = fitz.open(pdf_path)
        try:
            page_count = len(doc)
        finally:
            doc.close()
        if page_count > MAX_PDF_PAGES:
            raise ValueError(
                f"PDF has {page_count} pages; only the first {MAX_PDF_PAGES} "
                "pages of an admit card can be processed. "
                "Upload a shorter PDF."
            )
        return [self._pdf_to_numpy(pdf_path, dpi=dpi, page_number=index) for index in range(page_count)]

    # ---------- IMAGE PREPROCESSING (for Tesseract fallback) ----------
    def _preprocess_image(self, image_input):
        """
        Accepts either a file path (string) or a NumPy array.
        Converts to grayscale, increases contrast, applies binary threshold.
        Returns a PIL Image.
        """
        if isinstance(image_input, str):
            img = Image.open(image_input).convert('L')
        else:  # Assume it's a NumPy array
            img = Image.fromarray(image_input).convert('L')
        
        import cv2

        enhancer = ImageEnhance.Contrast(img)
        img = enhancer.enhance(2.5)  # Boost contrast
        open_cv_image = np.array(img)
        # Otsu's thresholding
        _, thresh = cv2.threshold(open_cv_image, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
        return Image.fromarray(thresh)

    # ---------- PDF NATIVE TEXT LAYER ----------
    def _pdf_text_layer(self, pdf_path):
        """Text embedded in the PDF itself, or '' if there is too little.

        Most digitally-issued admit cards carry a real text layer;
        reading it is instant, free and more accurate than any OCR.
        Scanned PDFs return near-empty text and fall through to OCR.
        """
        doc = fitz.open(pdf_path)
        try:
            if len(doc) > MAX_PDF_PAGES:
                raise ValueError(
                    f"PDF has {len(doc)} pages; only the first {MAX_PDF_PAGES} "
                    "pages of an admit card can be processed. "
                    "Upload a shorter PDF."
                )
            page_texts = []
            for index, page in enumerate(doc, start=1):
                text = page.get_text("text").strip()
                if text:
                    page_texts.append(f"--- Page {index} ---\n{text}")
        finally:
            doc.close()
        combined = "\n".join(page_texts).strip()
        # Judge the text layer AFTER stripping page furniture: some
        # scanned cards carry a text layer that is only the repeated
        # download header/footer on every page (the card itself is an
        # image). Trusting that skips OCR and extraction sees nothing
        # but page markers, so it must fall through to OCR instead.
        stripped = strip_document_furniture(combined)
        letters = sum(ch.isalpha() for ch in stripped)
        if len(stripped) >= PDF_TEXT_LAYER_MIN_CHARS and letters >= 100 \
                and _DATE_TOKEN.search(stripped):
            logger.info("PDF text layer used (%d characters); OCR skipped.", len(stripped))
            return stripped
        if combined:
            logger.info(
                "PDF text layer too thin after furniture strip "
                "(%d chars); falling through to OCR.", len(stripped),
            )
        return ""

    # ---------- OCR.SPACE (CLOUD OCR) ----------
    def _compress_image_bytes(self, image):
        """JPEG bytes for a PIL image, shrunk under the OCR.space cap."""
        image = image.convert("RGB")
        max_dim = 2200
        if max(image.size) > max_dim:
            image.thumbnail((max_dim, max_dim), Image.LANCZOS)
        for quality in (88, 80, 72, 62, 52, 42):
            buffer = io.BytesIO()
            image.save(buffer, format="JPEG", quality=quality, optimize=True)
            data = buffer.getvalue()
            if len(data) <= OCR_SPACE_MAX_BYTES:
                return data
            # Still too big: shrink dimensions and retry.
            image = image.resize(
                (max(400, int(image.width * 0.8)), max(400, int(image.height * 0.8))),
                Image.LANCZOS,
            )
        return data

    def _ocr_space_request(self, filename, data, content_type):
        """One OCR.space call. Returns text, raises on any failure."""
        response = requests.post(
            OCR_SPACE_URL,
            headers={"apikey": os.environ["OCR_SPACE_API_KEY"]},
            files={"file": (filename, data, content_type)},
            data={
                "language": "eng",
                "OCREngine": "2",  # better on documents/tables
                "scale": "true",
                "isTable": "true",
            },
            timeout=_env_timeout("OCR_SPACE_TIMEOUT_SECONDS", 60),
        )
        response.raise_for_status()
        payload = response.json()
        if payload.get("IsErroredOnProcessing"):
            raise RuntimeError(
                f"OCR.space error: {payload.get('ErrorMessage') or payload.get('ErrorDetails')}"
            )
        results = payload.get("ParsedResults") or []
        text = "\n".join(
            (item.get("ParsedText") or "").strip() for item in results
        ).strip()
        if len(text) < 20:
            raise RuntimeError("OCR.space returned too little text.")
        return text

    def _extract_text_ocr_space(self, file_path):
        """Cloud OCR for images and scanned PDFs (per-page, compressed)."""
        if file_path.lower().endswith(".pdf"):
            # Render at 200 DPI: sharp enough for OCR, small enough
            # to compress under 1 MB per page.
            arrays = self._pdf_to_numpy_all_pages(file_path, dpi=200)
            page_texts = []
            for index, array in enumerate(arrays, start=1):
                data = self._compress_image_bytes(Image.fromarray(array))
                text = self._ocr_space_request(f"page-{index}.jpg", data, "image/jpeg")
                page_texts.append(f"--- Page {index} ---\n{text}")
            return "\n".join(page_texts).strip()
        with Image.open(file_path) as image:
            data = self._compress_image_bytes(image)
        return self._ocr_space_request("admit-card.jpg", data, "image/jpeg")

    # ---------- OCR PIPELINE (Unified for PDFs & Images) ----------
    def extract_text(self, file_path):
        """
        1. PDF native text layer when present (no OCR at all).
        2. OCR.space when cloud mode + key (fallback: local).
        3. Local EasyOCR, then Tesseract.
        """
        if file_path.lower().endswith(".pdf"):
            text = self._pdf_text_layer(file_path)
            if text:
                return text
        if _use_cloud_ocr():
            try:
                text = self._extract_text_ocr_space(file_path)
                logger.info("OCR.space extracted %d characters.", len(text))
                return text
            except Exception as e:
                logger.warning("OCR.space failed (%s); falling back to local OCR.", e)
        return self._extract_text_local(file_path)

    def _extract_text_local(self, file_path):
        """
        Detects file type. If PDF, renders to image first.
        Primary: EasyOCR. Fallback: Tesseract.
        """
        logger.info(f"Processing file: {file_path}")
        
        # 1. Convert to image array(s) if PDF
        if file_path.lower().endswith('.pdf'):
            logger.info("PDF detected. Rendering all pages to images...")
            image_arrays = self._pdf_to_numpy_all_pages(file_path)
        else:
            image_arrays = [file_path]  # Pass the path string for images

        # 2. Try EasyOCR page by page
        page_texts = []
        for page_index, ocr_input in enumerate(image_arrays, start=1):
            try:
                result = self.reader.readtext(ocr_input, detail=0, paragraph=True)
                page_text = " ".join(result).strip()
                logger.info(f"EasyOCR extracted {len(page_text)} characters from page {page_index}.")
            except Exception as e:
                logger.error(f"EasyOCR failed on page {page_index}: {e}")
                page_text = ""

            page_texts.append(f"--- Page {page_index} ---\n{page_text}".strip())

        text_easy = "\n".join(page_texts).strip()

        # 3. If EasyOCR gave too little, fallback to Tesseract using the first page only
        if len(text_easy) < 20:
            logger.info("EasyOCR output too short. Falling back to Tesseract on the first page with preprocessing.")
            try:
                first_page_input = image_arrays[0]
                # Preprocess the first page only (works for both path string and numpy array)
                import pytesseract

                processed_img = self._preprocess_image(first_page_input)
                # --psm 6 = Assume a single uniform text block
                text_tess = pytesseract.image_to_string(processed_img, config='--psm 6')
                text_tess = text_tess.strip()
                logger.info(f"Tesseract extracted {len(text_tess)} characters.")
                return text_tess
            except Exception as e:
                logger.error(f"Tesseract fallback failed: {e}")
                return text_easy  # Return whatever EasyOCR got from all pages
        else:
            return text_easy

    # ---------- LLM STRUCTURED EXTRACTION ----------
    def parse_to_json(self, raw_text):
        """
        Structures raw text into the exact 10-field schema.
        Groq when cloud mode + key (fallback: local Ollama qwen2.5:3b).
        Output always passes the same Phase 1 validator either way.
        """
        raw_text = strip_document_furniture(raw_text)
        system_prompt = """
You are a high-precision data extractor for ANY Indian examination admit card.

STRICT OUTPUT FORMAT RULE:
Return a FLAT JSON object. 
DO NOT create any nested objects (like "center": { "building_name": ... }).
The key "center" must have a STRING value, like this:
"center": "JAI ARIHANT GROUP OF INSTITUTIONS, BARELLIY ROAD, HALDUCHAUR HALDWANI UTTARAKHAND-263142"

Your JSON keys must be exactly these:
exam_title, exam_date, exam_start_time, reporting_time, center, gate_details, required_documents, extracted_instructions, ocr_confidence, exams

PARSING RULES (Follow strictly):

1. exam_title: Look for "Course", "Post Applied For", "Exam", "Test". Extract the specific title (e.g., "Android Development", "Technician Grade-II").

2. exam_date: Look for "Date of Test", "Exam Date". Convert: DD-MM-YYYY → YYYY-MM-DD . Repair OCR: "017zzoig" → "01-09-2019".

3. exam_start_time: Look for time range like "3.00 PM – 5.00 PM". Extract ONLY the START time. ALWAYS output 24-hour "HH:MM": "3.00 PM" → "15:00", "9.00 AM" → "09:00". NEVER output AM/PM, NEVER drop the PM (an afternoon exam is 15:00, not 03:00).

4. reporting_time: Look for "Reporting Time" or "Gate Entry Time". ALWAYS output 24-hour "HH:MM": "2:00 PM" → "14:00". If OCR noise like "Q1.0/ PM" → convert to "13:00". If missing, infer 60 min before start.

5. center (CRITICAL - MUST BE A STRING):
   - Combine the venue name + full address into ONE comma-separated string.
   - Format: "Name, Street, Locality, City, State, PIN".
   - Example: "iON DIGITALZone iDZ Vishnupur, 555 Indira institute of techology, vishnupuri gate, Nanded, Maharashtra 431601".
   - DO NOT split into building_name, street_address, city, etc.
   - DO NOT include names of officials (Dr., Director, Invigilator, Controller).

6. gate_details: Look for "Gate Closure Time" or gate numbers. Extract as a string with a 24-hour time (e.g., "Gate closes at 14:40" for 2:40 PM).

7. required_documents: Return LIST of physical items student must carry, one entry per thing to pack. Include only items the card actually asks for, e.g.:
- Admit Card / Hall Ticket (always required)
- Passport size photo
- Ball Point Transparent Pen
- Water bottle
ALTERNATIVES ARE ONE ITEM: when the card says "one of the following", "any one of", "either ... or", or lists ID proofs (Aadhaar Card, PAN Card, Driving License, Passport, Voter ID, College ID), the student brings only ONE of them. Collapse them into a SINGLE entry naming the options with "or" and NO commas:
"One original photo ID (Aadhaar Card or Driving License)"
NEVER output each ID option as its own entry. NEVER write "Original valid photo ID proof: Aadhaar Card" plus a separate "Driving License" entry.
If only one ID is named, write "Original photo ID: Aadhaar Card".
Distinct mandatory items stay as separate entries. No duplicates. Maximum 12 entries.
Reject: roll number, application number, signature.

8. extracted_instructions: Maximum 8 instructions.
Create short exam-day instructions summary points for students. Do NOT copy admit card paragraphs. Convert into simple actions.
EACH instruction must be ONE complete, meaningful sentence. NEVER split a comma list into separate entries: "carry only a blue pen, pencil, eraser, scale, sharpener, geometry instruments, colours, brushes" is ONE instruction, not eight. One-word or lowercase fragments ("pencil", "eraser") are never valid instructions.
Use: "You must..." , "Carry..." , "Do not..." 
Include only: reporting time, gate closing, required items,  prohibited items, dress rules, important exam rules
Example: "You shall not be permitted after gate closing", "You must reach the centre before {gate closing time}. Entry is not allowed after gate closing."
Remove: legal text, page details, eligibility text, generic warnings, word "Candidates". "The Admit Card is provisional, subject to satisfying the eligibility conditions as given in the Prospectus/Information Bulletin","Candidates are advised to verify the location of the test venue, a day in advance so that they do not face any problem on the day of the test"

9. exams (BOARD DATE-SHEET CARDS ONLY): CBSE/ICSE/state-board admit cards often list a TABLE of many subject exams on one card, sharing one centre and reporting time. If the card contains a date-sheet table with 2 or more subject rows, return "exams" as a list with one object per row:
   Ignore repeated page headers/footers, [Page N of M] markers, registration-number/IP-address lines and download timestamps; they are never exam rows or subjects.
{"subject": "English Core", "date": "2027-02-15", "start_time": "10:30", "reporting_time": "09:30"}
- subject: subject name only (include subject code only if printed with the name).
- date: that row's date as YYYY-MM-DD.
- start_time/reporting_time: 24-hour "HH:MM" for that row; use the shared card time when the table has one common time; null if truly unknown. NEVER drop PM.
- Include EVERY table row, including optional subjects; the student unchecks subjects they do not have.
- For an ordinary single-exam card, return "exams": [].
- NEVER use date of birth, advertisement/notification date, issue date, or application date as an exam row, and never return labels like "Post Code" or fragments like "and" as subjects. Only real subject names from an actual subject table count.
- The flat fields above still describe the FIRST/next exam and the shared centre/documents.

10. ocr_confidence: 0.95 if clear text, 0.85 if some noise, 0.70 if heavy noise.

OUTPUT FORMAT: ONLY valid JSON. No extra text. Use null for missing fields.
"""
        
        messages = [
            {'role': 'system', 'content': system_prompt},
            {'role': 'user', 'content': f"Extract from this OCR text:\n{raw_text}"},
        ]
        if len(re.sub(r"[^A-Za-z]", "", raw_text)) < 20:
            # Nothing readable reached the parser (e.g. a scan whose
            # only text was page furniture). Say so plainly instead
            # of returning an empty dict that renders as a blank
            # review form. main.py surfaces ValueError messages.
            raise ValueError(EXTRACTION_BLANK_MESSAGE)
        if _use_cloud_llm():
            # One retry: a transient Groq failure or an empty-JSON
            # reply must not blank the whole extraction. The
            # deterministic fallback in _finalize_parsed may already
            # rescue a blank reply, in which case no retry is spent.
            for attempt in (1, 2):
                try:
                    result = self._finalize_parsed(
                        self._parse_with_groq(messages), raw_text
                    )
                except Exception as e:
                    logger.warning(
                        "Groq attempt %d failed (%s).", attempt, e
                    )
                    continue
                if not _is_essentially_blank(result):
                    return result
                logger.warning(
                    "Groq attempt %d returned essentially blank fields.",
                    attempt,
                )
            logger.warning("Groq blank/failed twice; trying Ollama/fallback.")
        try:
            result = self._finalize_parsed(
                self._parse_with_ollama(messages), raw_text
            )
        except Exception as e:
            logger.error(f"LLM parsing failed: {e}")
            # Deterministic recovery from the card text itself; if
            # even that finds nothing, the blank check below raises
            # a clear error instead of a blank success.
            result = self._finalize_parsed({}, raw_text)
        if _is_essentially_blank(result):
            raise ValueError(EXTRACTION_BLANK_MESSAGE)
        return result

    @staticmethod
    def _finalize_parsed(data, raw_text=""):
        raw_text = strip_document_furniture(raw_text)
        # Exactly the 10 known keys, types validated/coerced, extra
        # keys stripped, strings/lists capped (see validator above).
        data = validate_extracted_data(data)
        # Normalise a DD.MM.YYYY-style exam date to ISO storage; an
        # unparseable value is kept rather than blanked.
        cleaned_date = _clean_exam_date(data.get("exam_date"))
        if cleaned_date:
            data["exam_date"] = cleaned_date
        # Deterministic single-exam recovery for any logistics the
        # LLM left empty (or when it failed outright): tabular
        # NTA/SWAYAM rows parse reliably without the model. Only
        # missing fields are filled, so a good LLM result is
        # untouched. Skipped for board cards, whose flat fields the
        # LLM/board parser already own.
        if not data.get("exams"):
            fallback = parse_single_exam_from_text(raw_text)
            filled = []
            for key in ("exam_title", "exam_date", "exam_start_time",
                        "reporting_time", "center", "gate_details"):
                if not data.get(key) and fallback.get(key):
                    data[key] = fallback[key]
                    filled.append(key)
            if filled:
                logger.info(
                    "Deterministic fallback filled: %s", ", ".join(filled)
                )
                if data.get("required_documents") is None:
                    data["required_documents"] = []
                if data.get("ocr_confidence") is None:
                    data["ocr_confidence"] = 0.85
                # No end-time field in the schema; surface it with
                # the gate note when the fallback supplied the times.
                end_time = fallback.get("exam_end_time")
                if end_time and "exam_start_time" in filled:
                    gate = data.get("gate_details")
                    note = f"exam ends at {end_time}"
                    data["gate_details"] = (
                        f"{gate}; {note}" if gate and note not in gate
                        else (gate or f"Exam ends at {end_time}")
                    )
        # The card's own labelled AM/PM times beat the LLM: repairs a
        # dropped PM before anything is stored or planned from.
        data = repair_times_from_source(data, raw_text)
        # Board date-sheet table: validate/merge rows, repair row
        # meridiems, deterministic table parse if the LLM missed it.
        data = repair_board_rows(data, raw_text)
        # Collapse ID alternatives ("Aadhaar OR Driving Licence") into
        # one checklist item even if the model expanded them.
        if data.get('required_documents') is not None:
            data['required_documents'] = normalize_required_documents(
                data['required_documents']
            )
        return data

    @staticmethod
    def _parse_with_groq(messages):
        model = groq_model()
        response = requests.post(
            GROQ_URL,
            headers={
                "Authorization": f"Bearer {os.environ['GROQ_API_KEY']}",
                "Content-Type": "application/json",
            },
            json={
                "model": model,
                "messages": messages,
                "temperature": 0,
                "response_format": {"type": "json_object"},
            },
            timeout=_env_timeout("GROQ_TIMEOUT_SECONDS", 30),
        )
        response.raise_for_status()
        message = response.json()["choices"][0]["message"]
        # gpt-oss is a reasoning model: its chain-of-thought arrives in
        # a separate "reasoning" field and content holds only the JSON
        # (response_format json_object is supported). Never parse the
        # reasoning field; tolerate code fences / stray prose in content.
        content = (message.get("content") or "").strip()
        if not content:
            raise RuntimeError("Groq returned empty content.")
        content = re.sub(r"^```(?:json)?\s*|\s*```$", "", content)
        try:
            parsed = json.loads(content)
        except json.JSONDecodeError:
            start, end = content.find("{"), content.rfind("}")
            if start == -1 or end <= start:
                raise
            parsed = json.loads(content[start:end + 1])
        logger.info("Groq (%s) structured the extraction.", model)
        return parsed

    @staticmethod
    def _parse_with_ollama(messages):
        import ollama

        response = ollama.chat(
            model=os.getenv("OLLAMA_MODEL", "qwen2.5:3b"),
            messages=messages,
            format='json',  # CRITICAL: Forces strict JSON
        )
        return json.loads(response['message']['content'])

    # ---------- CONFIDENCE SCORING (High/Low) ----------
    def score_confidence(self, data):
        """
        Takes the extracted dict, adds a 'confidence' key with per-field scores.
        High: matches regex or has strong keywords.
        Low: null, too short, or just numbers.
        """
        conf = {}
        date_pattern = r'^\d{4}-\d{2}-\d{2}$'
        time_pattern = r'^([01][0-9]|2[0-3]):[0-5][0-9]$'  # stored 24-hour

        for key, value in data.items():
            if key == 'ocr_confidence':  # Skip scoring the confidence field itself
                continue
            if value is None:
                conf[key] = 'low'
                continue
            if isinstance(value, list):
                conf[key] = 'high' if len(value) > 0 else 'low'
                continue
            if isinstance(value, str):
                if key == 'exam_date':
                    conf[key] = 'high' if re.match(date_pattern, value) else 'low'
                elif key in ['exam_start_time', 'reporting_time']:
                    conf[key] = 'high' if re.match(time_pattern, value) else 'low'
                elif key == 'center':
                    # Must have at least 3 commas and some letters
                    if value.count(',') >= 3 and re.search(r'[a-zA-Z]', value):
                        conf[key] = 'high'
                    else:
                        conf[key] = 'low'
                else:
                    # General text: must have > 3 chars and at least one letter
                    if len(value) > 3 and re.search(r'[a-zA-Z]', value):
                        conf[key] = 'high'
                    else:
                        conf[key] = 'low'
            else:
                conf[key] = 'low'
        
        # Inject the confidence map into the original data
        data['confidence'] = conf
        return data

    # ---------- MASTER ORCHESTRATOR (Now accepts PDFs) ----------
    def process_file(self, file_path):
        """
        The single method you call from the outside.
        Accepts PDF or Image path.
        Runs Render (if PDF) -> OCR -> LLM -> Confidence.
        Returns a fully structured dict ready for JSON/DB.
        """
        # 1. Extract raw text
        raw_text = strip_document_furniture(self.extract_text(file_path))
        if len(re.sub(r"[^A-Za-z]", "", raw_text)) < 20 and _use_cloud_ocr():
            # One OCR retry: a transient empty cloud read should not
            # become a blank exam. Keep whichever read has more text.
            logger.warning("OCR returned almost no text; retrying once.")
            try:
                retry_text = strip_document_furniture(
                    self.extract_text(file_path)
                )
                if len(retry_text) > len(raw_text):
                    raw_text = retry_text
            except Exception as e:
                logger.warning("OCR retry failed (%s).", e)
        
        # 2. Parse to JSON
        parsed_data = self.parse_to_json(raw_text)
        
        # 3. Add confidence scores
        final_data = self.score_confidence(parsed_data)

        # 3a. Regex fallback for missing center and reporting_time
        if final_data.get('center') is None:
            center_match = re.search(r'(?:Venue|Centre)\s*[:\-]?\s*(.{1,100})', raw_text, re.IGNORECASE | re.DOTALL)
            if center_match:
                final_data['center'] = center_match.group(1).strip()[:500] or None

        if final_data.get('reporting_time') is None:
            reporting_match = re.search(
                r'(?:Reporting Time|Gate Entry Time)\s*[:\-]?\s*([0-1]?\d[:.]\d{2}\s*[AP]M)',
                raw_text,
                re.IGNORECASE,
            )
            if reporting_match:
                final_data['reporting_time'] = normalize_time_24h(reporting_match.group(1))
        
        # 3b. Never present an essentially blank extraction as a
        # successful review form; main.py turns this ValueError
        # into the user-facing error state.
        if _is_essentially_blank(final_data):
            raise ValueError(EXTRACTION_BLANK_MESSAGE)

        # 4. Never persist the full OCR text (personal admit-card
        # contents); keep only its length and hash for debugging.
        final_data['raw_ocr_text_length'] = len(raw_text)
        final_data['raw_ocr_text_sha256'] = hashlib.sha256(
            raw_text.encode('utf-8', errors='ignore')
        ).hexdigest()
        
        return final_data