"""Scheduled personalised notification engine.

`process_notifications()` scans confirmed exams (and date-sheet exams) and
decides which Examora notification types are due for each user, based on their
reminder intensity (Relaxed / Nervous), category preferences, quiet hours, and
the exam timeline.

The nine core types are plan ready, night-before document check, departure
reminder, leave-now, running late, reporting soon, gate closing, exam completed
and deadline/date sheet. Nervous timing additionally schedules the two plan
touchpoints in the 10.6 timing matrix (`heads_up` two days before and
`morning_glance` on waking); they are not part of the Relaxed schedule.

Each notification names the exam, centre, time or documents it is about. Sent
notifications are pushed via FCM (when the user has a device token) and stored
in the user's in-app notification centre at
``users/{uid}/notifications/{notificationId}``.

The decision logic lives in the pure function `due_notification_items(exam,
profile, now)` so it can be unit-tested without Firestore or the network.
`due_notifications()` remains as a backwards-compatible wrapper returning
``(key, title, body)`` tuples.
"""

import logging
import re
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import quote_plus

from firebase_admin import firestore

from backend.notifications import send_push

logger = logging.getLogger(__name__)

_DATE_FORMATS = ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%B %d, %Y")
_TIME_FORMATS = ("%I:%M %p", "%I:%M%p", "%H:%M")
_DEFAULT_QUIET_HOURS = "10:00 PM – 6:30 AM"

# Default category preferences mirror the notification settings screen.
_DEFAULT_CATEGORIES = {
    "departure": True,
    "documents": True,
    "deadlines": False,
    "exams": True,
}


# ------------------------------------------------------------------
# Parsing / formatting helpers
# ------------------------------------------------------------------
def _parse_date(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        return value
    if not isinstance(value, str) or not value.strip():
        return None
    for fmt in _DATE_FORMATS:
        try:
            return datetime.strptime(value.strip(), fmt)
        except ValueError:
            continue
    return None


def _combine(date_dt: datetime | None, time_str: Any) -> datetime | None:
    """Combine a date with a clock-time string ('02:00 PM', '14:00') → datetime."""
    if date_dt is None or not isinstance(time_str, str) or not time_str.strip():
        return None
    text = time_str.strip().upper()
    text = re.sub(r"([AP])\.?M\.?", r"\1M", text)
    text = re.sub(r"\s+", " ", text).replace(".", ":")
    for fmt in _TIME_FORMATS:
        try:
            parsed = datetime.strptime(text, fmt)
            return date_dt.replace(
                hour=parsed.hour, minute=parsed.minute, second=0, microsecond=0
            )
        except ValueError:
            continue
    return None


def _clock(value: datetime) -> str:
    """Format a datetime as '7:40 AM' (no leading zero, matches the design)."""
    return value.strftime("%I:%M %p").lstrip("0")


def _short_date(value: datetime) -> str:
    """Format a datetime as 'Thu, 8 Jan'."""
    return f"{value.strftime('%a')}, {value.day} {value.strftime('%b')}"


def _utc_iso(value: datetime) -> str:
    """Store timestamps as UTC ISO strings so Firestore ordering is chronological."""
    if value.tzinfo is None:
        value = value.astimezone()
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def _text(value: Any) -> str:
    return value.strip() if isinstance(value, str) else ""


def _first_name(profile: dict) -> str:
    name = _text(profile.get("firstName"))
    if name:
        return name.split()[0]
    display = _text(profile.get("displayName"))
    if display:
        return display.split()[0]
    email = _text(profile.get("email"))
    if "@" in email:
        local = email.split("@", 1)[0].strip()
        if local:
            return local.split(".")[0].split("_")[0]
    return ""


def _with_name(base: str, first_name: str) -> str:
    return f"{base}, {first_name}" if first_name else base


def _documents(exam: dict) -> list[str]:
    raw = exam.get("required_documents")
    if isinstance(raw, list):
        items = [str(item).strip() for item in raw if str(item).strip()]
    elif isinstance(raw, str):
        items = [item.strip() for item in raw.split(",") if item.strip()]
    else:
        items = []
    if not items:
        return ["Admit card", "ID card"]
    return items


def _lower_first(text: str) -> str:
    """Lowercase a leading simple capital without mangling acronyms like ID."""
    if not text:
        return text
    if text[0].isupper() and (len(text) == 1 or not text[1].isupper()):
        return text[0].lower() + text[1:]
    return text


def _documents_phrase(exam: dict, *, lower_first: bool = False) -> str:
    items = _documents(exam)
    if lower_first:
        items = [_lower_first(item) for item in items]
    else:
        items = [items[0], *(_lower_first(item) for item in items[1:])]
    if len(items) == 1:
        return items[0]
    if len(items) == 2:
        return f"{items[0]} and {items[1]}"
    return f"{', '.join(items[:-1])} and {items[-1]}"


def _centre(exam: dict) -> str:
    return (
        _text(exam.get("center_name"))
        or _text(exam.get("center"))
        or _text(exam.get("center_address")).split(",")[0].strip()
        or "your centre"
    )


_GATE_STOPWORDS = {
    "close", "closes", "closing", "closed", "closure",
    "open", "opens", "opening", "entry", "entrance", "time",
    "timing", "will", "is", "at", "for", "and", "to", "no",
    "the", "an", "your", "this", "that", "here", "there",
    "near", "by", "before", "after", "from", "than", "please",
    "use", "via", "through", "on", "in", "of", "am", "pm", "number",
}


def _gate_label(exam: dict) -> str:
    source = " ".join(
        part for part in (
            _text(exam.get("gate_details")),
            " ".join(exam.get("extracted_instructions") or [])
            if isinstance(exam.get("extracted_instructions"), list)
            else _text(exam.get("extracted_instructions")),
        )
        if part
    )
    for match in re.finditer(
        r"\bgate(?![A-Za-z])[\s-]*(?:no\.?\s*|number\s*)?([A-Za-z0-9]+)\b",
        source,
        flags=re.IGNORECASE,
    ):
        token = match.group(1)
        if token.lower() in _GATE_STOPWORDS:
            continue
        # Avoid treating a clock time ("Gate 9:15") as a gate number.
        if source[match.end():match.end() + 1] == ":":
            continue
        return f"Gate {token.upper() if token.isalpha() and len(token) == 1 else token}"
    return ""


def _location(exam: dict) -> str:
    centre = _centre(exam)
    gate = _gate_label(exam)
    if not gate or gate.lower() in centre.lower():
        return centre
    return f"{centre}, {gate}"


def _travel_minutes(exam: dict, depart_dt: datetime | None, arrive_dt: datetime | None) -> int | None:
    raw = exam.get("travel_minutes")
    if isinstance(raw, (int, float)) and not isinstance(raw, bool) and raw >= 0:
        return int(round(raw))
    if depart_dt is not None and arrive_dt is not None:
        diff = (arrive_dt - depart_dt).total_seconds() / 60
        if diff > 0:
            return int(round(diff))
    return None


def _gate_closing_dt(
    exam: dict,
    exam_date: datetime,
    report_dt: datetime | None,
) -> datetime | None:
    explicit = _combine(exam_date, exam.get("gate_closing_time"))
    if explicit is not None:
        return explicit

    source_parts = [
        _text(exam.get("gate_details")),
    ]
    instructions = exam.get("extracted_instructions")
    if isinstance(instructions, list):
        source_parts.append(" ".join(str(item) for item in instructions))
    else:
        source_parts.append(_text(instructions))
    source = " ".join(part for part in source_parts if part)
    match = re.search(
        r"(?:gate\b[^.\n]{0,50}(?:close|closing|closure)|closing\s+time)"
        r"[^.\n]{0,40}?(\d{1,2}[.:]\d{2}\s*(?:AM|PM)?)",
        source,
        flags=re.IGNORECASE,
    )
    if match:
        parsed = _combine(exam_date, match.group(1))
        if parsed is not None:
            return parsed

    if report_dt is not None:
        return report_dt + timedelta(minutes=45)
    return None


def _traffic_delay_minutes(exam: dict) -> int:
    """Return an estimated journey delay if the data records one."""
    for key in ("traffic_delay_minutes", "delay_minutes"):
        raw = exam.get(key)
        if isinstance(raw, (int, float)) and not isinstance(raw, bool) and raw > 0:
            return int(round(raw))

    travel = exam.get("travel_minutes")
    current = exam.get("current_travel_minutes")
    if (
        isinstance(travel, (int, float))
        and not isinstance(travel, bool)
        and isinstance(current, (int, float))
        and not isinstance(current, bool)
        and current - travel >= 10
    ):
        return int(round(current - travel))
    return 0


def _category_enabled(profile: dict, category: str) -> bool:
    prefs = profile.get("notificationCategories")
    if isinstance(prefs, dict) and category in prefs:
        return bool(prefs.get(category))
    return _DEFAULT_CATEGORIES.get(category, True)


def _parse_quiet_time(text: str) -> int | None:
    match = re.search(r"(\d{1,2})[:.](\d{2})\s*([AP]M)?", text, flags=re.IGNORECASE)
    if not match:
        return None
    hour = int(match.group(1))
    minute = int(match.group(2))
    meridiem = (match.group(3) or "").upper()
    if minute > 59:
        return None
    if meridiem:
        if hour < 1 or hour > 12:
            return None
        hour %= 12
        if meridiem == "PM":
            hour += 12
    elif hour > 23:
        return None
    return hour * 60 + minute


def _in_quiet_hours(value: Any, now: datetime) -> bool:
    if not isinstance(value, str) or not value.strip():
        return False
    if value.strip().lower() in {"off", "none", "disabled"}:
        return False
    matches = re.findall(r"\d{1,2}[:.]\d{2}\s*(?:[AP]M)?", value, flags=re.IGNORECASE)
    if len(matches) < 2:
        return False
    start = _parse_quiet_time(matches[0])
    end = _parse_quiet_time(matches[1])
    if start is None or end is None or start == end:
        return False
    current = now.hour * 60 + now.minute
    if start < end:
        return start <= current < end
    return current >= start or current < end


def _maps_url(exam: dict) -> str:
    query = (
        _text(exam.get("center_address"))
        or _text(exam.get("center_name"))
        or _text(exam.get("center"))
    )
    if not query:
        return ""
    return f"https://www.google.com/maps/search/?api=1&query={quote_plus(query)}"


def _notification_details(exam: dict, exam_date: datetime | None) -> dict:
    """Extra context stored for the expandable notification / in-app view."""
    report_dt = _combine(exam_date, exam.get("reporting_time"))
    depart_dt = _combine(exam_date, exam.get("safe_departure_time"))
    if depart_dt is None and report_dt is not None:
        depart_dt = report_dt - timedelta(minutes=30)
    arrive_dt = _combine(exam_date, exam.get("predicted_arrival_time"))
    gate_dt = _gate_closing_dt(exam, exam_date, report_dt) if exam_date else None
    return {
        "examTitle": _text(exam.get("exam_title")) or "Exam",
        "centre": _location(exam),
        "leaveBy": _clock(depart_dt) if depart_dt else "",
        "arriveBy": _clock(arrive_dt) if arrive_dt else "",
        "travelMinutes": _travel_minutes(exam, depart_dt, arrive_dt),
        "reportingTime": _clock(report_dt) if report_dt else "",
        "gateClosingTime": _clock(gate_dt) if gate_dt else "",
        "documents": _documents(exam),
        "mapQuery": _text(exam.get("center_address")) or _text(exam.get("center_name")) or _text(exam.get("center")),
        "mapUrl": _maps_url(exam),
    }



# ------------------------------------------------------------------
# Custom reminders (exam["reminders"] — user-saved + Success defaults)
# ------------------------------------------------------------------
_NIGHT_BEFORE_WORDS = ("night", "before", "pack", "document")


def _parse_iso_datetime(value: Any) -> datetime | None:
    """Parse an ISO datetime string into a naive local datetime."""
    if isinstance(value, datetime):
        parsed = value
    elif isinstance(value, str) and "T" in value:
        try:
            parsed = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
        except ValueError:
            return None
    else:
        return None
    if parsed.tzinfo is not None:
        parsed = parsed.astimezone().replace(tzinfo=None)
    return parsed.replace(second=0, microsecond=0)


def _custom_reminder_due_at(reminder: dict, exam_date: datetime) -> datetime | None:
    """When a saved reminder fires.

    Rule (also stated in the UI): the chosen time on the exam date, except
    evening (>= 5 PM) reminders whose label mentions night / before / pack /
    documents, which fire the previous evening. An explicit ISO
    ``scheduled_at`` / ``datetime`` always wins.
    """
    for field in ("scheduled_at", "datetime", "scheduledAt"):
        explicit = _parse_iso_datetime(reminder.get(field))
        if explicit is not None:
            return explicit
    label = _text(reminder.get("label"))
    raw_time = reminder.get("time")
    iso_time = _parse_iso_datetime(raw_time)
    if iso_time is not None:
        return iso_time
    due = _combine(exam_date, raw_time)
    if due is None:
        return None
    lowered = label.lower()
    if due.hour >= 17 and any(word in lowered for word in _NIGHT_BEFORE_WORDS):
        return due - timedelta(days=1)
    # Generated long-distance default: "Travel to {city} today" at 8 AM is
    # created for the day before the exam.
    if re.match(r"travel to .+ today$", lowered):
        return due - timedelta(days=1)
    return due


def _custom_reminder_items(
    exam: dict,
    exam_date: datetime,
    now: datetime,
    *,
    exam_title: str,
    report_time: str,
    centre: str,
    completed: bool,
) -> list[dict[str, Any]]:
    """Due custom reminders: fired once, within 6 hours of their time.

    The caller deduplicates against ``notifications_sent`` (key
    ``custom:{label}:{time}``, label/time normalised), applies the category
    toggle, stores the in-app notification, then pushes via FCM. Custom
    reminders are explicit user-set alarms, so they bypass quiet hours
    (like gate-closing); notifications-enabled and the category toggle
    still apply.
    """
    if completed:
        return []
    raw = exam.get("reminders")
    if not isinstance(raw, list):
        return []
    items: list[dict[str, Any]] = []
    seen_keys: set[str] = set()
    for reminder in raw:
        if not isinstance(reminder, dict):
            continue
        label = _text(reminder.get("label"))
        time_text = _text(reminder.get("time"))
        if not label or not time_text:
            continue
        due_at = _custom_reminder_due_at(reminder, exam_date)
        if due_at is None:
            continue
        if not (due_at <= now <= due_at + timedelta(hours=6)):
            continue
        key = f"custom:{label.strip().lower()}:{time_text.strip().upper()}"
        if key in seen_keys:
            continue
        seen_keys.add(key)
        body_parts = [exam_title]
        if report_time:
            body_parts.append(f"reporting {report_time}")
        if centre:
            body_parts.append(f"at {centre}")
        items.append({
            "key": key,
            "category": "exams",
            "bypass_quiet_hours": True,
            "title": label,
            "body": " — ".join([body_parts[0], ", ".join(body_parts[1:])]) + "."
            if len(body_parts) > 1 else f"{exam_title}.",
        })
    return items


# ------------------------------------------------------------------
# Pure decision logic (unit-testable)
# ------------------------------------------------------------------
def due_notification_items(
    exam: dict,
    profile: dict,
    now: datetime,
    next_exam: dict | None = None,
) -> list[dict[str, Any]]:
    """Return the notifications due for this exam at ``now``.

    Pure: no I/O. Each item has ``key``, ``title``, ``body`` and ``category``
    (departure / documents / deadlines / exams). The caller deduplicates against
    the exam's already-sent keys, checks category toggles and quiet hours, and
    delivers the notifications.
    """
    exam_date = _parse_date(exam.get("exam_date"))
    if exam_date is None:
        return []

    intensity = (profile.get("reminderIntensity") or "relaxed").strip().lower()
    first_name = _first_name(profile)
    exam_title = _text(exam.get("exam_title")) or "Exam"
    centre = _centre(exam)
    location = _location(exam)
    gate = _gate_label(exam)
    documents = _documents_phrase(exam)
    documents_mid = _documents_phrase(exam, lower_first=True)

    report_dt = _combine(exam_date, exam.get("reporting_time"))
    depart_dt = _combine(exam_date, exam.get("safe_departure_time"))
    if depart_dt is None and report_dt is not None:
        # Fallback per spec: reporting time minus 30 minutes.
        depart_dt = report_dt - timedelta(minutes=30)
    arrive_dt = _combine(exam_date, exam.get("predicted_arrival_time"))
    gate_dt = _gate_closing_dt(exam, exam_date, report_dt)

    days_until = (exam_date.date() - now.date()).days
    is_date_sheet = (
        exam.get("source") == "date_sheet"
        or exam.get("confirmation_status") is False
        or exam.get("admit_card_added") is False
    )
    confirmed = exam.get("confirmation_status") is not False and not is_date_sheet
    completed = bool(exam.get("completed")) or days_until < 0
    report_time = _clock(report_dt) if report_dt else ""
    leave_time = _clock(depart_dt) if depart_dt else ""
    gate_time = _clock(gate_dt) if gate_dt else ""
    travel_minutes = _travel_minutes(exam, depart_dt, arrive_dt)

    items: list[dict[str, Any]] = []

    # 1. Plan ready — straight after the admit card is read / plan confirmed.
    if confirmed and not completed and days_until >= 0:
        timing_parts = []
        if leave_time:
            timing_parts.append(f"leave by {leave_time}")
        if report_time:
            timing_parts.append(f"report by {report_time}")
        body = f"{_short_date(exam_date)} at {centre}"
        if timing_parts:
            body += f" — {', '.join(timing_parts)}"
        body += "."
        items.append({
            "key": "plan_ready",
            "category": "exams",
            "title": _with_name(f"Your {exam_title} plan is ready", first_name),
            "body": body,
        })

    # 1b. Two-days-before heads-up — Nervous timing schedule, 8:00 PM.
    if days_until == 2 and now.hour >= 20:
        body = f"{_short_date(exam_date)} at {centre}"
        timing_parts = []
        if leave_time:
            timing_parts.append(f"leave by {leave_time}")
        if report_time:
            timing_parts.append(f"report by {report_time}")
        if timing_parts:
            body += f" — {', '.join(timing_parts)}"
        body += f". Keep {documents_mid} together."
        items.append({
            "key": "heads_up",
            "category": "exams",
            "title": _with_name(f"{exam_title} is in two days", first_name),
            "body": body,
        })

    # 2. Night before — documents checklist at 8:00 PM.
    if days_until == 1 and now.hour >= 20:
        items.append({
            "key": "night_before",
            "category": "documents",
            "title": "Pack tonight, sleep easy",
            "body": f"{documents} — ready for tomorrow at {centre}.",
        })

    # 2b. Morning at a glance — Nervous timing schedule, 6:45 AM on waking.
    morning_cutoff = (
        depart_dt - timedelta(minutes=15) if depart_dt is not None else report_dt
    )
    if (
        days_until == 0
        and now >= exam_date.replace(hour=6, minute=45)
        and (morning_cutoff is None or now < morning_cutoff)
    ):
        if travel_minutes is not None and arrive_dt is not None:
            body = (
                f"About {travel_minutes} minutes to {centre}, arriving around "
                f"{_clock(arrive_dt)} — time to settle in."
            )
        elif travel_minutes is not None:
            body = f"About {travel_minutes} minutes to {centre}"
            if leave_time:
                body += f" — leave by {leave_time}"
            body += "."
        else:
            body = f"{exam_title} at {location}"
            morning_parts = []
            if leave_time:
                morning_parts.append(f"leave by {leave_time}")
            if report_time:
                morning_parts.append(f"report by {report_time}")
            if morning_parts:
                body += f" — {', '.join(morning_parts)}"
            body += "."
        items.append({
            "key": "morning_glance",
            "category": "departure",
            "title": f"Your {exam_title} morning",
            "body": body,
        })

    # 3. Departure reminder — 15 minutes before leaving.
    if (
        days_until == 0
        and depart_dt is not None
        and depart_dt - timedelta(minutes=15) <= now < depart_dt
    ):
        body_parts = []
        if report_time:
            body_parts.append(f"reporting {report_time}")
        if gate_time:
            body_parts.append(f"gate closes {gate_time}")
        body = f"{exam_title} at {location}"
        if body_parts:
            body += f" — {', '.join(body_parts)}"
        body += "."
        items.append({
            "key": "departure",
            "category": "departure",
            "title": _with_name(f"Leave by {leave_time}", first_name),
            "body": body,
        })

    # 4. Leave now — at the recommended departure time.
    if (
        days_until == 0
        and depart_dt is not None
        and now >= depart_dt
        and (report_dt is None or now < report_dt)
    ):
        about = (
            f"About {travel_minutes} minutes from home"
            if travel_minutes is not None
            else "Head straight from home"
        )
        gate_part = f", in through {gate}" if gate else ""
        report_part = f" — reporting is {report_time}." if report_time else "."
        items.append({
            "key": "leave_now",
            "category": "departure",
            "title": f"Time to head to {centre}",
            "body": f"{about}{gate_part}{report_part}",
        })

    # 5. Running late — journey estimate slips by 10+ minutes near departure.
    delay = _traffic_delay_minutes(exam)
    if (
        days_until == 0
        and delay >= 10
        and (
            depart_dt is None
            or depart_dt - timedelta(minutes=15) <= now < depart_dt + timedelta(minutes=30)
        )
    ):
        delayed_arrival = (
            arrive_dt + timedelta(minutes=delay) if arrive_dt is not None else None
        )
        if leave_time:
            body = f"Leave by {leave_time} still"
            if delayed_arrival is not None:
                arrival_note = ""
                if report_dt is not None and delayed_arrival <= report_dt:
                    arrival_note = ", just before reporting"
                elif report_dt is not None:
                    arrival_note = f", reporting is {report_time}"
                body += (
                    f" — you'd reach {centre} around {_clock(delayed_arrival)}"
                    f"{arrival_note}."
                )
            else:
                body += f" — allow a little extra time to reach {centre}."
        else:
            body = f"Allow about {delay} extra minutes to reach {centre}."
        items.append({
            "key": "running_late",
            "category": "departure",
            "title": f"Traffic's added about {delay} minutes",
            "body": body,
        })

    # 6. Reporting soon — 15 minutes before reporting.
    if (
        days_until == 0
        and report_dt is not None
        and report_dt - timedelta(minutes=15) <= now < report_dt
    ):
        items.append({
            "key": "reporting_soon",
            "category": "departure",
            "title": "Reporting starts in 15 minutes",
            "body": f"Head to the {centre} entrance for frisking — keep your admit card and ID handy.",
        })

    # 7. Gate closing — firm tone, always delivered even in quiet hours.
    arrived = bool(
        exam.get("arrived_at_centre")
        or exam.get("arrived")
        or profile.get("arrived_at_centre")
    )
    if (
        days_until == 0
        and gate_dt is not None
        and not arrived
        and gate_dt - timedelta(minutes=15) <= now < gate_dt
    ):
        gate_name = gate or "Gate"
        items.append({
            "key": "gate_closing",
            "category": "departure",
            "title": f"{gate_name} closes at {gate_time}",
            "body": f"{exam_title} at {centre} — no entry after {gate_time}. Head straight to the entrance.",
        })

    # 8. Exam completed — archive the plan and point to what's next.
    if completed and confirmed:
        body = "We've archived this plan."
        if next_exam:
            next_date = _parse_date(next_exam.get("exam_date"))
            next_title = _text(next_exam.get("exam_title")) or "your next exam"
            if next_date is not None:
                body = (
                    f"We've archived this plan. {next_title} is next, "
                    f"{_short_date(next_date)} at {_centre(next_exam)}."
                )
            else:
                body = f"We've archived this plan. {next_title} is next."
        items.append({
            "key": "completed",
            "category": "exams",
            "title": _with_name(f"{exam_title} is done — nice work", first_name),
            "body": body,
        })

    # 9. Deadline / date-sheet — 3 days before, if no admit card yet.
    if (
        days_until == 3
        and is_date_sheet
        and not exam.get("admit_card_added")
    ):
        items.append({
            "key": "deadline",
            "category": "deadlines",
            "title": f"Add your {exam_title} admit card",
            "body": (
                f"The exam is {_short_date(exam_date)} at {centre} — add it now and "
                "we'll sort reporting time and documents."
            ),
        })

    # Relaxed: the evening before, then only what matters on the morning
    # itself (a travel delay, leave-now and gate-closing). Nervous adds the
    # two-days-before heads-up, the morning-at-a-glance summary, the departure
    # reminder and the reporting-soon nudge. Event-driven nudges (plan ready,
    # deadline/date sheet, exam completed) apply to both intensities.
    relaxed_allowed = {
        "plan_ready", "night_before", "running_late", "leave_now",
        "gate_closing", "completed", "deadline",
    }
    nervous_allowed = relaxed_allowed | {
        "heads_up", "morning_glance", "departure", "reporting_soon",
    }
    allowed = nervous_allowed if intensity == "nervous" else relaxed_allowed
    built_in = [item for item in items if item["key"] in allowed]
    # Custom reminders the user explicitly saved always execute, whatever
    # the Relaxed/Nervous intensity, and bypass quiet hours (explicit
    # alarm). Notifications-enabled + category still apply in the runner.
    custom = _custom_reminder_items(
        exam,
        exam_date,
        now,
        exam_title=exam_title,
        report_time=report_time,
        centre=centre,
        completed=completed,
    )
    return built_in + custom


def due_notifications(
    exam: dict,
    profile: dict,
    now: datetime,
    next_exam: dict | None = None,
) -> list[tuple[str, str, str]]:
    """Backwards-compatible wrapper returning (key, title, body) tuples."""
    return [
        (item["key"], item["title"], item["body"])
        for item in due_notification_items(exam, profile, now, next_exam)
    ]


# ------------------------------------------------------------------
# Firestore-driven runner
# ------------------------------------------------------------------
def process_notifications(now: datetime | None = None, dry_run: bool = False) -> dict:
    """Send every notification due right now and return a summary.

    With ``dry_run=True``, notifications are logged but neither FCM nor
    Firestore is changed. This leaves the same notifications available for a
    later real run.
    """
    now = now or datetime.now()
    db = firestore.client()

    summary = {
        "exams_processed": 0,
        "notifications_sent": 0,
        "notifications_stored": 0,
        "weekly_sent": 0,  # kept for backwards-compatible API responses
        "dry_run": dry_run,
    }

    profile_cache: dict[str, dict] = {}

    def _profile(uid: str) -> dict:
        if uid not in profile_cache:
            snap = db.collection("users").document(uid).get()
            profile_cache[uid] = (snap.to_dict() or {}) if snap.exists else {}
        return profile_cache[uid]

    # Gather confirmed exams plus date-sheet exams that still need an admit card.
    exam_docs: list[tuple[str, dict]] = []
    seen_ids: set[str] = set()
    for snap in db.collection("exams").where("confirmation_status", "==", True).stream():
        exam_id = getattr(snap, "id", "unknown")
        if exam_id in seen_ids:
            continue
        seen_ids.add(exam_id)
        exam_docs.append((exam_id, snap.to_dict() or {}))
    try:
        for snap in db.collection("exams").where("source", "==", "date_sheet").stream():
            exam_id = getattr(snap, "id", "unknown")
            if exam_id in seen_ids:
                continue
            seen_ids.add(exam_id)
            exam_docs.append((exam_id, snap.to_dict() or {}))
    except Exception:  # noqa: BLE001 - optional collection query
        logger.debug("No date-sheet exams available", exc_info=True)

    # Index upcoming exams per user so completed nudges can name what's next.
    upcoming_by_user: dict[str, list[dict]] = {}
    for _exam_id, exam in exam_docs:
        user_id = exam.get("userId")
        exam_date = _parse_date(exam.get("exam_date"))
        is_date_sheet = (
            exam.get("source") == "date_sheet"
            or exam.get("confirmation_status") is False
            or exam.get("admit_card_added") is False
        )
        if (
            user_id
            and exam_date is not None
            and not is_date_sheet
            and exam.get("confirmation_status", True) is not False
            and exam_date.date() >= now.date()
        ):
            upcoming_by_user.setdefault(user_id, []).append(exam)
    for user_exams in upcoming_by_user.values():
        user_exams.sort(key=lambda item: _parse_date(item.get("exam_date")) or datetime.max)

    for exam_id, exam in exam_docs:
        try:
            user_id = exam.get("userId")
            if not user_id:
                continue

            profile = _profile(user_id)
            if profile.get("notificationsEnabled", True) is False:
                continue

            token = profile.get("notificationToken")
            summary["exams_processed"] += 1
            already_sent = set(exam.get("notifications_sent") or [])

            exam_date = _parse_date(exam.get("exam_date"))
            next_exam = None
            if exam_date is not None:
                for candidate in upcoming_by_user.get(user_id, []):
                    candidate_date = _parse_date(candidate.get("exam_date"))
                    if (
                        candidate is not exam
                        and candidate_date is not None
                        and candidate_date.date() > exam_date.date()
                    ):
                        next_exam = candidate
                        break

            newly_sent: list[str] = []
            for item in due_notification_items(exam, profile, now, next_exam):
                key = item["key"]
                if key in already_sent:
                    continue
                if not _category_enabled(profile, item["category"]):
                    continue
                quiet_hours = profile.get("quietHours") or _DEFAULT_QUIET_HOURS
                if (
                    key != "gate_closing"
                    and not item.get("bypass_quiet_hours")
                    and _in_quiet_hours(quiet_hours, now)
                ):
                    continue

                details = _notification_details(exam, exam_date)
                payload = {
                    "examId": exam_id,
                    "type": key,
                    "category": item["category"],
                    "url": f"/exams/{exam_id}",
                    "mapUrl": details.get("mapUrl", ""),
                }
                if dry_run:
                    logger.info(
                        "DRY RUN: Would send push: %s – %s",
                        item["title"],
                        item["body"],
                    )
                    summary["notifications_sent"] += 1
                    continue

                delivered = False
                stored = False
                notification = {
                    "userId": user_id,
                    "examId": exam_id,
                    "type": key,
                    "category": item["category"],
                    "title": item["title"],
                    "body": item["body"],
                    "createdAt": _utc_iso(now),
                    "read": False,
                    "details": details,
                }
                try:
                    db.collection("users").document(user_id).collection(
                        "notifications"
                    ).add(notification)
                    summary["notifications_stored"] += 1
                    stored = True
                    delivered = True
                except Exception:  # noqa: BLE001 - push can still succeed
                    logger.exception("Failed to store notification for user %s", user_id)

                if token and send_push(
                    token,
                    item["title"],
                    item["body"],
                    payload,
                ):
                    delivered = True

                if delivered:
                    summary["notifications_sent"] += 1
                # Dedupe is recorded only once the in-app notification is
                # stored; a push-only success retries the store next pass
                # instead of being silently marked sent.
                if stored:
                    newly_sent.append(key)

            if newly_sent and not dry_run:
                db.collection("exams").document(exam_id).update(
                    {"notifications_sent": firestore.ArrayUnion(newly_sent)}
                )
        except Exception:  # noqa: BLE001 - one bad document must not stop the job
            logger.exception("Failed to process notifications for exam %s", exam_id)

    logger.info("process_notifications summary: %s", summary)
    return summary
