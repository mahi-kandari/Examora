# Examora

### AI-powered exam-day logistics, from admit card to gate

**Live app:** [examora-gilt.vercel.app](https://examora-gilt.vercel.app) ·
**API:** [examora-api-307l.onrender.com](https://examora-api-307l.onrender.com) ·
**Health check:** [`/health`](https://examora-api-307l.onrender.com/health)

Examora is a full-stack, AI-assisted document-intelligence platform that converts
unstructured admit cards — PDFs, scanned documents, and phone photos — into
structured, actionable exam-day plans. A hybrid OCR + large-language-model
extraction pipeline, wrapped in deterministic validation guardrails and a
human-in-the-loop review step, extracts reporting times, gate-closing deadlines,
exam centres, required documents, and instructions. A travel-planning engine
then computes a safe departure time from the student's live location, and a
personalised notification engine keeps them on track until they reach the gate.

---

## The Problem

Every exam season, millions of students in India receive an admit card that is
dense, inconsistently formatted, and easy to misread under stress:

- **Critical details are buried.** Reporting time, gate-closing time, exam
  centre address, and mandatory documents are scattered across pages of small
  print. Confusing *exam start* with *reporting time* — or missing a gate
  deadline — can end a student's attempt before it begins.
- **Formats vary wildly.** A CBSE/ICSE board card carries a multi-subject
  date-sheet table; a government recruitment card (SSC, ISRO, banking) carries
  one post, one date, and several decoy dates (date of birth, advertisement
  date, issue date). No two issuers use the same layout.
- **The centre is often unfamiliar.** Students travel to a new city or an
  unknown locality and must reverse-engineer "when do I leave?" from a
  reporting time, an address, and guesswork about traffic.
- **Reminders are manual.** Students screenshot the card, set ad-hoc alarms,
  and still forget the one document that mattered.

Examora treats the admit card as a document-understanding problem and the exam
morning as a planning problem — and solves both in one flow.

## The Solution

Upload the admit card. Examora does the rest:

1. **Document intelligence** reads the card (digital PDF text layer first, OCR
   for scans/photos) and an LLM structures it into a strict schema.
2. **Deterministic guardrails** validate every field — times normalised to
   24-hour format, meridiem (AM/PM) repaired from the source text, junk rows
   and decoy dates rejected — before anything is stored.
3. **Human-in-the-loop review** lets the student confirm or correct every
   extracted field; for board cards, each subject row can be selected,
   deselected, or edited.
4. **Chronos**, the travel engine, geocodes the centre, routes from the
   student's current location, and computes a buffer-aware departure plan.
5. **A notification engine** delivers personalised, urgency-aware reminders —
   night-before document check, leave-now, gate-closing — via web push and an
   in-app centre.

---

## Key Features

### Document Intelligence
- **Multi-format ingestion** — PDF, JPG, PNG, and WEBP admit cards, with
  auth-first upload, size caps, and magic-byte file-type verification.
- **Board date-sheet support** — CBSE/ICSE/state-board cards with a subject
  table are detected automatically; every subject becomes its own exam plan
  sharing one centre, document list, and instruction set, with per-subject
  opt-out for optional papers.
- **Single-card precision** — recruitment/competitive-exam cards are parsed as
  one exam; advertisement dates, dates of birth, and post codes are explicitly
  excluded from date extraction to prevent false multi-exam detection.
- **Instruction normalisation** — fragmented instruction lists ("pen, pencil,
  eraser, scale…") are merged back into complete, meaningful sentences.
- **Document checklist intelligence** — the admit card is always listed first;
  "one of the following ID proofs" alternatives collapse into a single
  checklist item with pipe-separated options instead of separate requirements.

### Exam-Day Planning
- **Chronos departure engine** — traffic-aware ETA sampling, a comfort buffer,
  and a leave-by time that always renders, labelled as an estimate while route
  verification is in progress.
- **Leave-later simulator** — an interactive slider showing how the safety
  buffer (Comfortable / Close / Risky) changes with departure time.
- **Trust-labelled geocoding** — server-side geocoding with locality, PIN-code,
  and state agreement scoring; only verified pins are quoted as exact,
  area-level pins are labelled approximate, and a known city never renders a
  blank map.
- **Long-distance awareness** — centres beyond same-day range switch to
  "travel the day before" planning instead of an impossible departure time.
- **Route map** — Leaflet + OpenStreetMap with OSRM routing, plus a Google
  Maps hand-off for turn-by-turn navigation.

### Personalised Notifications
- **Urgency-aware reminder taxonomy** — plan ready, night-before document
  check, morning glance, departure, leave-now, reporting-soon, gate-closing,
  and exam-completed notifications.
- **Relaxed vs. Nervous intensity profiles**, per-category toggles, and quiet
  hours (gate-closing and user-set alarms bypass quiet hours by design).
- **Custom reminders** with an Apple-style wheel time picker that actually
  execute through the same engine, deduplicated so they fire exactly once.
- **Firebase Cloud Messaging web push** plus a real-time in-app notification
  centre.

### Product Experience
- **Next-exam hero** — the home countdown always promotes the earliest
  upcoming exam; finished exams hand over automatically, even live.
- **Calendar view** of all exams, **date-sheet paste import** for typed
  schedules, exam history with calm completed-exam record views.
- **Responsive, mobile-first UI** — designed from 320 px phones to desktop,
  with a floating navigation pill, pastel design system, and generic
  non-human default avatars (no assumed gender, ever).
- **Account controls** — email verification, full data export (JSON), and
  real account deletion with re-authentication.

---

## The AI Pipeline

Examora's extraction stack is a **pluggable, multi-engine document-intelligence
pipeline** with graceful degradation at every layer. The design principle:
*the LLM proposes, deterministic code disposes.*

```mermaid
flowchart TD
    A[Admit card upload<br/>PDF / JPG / PNG / WEBP] --> B{Digital PDF<br/>text layer?}
    B -->|Yes, 200+ chars| C[PyMuPDF text extraction<br/>OCR skipped]
    B -->|No| D{Extraction mode}
    D -->|Cloud| E[OCR.space<br/>render + compress pages]
    D -->|Local / fallback| F[EasyOCR + Tesseract<br/>on-device OCR]
    E --> G[Raw document text]
    F --> G
    C --> G
    G --> H{Structuring engine}
    H -->|Cloud| I[Groq LLM inference<br/>openai/gpt-oss-120b<br/>JSON mode]
    H -->|Local / fallback| J[Ollama qwen2.5:3b<br/>offline SLM]
    I --> K[Schema validation layer<br/>strict keys, typed fields,<br/>length caps, confidence clamp]
    J --> K
    K --> L[Deterministic guardrails<br/>meridiem repair, decoy-date<br/>rejection, board-table parsing,<br/>instruction merging]
    L --> M[Human-in-the-loop review<br/>student confirms / edits]
    M --> N[(Firestore<br/>structured exam plans)]
```

### Pipeline design decisions

- **Text-layer-first routing.** Most digitally issued admit cards embed a real
  text layer. Reading it directly with PyMuPDF is instant, free, and more
  accurate than OCR — so OCR only runs when it has to.
- **LLM structured extraction.** Groq-hosted `openai/gpt-oss-120b` runs in JSON
  mode against a strict schema (exam title, dates, reporting/start/gate times,
  centre, documents, instructions, and optional board subject rows). Retired
  model IDs are auto-mapped to their replacements so configuration never
  silently breaks.
- **Schema validation as a trust boundary.** LLM output is treated as
  untrusted input: exactly the known keys survive, types are checked, string
  lengths are capped, confidence is clamped, and board rows are deduplicated,
  date-normalised, and sorted. Anything malformed is dropped, not stored.
- **Deterministic guardrails over prompt hope.** Known LLM failure modes are
  fixed in code, not by re-prompting:
  - *Meridiem repair* — if the model drops PM, labelled times in the source
    text ("Reporting Time: 2:00 PM") deterministically override it; times are
    stored 24-hour and displayed with AM/PM.
  - *Decoy-date rejection* — advertisement/DOB/issue dates and label fragments
    ("Post Code 17", "and") can never become exam rows.
  - *Board-table fallback parser* — if the LLM misses a date-sheet table, a
    deterministic parser reads date + subject rows directly from the text.
  - *Instruction merging* — comma-list fragments are rejoined into complete
    sentences.
- **Fallback orchestration.** `EXTRACTION_MODE=auto|cloud|local` selects the
  engine graph. Any cloud failure (OCR or LLM) falls back to the fully local
  EasyOCR + Ollama path; local mode never calls a cloud API, which keeps a
  privacy-preserving offline option. The cloud deployment installs a slim
  dependency set — heavy local ML libraries are lazy-imported only when needed.
- **Human-in-the-loop by design.** Extraction is a draft, never a verdict. The
  review screen shows every field in editable, wrapping inputs, and board
  students choose exactly which subjects to save. This is the final accuracy
  layer, and it is deliberately a product feature, not an afterthought.
- **Privacy-preserving ingestion.** Uploaded files are deleted after
  extraction; raw OCR text is never persisted (only its length and a hash).

---

## System Architecture

```mermaid
flowchart LR
    subgraph Client["Client — Vercel"]
        UI[React 19 + TypeScript<br/>Vite SPA]
        SW[FCM service worker<br/>web push]
    end

    subgraph API["API — Render"]
        FA[FastAPI + Uvicorn]
        EXT[Extraction pipeline<br/>core.py]
        CHR[Chronos travel engine<br/>chronos.py]
        GEO[Server-side geocoding<br/>India-only, scored]
        SCH[APScheduler<br/>notification engine]
    end

    subgraph Firebase["Firebase"]
        AUTH[Authentication]
        FS[(Cloud Firestore<br/>owner-only rules)]
        FCM[Cloud Messaging]
    end

    subgraph External["External services"]
        OCR[OCR.space]
        GROQ[Groq LLM inference]
        NOM[Nominatim / OSM]
        OSRM[OSRM routing]
        GMAPS[Google Maps<br/>Directions, optional]
    end

    UI -->|Bearer ID token| FA
    UI -->|real-time listeners| FS
    UI --> AUTH
    FA -->|Admin SDK| FS
    FA --> AUTH
    EXT --> OCR
    EXT --> GROQ
    CHR --> GMAPS
    GEO --> NOM
    UI -->|route geometry| OSRM
    SCH --> FS
    SCH --> FCM
    FCM --> SW
```

**Why this shape:** the frontend reads Firestore directly with real-time
listeners for instant UI updates, while every privileged operation — extraction,
confirmation, geocoding, notification dispatch — goes through the FastAPI
backend, which verifies the Firebase ID token and resource ownership on each
request. Geocoding runs server-side so the browser never calls Nominatim
directly (CORS, fair-use throttling, and result caching are handled centrally).

---

## Tech Stack

| Layer | Technology | Notes |
|---|---|---|
| Frontend | React 19, TypeScript, Vite 8 | Mobile-first SPA, React Router v7 |
| Styling | Tailwind CSS v4 + custom CSS design tokens | Pastel system, floating nav, responsive 320 px → desktop |
| Motion & icons | Framer Motion, Lucide, Heroicons | Restrained, product-like interaction design |
| Backend | Python, FastAPI, Uvicorn | Async API, background extraction tasks |
| Document AI | PyMuPDF, OCR.space, EasyOCR, Tesseract | Text-layer-first, cloud/local pluggable OCR |
| LLM inference | Groq `openai/gpt-oss-120b`, Ollama `qwen2.5:3b` | JSON-mode structured extraction, offline SLM fallback |
| Auth & database | Firebase Auth, Cloud Firestore | Owner-only security rules, real-time listeners |
| Push | Firebase Cloud Messaging | Web push + in-app notification centre |
| Maps & routing | Leaflet, OpenStreetMap, OSRM, Nominatim | Server-side geocoding, trust-labelled pins |
| Scheduling | APScheduler | In-process notification engine, IST-pinned |
| Deployment | Vercel (frontend), Render (API) | Slim cloud requirements, health-checked |

---

## How It Works

1. **Sign up** — email or Google auth, with email verification and a short
   onboarding for notification/location permissions (asked once, never nagged).
2. **Upload** — the student uploads an admit card; the backend authenticates,
   validates the file, and runs the extraction pipeline in the background
   while the UI watches Firestore for completion in real time.
3. **Review** — extracted fields appear in an editable confirmation screen.
   Board cards show every subject row with checkboxes; single cards show one
   exam. Shared centre/documents are reviewed once.
4. **Plan** — on save, Chronos computes the departure plan from the student's
   current location; default reminders (night-before documents, leave-by) are
   created automatically.
5. **Stay on track** — home countdown, calendar, route map, document
   checklist, and urgency-aware push notifications carry the student to the
   gate. Finished exams roll into history and the next exam takes over.

---

## Security & Privacy

Security was treated as a launch blocker, not a backlog item:

- **Authentication everywhere** — every API endpoint requires a Firebase ID
  token; ownership is checked per resource (another user's exam returns 404,
  not 403, to avoid existence leaks).
- **Allowlist input handling** — confirmation payloads accept only known
  fields with type validation; client-supplied ownership/status fields are
  stripped.
- **Upload hardening** — auth-first processing, 10 MB cap enforced while
  reading, magic-byte type verification (extension spoofing rejected),
  sanitised filenames, PDF page cap, and file deletion after extraction.
- **Rate limiting** — per-user limits on upload, confirmation, geocoding, and
  test-notification endpoints.
- **Firestore rules** — owner-only access to exams, profile, and notifications,
  enforced server-side by Firebase.
- **Secret hygiene** — all keys via environment variables; the service account
  is injected as JSON on cloud hosts and never committed; CORS is an explicit
  origin allowlist.
- **Data minimisation** — raw OCR text is not stored; location is used for
  routing, not tracked; users can export or permanently delete all their data.

---

## Local Setup

### Prerequisites
- Node.js 18+
- Python 3.10+
- A Firebase project (Auth + Firestore + Cloud Messaging)
- Optional: OCR.space and Groq API keys (free tiers) for cloud extraction;
  Ollama + Tesseract for the fully local pipeline

### Backend

```bash
cd examora-engine
python -m venv venv
source venv/bin/activate        # Windows: venv\Scripts\activate
pip install -r requirements.txt # or requirements-cloud.txt for cloud-only
uvicorn backend.main:app --reload --port 8000
```

### Frontend

```bash
npm --prefix frontend install
npm run dev                     # http://localhost:5173
```

### Environment variables

Backend (`.env` in project root or `backend/.env`; the latter wins) — names
only, values are yours to supply:

```env
FIREBASE_CREDENTIALS            # path to service-account JSON (local)
FIREBASE_CREDENTIALS_JSON       # whole service-account JSON (cloud hosts)
CORS_ORIGINS                    # comma-separated frontend origins
NOTIFICATIONS_CRON_SECRET       # protects the cron trigger endpoint
TZ                              # Asia/Kolkata — exam times are local
SCHEDULER_INTERVAL_MINUTES
EXTRACTION_MODE                 # auto | cloud | local
OCR_SPACE_API_KEY
GROQ_API_KEY
GROQ_MODEL                      # default openai/gpt-oss-120b
OLLAMA_MODEL                    # local fallback, default qwen2.5:3b
GOOGLE_MAPS_API_KEY             # optional, traffic-aware ETAs
CHRONOS_CACHE_PATH
```

Frontend (`frontend/.env`):

```env
VITE_API_BASE_URL
VITE_FIREBASE_API_KEY
VITE_FIREBASE_AUTH_DOMAIN
VITE_FIREBASE_PROJECT_ID
VITE_FIREBASE_STORAGE_BUCKET
VITE_FIREBASE_MESSAGING_SENDER_ID
VITE_FIREBASE_APP_ID
VITE_VAPID_KEY                  # web-push public key
```

---

## Deployment

| Component | Platform | Notes |
|---|---|---|
| Frontend | Vercel | Vite build, SPA rewrites, `VITE_*` config variables |
| Backend | Render | `pip install -r requirements-cloud.txt`, Uvicorn on `$PORT`, `/health` health check, `TZ=Asia/Kolkata` |
| Database/Auth/Push | Firebase | Firestore rules deployed via Firebase CLI; authorised domains include the Vercel domain |

The cloud backend deliberately installs only the slim dependency set — EasyOCR,
OpenCV, and Tesseract are local-mode engines and are lazy-imported, keeping the
deployed image small and cold starts fast.

---

## Design Decisions & Trade-offs

Talking points I would happily defend in an interview:

- **Hybrid AI over pure LLM.** An LLM alone hallucinates times and invents exam
  rows from advertisement dates. Examora pairs LLM structured extraction with
  deterministic validators and source-text repair, so the failure modes we
  *know* about are fixed in code. The model handles layout variance; the code
  enforces truth.
- **Pluggable inference graph.** Cloud (OCR.space + Groq) for deployability and
  latency; local (EasyOCR + Ollama SLM) for privacy, offline use, and zero
  marginal cost. One config flag re-routes the graph, and every path passes
  the same validation boundary — an architecture decision, not a vendor lock-in.
- **Text-layer-first.** The cheapest, fastest, most accurate OCR is the one you
  don't run. Digital PDFs skip OCR entirely.
- **Human-in-the-loop as a feature.** For a high-stakes, low-frequency document,
  a 10-second review step beats silent automation. Confidence is earned by
  showing the student exactly what was understood.
- **Trust-labelled geography.** A wrong distance presented confidently is worse
  than an honest approximation. Pins carry precision labels, estimates are
  marked as estimates, and unverifiable centres fail honestly instead of
  inventing numbers.
- **Firestore direct reads + API-gated writes.** Real-time listeners give the
  UI instant updates without polling; privileged logic stays behind an
  authenticated API with ownership checks.
- **Free-tier-aware engineering.** Page rendering/compression under OCR API
  caps, geocode caching with TTLs, ETA sampling budgets, and a slim cloud
  dependency set keep the whole system runnable at zero infrastructure cost.

### Known limitations (honest list)
- Notification dispatch runs in-process on a single instance; a sleeping
  free-tier host can delay reminders until it wakes. An external cron trigger
  endpoint exists as the mitigation path.
- Exam times are stored as local wall-clock times (IST-pinned host) rather than
  timezone-aware instants — correct for the current single-timezone user base,
  first on the list if that changes.
- No edit-exam flow yet; corrections happen at review time or by re-upload.

## Roadmap

- [ ] Edit exam + re-upload/merge into existing date-sheet rows
- [ ] Timezone-aware scheduling and multi-device push tokens
- [ ] `.ics` calendar export and shareable exam plans
- [ ] HEIC photo support and offline/PWA mode
- [ ] Automated test suite: extraction fixtures per issuer format, API contract tests
- [ ] Type-checking and lint coverage for the full TypeScript surface
- [ ] Institution dashboards for schools/coaching centres

---

*Built by Mahi Kandari — B.Tech, Chandigarh University. Examora is designed,
built, and deployed end-to-end: product design, frontend, backend, AI pipeline,
and cloud infrastructure.*
