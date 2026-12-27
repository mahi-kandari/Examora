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

Two views of the same system: the AI pipeline that turns a card into a plan, and the system architecture that runs it.

### AI Pipeline

```text
+------------------------------------------------------------------------------+
| Admit card upload: PDF, scan, or phone photo                                 |
+------------------------------------------------------------------------------+
                                      |
                                      v
+------------------------------------------------------------------------------+
| Authenticated upload: magic-byte type check, 10 MB / 10-page caps            |
+------------------------------------------------------------------------------+
                                      |
                                      v
+------------------------------------------------------------------------------+
| Exam document created, status: processing                                    |
| Client watches Firestore in real time                                        |
+------------------------------------------------------------------------------+
                                      |
                                      v
+------------------------------------------------------------------------------+
| Digital PDF text layer present?                                              |
|                                                                              |
|   Yes -- PyMuPDF, 200+ chars --------+                                       |
|                                      |                                       |
|   No -- scan or photo                v                                       |
|        |                    +--------------------+                           |
|        v                    | Raw card text      |                           |
|   EXTRACTION_MODE           | OCR skipped        |                           |
|   cloud or local            +--------------------+                           |
|        |                                ^                                    |
|        +-- Cloud --> OCR.space ---------+                                    |
|        |             200 DPI render,    |                                    |
|        |             compressed under   |                                    |
|        |             API size cap       |                                    |
|        |                                |                                    |
|        +-- Local / fallback --> EasyOCR-+                                    |
|                                 + Tesseract fallback                         |
+------------------------------------------------------------------------------+
                                      |
                                      v
+------------------------------------------------------------------------------+
| LLM structured extraction: strict JSON schema                                |
|                                                                              |
|   Cloud ------------> Groq: openai/gpt-oss-120b, JSON mode ----+             |
|                                                                |             |
|   Local / fallback -> Ollama: qwen2.5:3b ----------------------+             |
+------------------------------------------------------------------------------+
                                      |
                                      v
+------------------------------------------------------------------------------+
| Validation agent: deterministic guardrails                                   |
|   Schema validation: typed fields, extras stripped, confidence clamped       |
|   Time guardrails: 24-hour normalisation, AM/PM repair from source text      |
+------------------------------------------------------------------------------+
                                      |
                                      v
+------------------------------------------------------------------------------+
| Board date-sheet table detected?                                             |
|                                                                              |
|   Yes -- real date-sheet evidence:                                           |
|          Board rows validated: subjects, dates, shared reporting             |
|          Decoy dates and junk rows rejected                                  |
|                                                                              |
|   No --- Single-exam plan:                                                   |
|          Advertisement / DOB dates never become exam rows                    |
+------------------------------------------------------------------------------+
                                      |
                                      v
+------------------------------------------------------------------------------+
| Instruction normalisation: fragments merged into complete sentences          |
+------------------------------------------------------------------------------+
                                      |
                                      v
+------------------------------------------------------------------------------+
| File deleted; raw OCR text never stored, length + hash only                  |
+------------------------------------------------------------------------------+
                                      |
                                      v
+------------------------------------------------------------------------------+
| Human-in-the-loop review: Confirm screen                                     |
|                                                                              |
|   Single card -> Student corrects fields: centre, documents, times           |
|                  PUT /confirm/{id}: ownership + field allowlist              |
|                                                                              |
|   Board card --> Checkbox subject list: uncheck optional subjects,           |
|                  edit any row                                                |
|                  POST /confirm/{id}/batch: one plan per subject,             |
|                  shared group_id                                             |
+------------------------------------------------------------------------------+
                                      |
                                      v
+------------------------------------------------------------------------------+
| Chronos planning agent                                                       |
|   Server-side geocoding: India-only, PIN/state/locality agreement,           |
|   trust-labelled pins                                                        |
|   OSRM routing from current location, buffer-aware leave-by time             |
+------------------------------------------------------------------------------+
                                      |
                                      v
+------------------------------------------------------------------------------+
| Exam plan saved: departure, arrival, reporting, documents, reminders         |
+------------------------------------------------------------------------------+
                                      |
                                      v
+------------------------------------------------------------------------------+
| Notification workflow: night-before, departure, leave-now, gate-closing      |
+------------------------------------------------------------------------------+
```

### System Architecture

```text
+------------------------------------------------------------------------------+
| CLIENT - React + Vite SPA                                                    |
|                                                                              |
|   Pages: Home, Upload, Confirm, Success, ExamDetail, Exams, Calendar,        |
|          DateSheet, Notifications, Profile                                   |
|   Leaflet route map: OpenStreetMap tiles ---------> OSRM routing             |
|   FCM service worker: background web push                                    |
|   Firebase SDK: Auth + Firestore listeners                                   |
+------------------------------------------------------------------------------+
        | HTTPS + Bearer ID token       | owner-only rules / real-time
        v                               v listeners
+------------------------------------------------------------------------------+
| API / ORCHESTRATION - FastAPI on Render                                      |
|                                                                              |
|   Auth middleware: Firebase Bearer token, ownership checks, 404s             |
|   POST /upload: upload hardening                                             |
|   PUT /confirm/{id}  |  POST /confirm/{id}/batch                             |
|   POST /geocode: rate-limited, cached                                        |
|   Notification engine: APScheduler + cron trigger, dedupe, quiet hours       |
|   GET /health                                                                |
+------------------------------------------------------------------------------+
                                      |
                                      v
+------------------------------------------------------------------------------+
| AI AGENTS / SERVICES                                                         |
|                                                                              |
|   Extraction agent: text layer, OCR, LLM                                     |
|   Validation agent: schema + guardrails                                      |
|   Chronos planning agent: geocoding, routing, ETA                            |
+------------------------------------------------------------------------------+
                                      |
                                      v
+------------------------------------------------------------------------------+
| FIREBASE                                                                     |
|                                                                              |
|   Firebase Auth: email + Google                                              |
|   Cloud Firestore: exams, users, users/notifications                         |
|   Cloud Messaging: web push ----------------> FCM service worker             |
+------------------------------------------------------------------------------+
                                      |
                                      v
+------------------------------------------------------------------------------+
| EXTERNAL SERVICES - server-side only                                         |
|                                                                              |
|   OCR.space                         Nominatim geocoding                      |
|   Groq LLM inference                OSRM routing                             |
|   Google Maps Directions: ETA sampling, optional                             |
|   Local fallback: EasyOCR + Ollama                                           |
|                                                                              |
|   Extraction agent ------> OCR.space, Groq LLM inference                     |
|   Extraction agent - - -> Local fallback (EasyOCR + Ollama)                   |
|   Chronos / /geocode ----> Nominatim geocoding                               |
|   Chronos ---------------> Google Maps Directions                            |
|   Validation / Confirm --> Cloud Firestore                                   |
|   Notification engine ---> Cloud Firestore + Cloud Messaging                 |
+------------------------------------------------------------------------------+
```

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
