# Examora

Examora is a full-stack, AI-assisted document-intelligence platform that converts
unstructured admit cards — PDFs, scanned documents, and phone photos — into
structured, actionable exam-day plans. A hybrid OCR + large-language-model
extraction pipeline, wrapped in deterministic validation guardrails and a
human-in-the-loop review step, extracts reporting times, gate-closing deadlines,
exam centres, required documents, and instructions. Behind the scenes, modular
AI agents and services are coordinated through workflow orchestration: an
extraction agent reads the card, a validation agent enforces truth, the Chronos
planning agent computes a safe departure from the student's live location, and a
personalised notification workflow keeps them on track until they reach the gate.

## The Problem

Every exam season, millions of students in India receive an admit card that is
dense, inconsistently formatted, and easy to misread under stress:

- **Critical details are buried.** Reporting time, gate-closing time, centre
  address, and mandatory documents hide in pages of small print. Confusing
  *exam start* with *reporting time* can end an attempt before it begins.
- **Formats vary wildly.** A CBSE/ICSE board card carries a multi-subject
  date-sheet table; a recruitment card (SSC, ISRO, banking) carries one post,
  one date, and decoy dates — date of birth, advertisement date, issue date.
- **The centre is often unfamiliar.** Students must reverse-engineer "when do
  I leave?" from a reporting time, an address, and guesswork about traffic.
- **Reminders are manual.** Screenshots and ad-hoc alarms still miss the one
  document that mattered.

Examora treats the admit card as a document-understanding problem and the exam
morning as a planning problem — and solves both in one AI workflow.

## Key Features

- **Document intelligence** — digital PDF text layer first (OCR skipped),
  OCR.space for scans/photos, Groq `openai/gpt-oss-120b` structured extraction
  in JSON mode; EasyOCR + Ollama (`qwen2.5:3b`) as local fallback.
- **Board date-sheet support** — CBSE/ICSE subject tables become one plan per
  subject with shared centre/documents; optional subjects can be deselected.
- **Deterministic guardrails** — schema validation, 24-hour time normalisation,
  AM/PM (meridiem) repair from source text, decoy-date and junk-row rejection,
  fragmented instruction merging. The LLM proposes; deterministic code disposes.
- **Human-in-the-loop review** — every extracted field is confirmed or
  corrected by the student before a plan is saved.
- **Chronos travel planning** — server-side geocoding with trust-labelled pins
  (verified vs approximate), OSRM routing from current location, buffer-aware
  leave-by time, leave-later simulator, long-distance "travel the day before".
- **Notification workflows** — night-before document check, departure,
  leave-now, gate-closing and custom reminders via FCM web push + in-app
  centre, with Relaxed/Nervous intensity profiles and quiet hours.
- **Product experience** — home countdown that promotes the next upcoming
  exam, calendar view, document checklist (admit card first, ID alternatives
  as one item), date-sheet paste import, data export and account deletion.

## AI Pipeline & Agent Orchestration

The AI pipeline is a sequence of specialised agents/services, each with one
job, orchestrated by the FastAPI backend:

1. **Ingestion** — authenticated upload, magic-byte type check, size/page caps;
   the file is deleted after extraction and raw OCR text is never stored.
2. **Extraction agent** — text-layer-first routing, then OCR, then LLM
   structured extraction into a strict schema (cloud or local inference graph,
   switched by one config flag, with automatic fallback on any API failure).
3. **Validation agent** — deterministic guardrail layer: typed schema, time
   repair, board-table verification, instruction normalisation.
4. **Human-in-the-loop** — student reviews and corrects before anything saves.
5. **Chronos planning agent** — geocoding, routing, departure computation.
6. **Notification workflow** — scheduled orchestration of reminder dispatch
   (APScheduler + secret-protected cron trigger) with dedupe and quiet hours.

## Architecture

Examora is a layered system: a React client, a FastAPI orchestration API,
four specialised agents/services, Firestore as the system of record, and
external AI/maps providers behind server-side adapters. Privileged logic
never runs in the browser; the client reads its own data directly from
Firestore under owner-only rules and calls the API for anything that writes
plans, runs AI, or touches a third-party key.

```text
+----------------------------------------------------------------------------------------------+
| CLIENT LAYER — React + Vite SPA (mobile-first, responsive)                                   |
|  Pages: Splash · Onboarding · Login · Home · Upload · Confirm · Success · ExamDetail · Exams |
|         Calendar · DateSheet · Notifications · Profile · Privacy · Terms                     |
|  Components: floating navbar · quote loader · Leaflet route map · time-wheel picker ·        |
|              document checklist · leave-later simulator · bottom sheets · avatar picker      |
|  Services: Firebase SDK (Auth/Firestore listeners) · API client (Bearer ID token) ·          |
|            geolocation · route-plan cache · FCM service worker (background push)             |
+-------------------------------------------+--------------------------------------------------+
                                            | HTTPS + Firebase Bearer token
                                            v
+----------------------------------------------------------------------------------------------+
| API / ORCHESTRATION LAYER — FastAPI (Uvicorn)                                                |
|  Endpoints: POST /upload · PUT /confirm/{id} · POST /confirm/{id}/batch (board cards) ·      |
|             POST /geocode · POST /notifications/test · POST /notifications/cron (secret) ·   |
|             GET /health                                                                      |
|  Cross-cutting: Firebase token verification · ownership checks (404 for other users) ·       |
|                 field allowlists · per-user rate limits · CORS allowlist · upload            |
|                 hardening (magic bytes, 10 MB / 10-page caps, file deleted after use)        |
+----------------+-------------------+----------------------+-------------------+----------------+
                 |                   |                      |                   |
                 v                   v                      v                   v
+---------------------+  +---------------------+  +---------------------+  +---------------------+
| EXTRACTION AGENT    |  | VALIDATION AGENT    |  | CHRONOS PLANNING    |  | NOTIFICATION        |
| PDF text layer      |  | schema validation   |  | AGENT               |  | WORKFLOW            |
| (PyMuPDF) first;    |  | 24h time + meridiem |  | server-side         |  | APScheduler engine  |
| OCR.space cloud /   |->| repair from source  |  | geocoding, trust-   |  | + cron trigger;     |
| EasyOCR local;      |  | text; decoy-date +  |  | labelled pins,      |  | dedupe, quiet hours,|
| LLM structuring:    |  | junk-row rejection; |  | OSRM routing,       |  | Relaxed/Nervous     |
| Groq gpt-oss-120b   |  | board-table verify; |  | buffer-aware        |  | intensity, custom   |
| / Ollama qwen2.5    |  | instruction merge   |  | leave-by + ETA      |  | reminders, FCM push |
+----------+----------+  +----------+----------+  +----------+----------+  +----------+----------+
         |                       |                        |                        |
         v                       v                        v                        v
+----------------------------------------------------------------------------------------------+
| DATA LAYER — Cloud Firestore (Admin SDK from API, owner-only rules from client)              |
|  exams/{id}            extracted + confirmed fields, travel plan, reminders, group_id        |
|  users/{uid}           profile, avatar, notification prefs, FCM token, quiet hours           |
|  users/{uid}/notifications/{id}   in-app notification centre (read state)                    |
|  Server caches: geocode cache (30-day / 10-min negative TTL) · ETA cache                    |
+----------------------------------------------------------------------------------------------+
                                            |
                                            v
+----------------------------------------------------------------------------------------------+
| EXTERNAL SERVICES (server-side adapters only — keys never reach the browser)                 |
|  OCR.space (cloud OCR) · Groq (LLM inference) · Nominatim (geocoding, India-only) ·          |
|  OSRM (road routing) · Google Maps Directions (ETA sampling, optional) ·                     |
|  Firebase Auth · Firestore · Cloud Messaging (FCM web push)                                  |
+----------------------------------------------------------------------------------------------+
```

### Component Responsibilities

| Component | Responsibility |
| --- | --- |
| React SPA | Screens, review step, countdown/calendar, route map, checklist, notifications |
| FCM service worker | Background web-push delivery when the tab is closed |
| FastAPI API | Auth, ownership, rate limits, workflow orchestration, all privileged writes |
| Extraction agent | Text-layer-first routing, OCR, LLM structured extraction (cloud/local) |
| Validation agent | Guardrails: schema, time repair, decoy-date rejection, instruction merge |
| Chronos agent | Geocoding with precision labels, routing, safe departure, long-distance handling |
| Notification workflow | Reminder dispatch, dedupe, quiet hours, intensity, FCM + in-app |
| Firestore | System of record for exams, users, notifications; real-time listeners drive the UI |
| External adapters | OCR.space, Groq, Nominatim, OSRM, Google Maps — isolated behind the API |

### Request / Data Flow

1. **Upload** — student uploads a PDF/photo; API authenticates, validates
   type/size/pages, creates an exam document in `processing` state.
2. **Extract** — text layer first (digital PDFs skip OCR); otherwise
   OCR.space (cloud) or EasyOCR (local), then Groq/Ollama LLM structuring
   into a strict schema, with automatic fallback between inference graphs.
3. **Validate** — deterministic guardrails repair AM/PM from source text,
   reject decoy dates (DOB/advertisement) and junk board rows, merge
   fragmented instructions; raw OCR text is discarded, file deleted.
4. **Review** — the client watches Firestore in real time and opens the
   Confirm screen (single exam, or checkbox list for board date-sheet
   cards); the student corrects anything before saving.
5. **Confirm** — API re-checks ownership, applies the field allowlist, and
   for board cards batch-creates one exam plan per selected subject under a
   shared `group_id`.
6. **Plan** — Chronos geocodes the centre server-side (verified vs
   approximate pin), routes from the student's current location, and
   computes a buffer-aware leave-by time (or "travel the day before" for
   long-distance centres).
7. **Notify** — default + custom reminders are stored on the exam; the
   APScheduler notification workflow dispatches night-before, departure,
   leave-now and gate-closing reminders via FCM and the in-app centre,
   deduped and quiet-hours aware.

### Deployment Topology

```text
+------------------+      +-----------------------+      +----------------------+
| Vercel           |      | Render                |      | Firebase             |
| React SPA (CDN)  |----->| FastAPI + APScheduler |----->| Auth · Firestore ·   |
| SPA rewrites     |      | slim cloud deps       |      | FCM · security rules |
+------------------+      +-----------+-----------+      +----------------------+
                                      |
                                      v
                          OCR.space · Groq · Nominatim ·
                          OSRM · Google Maps Directions
```

Frontend and backend deploy independently from `main`; the backend runs a
single instance (in-process scheduler) pinned to `Asia/Kolkata`, with a
secret-protected cron endpoint as the external trigger path.

## Tech Stack

| Layer | Technology |
| --- | --- |
| Frontend | React, Vite, React Router, Tailwind CSS, Framer Motion |
| Backend | Python, FastAPI, Uvicorn, APScheduler |
| AI / ML | Groq (`openai/gpt-oss-120b`), OCR.space, EasyOCR, Ollama (`qwen2.5:3b`), PyMuPDF |
| Data & Auth | Firebase Auth, Cloud Firestore, Firebase Cloud Messaging |
| Maps | Leaflet, OpenStreetMap, Nominatim (server-side), OSRM, Google Maps Directions |
| Deployment | Vercel (frontend), Render (backend), Firebase (rules) |

## Security & Privacy

Bearer-token authentication with ownership checks (other users' exams return
404), field allowlists on writes, upload hardening, per-user rate limits,
owner-only Firestore rules, and data minimisation — uploaded files deleted
after extraction, raw OCR never stored, export and full account deletion
built in.

## Local Setup

```bash
# Backend
cd examora-engine
pip install -r requirements.txt
uvicorn backend.main:app --reload --port 8000

# Frontend
cd frontend
npm install
npm run dev
```

Backend env (`.env` or `backend/.env`): `FIREBASE_CREDENTIALS`,
`FIREBASE_CREDENTIALS_JSON`, `CORS_ORIGINS`, `NOTIFICATIONS_CRON_SECRET`, `TZ`,
`SCHEDULER_INTERVAL_MINUTES`, `GOOGLE_MAPS_API_KEY`, `CHRONOS_CACHE_PATH`,
`EXTRACTION_MODE`, `OCR_SPACE_API_KEY`, `GROQ_API_KEY`, `GROQ_MODEL`,
`OLLAMA_MODEL`.

Frontend env (`frontend/.env`): `VITE_API_BASE_URL`, `VITE_FIREBASE_API_KEY`,
`VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`,
`VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`,
`VITE_FIREBASE_APP_ID`, `VITE_VAPID_KEY`.

## Deployment

Frontend on Vercel, backend on Render with the slim `requirements-cloud.txt`
(cloud AI pipeline only), Firestore rules via
`firebase deploy --only firestore:rules`. The backend host runs in
`Asia/Kolkata` so exam wall-clock times stay correct.

---

Built by Mahi Kandari.
