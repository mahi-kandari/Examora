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

```mermaid
flowchart TD
    A["Admit card upload<br/>PDF, scan, or phone photo"] --> B{"Authenticated upload<br/>magic-byte type check<br/>10 MB / 10-page caps"}
    B --> C["Exam document created<br/>status: processing<br/>client watches Firestore in real time"]
    C --> D{"Digital PDF<br/>text layer present?"}
    D -- "Yes - PyMuPDF, 200+ chars" --> G["Raw card text<br/>OCR skipped entirely"]
    D -- "No - scan or photo" --> E{"EXTRACTION_MODE<br/>cloud or local"}
    E -- "Cloud" --> F1["OCR.space<br/>200 DPI render, compressed<br/>under API size cap"]
    E -- "Local / fallback" --> F2["EasyOCR<br/>+ Tesseract fallback"]
    F1 --> G
    F2 --> G
    G --> H{"LLM structured extraction<br/>strict JSON schema"}
    H -- "Cloud" --> I1["Groq<br/>openai/gpt-oss-120b<br/>JSON mode"]
    H -- "Local / fallback" --> I2["Ollama<br/>qwen2.5:3b"]
    I1 --> J["Validation agent<br/>deterministic guardrails"]
    I2 --> J
    J --> K["Schema validation<br/>typed fields, extras stripped<br/>confidence clamped"]
    K --> L["Time guardrails<br/>24-hour normalisation<br/>AM/PM repair from source text"]
    L --> M{"Board date-sheet<br/>table detected?"}
    M -- "Yes - real date-sheet evidence" --> N["Board rows validated<br/>subjects, dates, shared reporting<br/>decoy dates and junk rows rejected"]
    M -- "No" --> O["Single-exam plan<br/>advertisement / DOB dates<br/>never become exam rows"]
    N --> P["Instruction normalisation<br/>fragments merged into<br/>complete sentences"]
    O --> P
    P --> Q["File deleted<br/>raw OCR text never stored<br/>length + hash only"]
    Q --> R["Human-in-the-loop review<br/>Confirm screen"]
    R -- "Single card" --> S["Student corrects fields<br/>centre, documents, times"]
    R -- "Board card" --> T["Checkbox subject list<br/>uncheck optional subjects<br/>edit any row"]
    S --> U["PUT /confirm/id<br/>ownership + field allowlist"]
    T --> V["POST /confirm/id/batch<br/>one plan per subject<br/>shared group_id"]
    U --> W["Chronos planning agent"]
    V --> W
    W --> X["Server-side geocoding<br/>India-only, PIN/state/locality<br/>agreement, trust-labelled pins"]
    X --> Y["OSRM routing from<br/>current location<br/>buffer-aware leave-by time"]
    Y --> Z["Exam plan saved<br/>departure, arrival, reporting<br/>documents, reminders"]
    Z --> AA["Notification workflow<br/>night-before, departure,<br/>leave-now, gate-closing"]
```

### System Architecture

```mermaid
flowchart LR
    subgraph Client["CLIENT - React + Vite SPA"]
        UI["Pages<br/>Home, Upload, Confirm, Success<br/>ExamDetail, Exams, Calendar<br/>DateSheet, Notifications, Profile"]
        MAP["Leaflet route map<br/>OpenStreetMap tiles"]
        SW["FCM service worker<br/>background web push"]
        SDK["Firebase SDK<br/>Auth + Firestore listeners"]
    end

    subgraph API["API / ORCHESTRATION - FastAPI on Render"]
        AUTH["Auth middleware<br/>Firebase Bearer token<br/>ownership checks, 404s"]
        UP["POST /upload<br/>upload hardening"]
        CONF["PUT /confirm/id<br/>POST /confirm/id/batch"]
        GEO["POST /geocode<br/>rate-limited, cached"]
        NOTIF["Notification engine<br/>APScheduler + cron trigger<br/>dedupe, quiet hours"]
        HEALTH["GET /health"]
    end

    subgraph Agents["AI AGENTS / SERVICES"]
        EXT["Extraction agent<br/>text layer, OCR, LLM"]
        VAL["Validation agent<br/>schema + guardrails"]
        CHR["Chronos planning agent<br/>geocoding, routing, ETA"]
    end

    subgraph Firebase["FIREBASE"]
        FAUTH["Firebase Auth<br/>email + Google"]
        FS[("Cloud Firestore<br/>exams, users,<br/>users/notifications")]
        FCM["Cloud Messaging<br/>web push"]
    end

    subgraph External["EXTERNAL SERVICES - server-side only"]
        OCR["OCR.space"]
        GROQ["Groq LLM inference"]
        NOM["Nominatim geocoding"]
        OSRM["OSRM routing"]
        GMAPS["Google Maps Directions<br/>ETA sampling, optional"]
        LOCAL["Local fallback<br/>EasyOCR + Ollama"]
    end

    UI -->|"HTTPS + Bearer ID token"| AUTH
    SDK -->|"owner-only rules"| FS
    SDK --> FAUTH
    MAP --> OSRM
    AUTH --> UP
    AUTH --> CONF
    AUTH --> GEO
    UP --> EXT
    EXT --> OCR
    EXT --> GROQ
    EXT -.->|"fallback"| LOCAL
    EXT --> VAL
    VAL --> FS
    CONF --> CHR
    CHR --> NOM
    CHR --> GMAPS
    GEO --> NOM
    CONF --> FS
    NOTIF --> FS
    NOTIF --> FCM
    FCM --> SW
    FS -->|"real-time listeners"| UI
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
