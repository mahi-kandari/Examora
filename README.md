# Examora — Intelligent Exam Logistics & Day-Plan Assistant

Examora is a premium consumer web application built to eliminate exam-day anxiety for students. By combining OCR document parsing, real-time traffic-aware travel calculations (**Chronos**), and live GPS proximity tracking (**Geofence**), Examora automatically turns complex, text-heavy admit cards into a clean, stress-free exam day plan.

---

## ⚡ Core Features

- 📄 **Instant Admit Card OCR & Parsing**: Automatically extracts exam titles, dates, reporting times, gate closing deadlines, seat numbers, dress codes, and mandatory document checklists from PDFs and images.
- 🕒 **Chronos Travel Assistant**: Displays your exact recommended departure time, estimated travel duration, safety buffer status, and an interactive *"What if you leave later?"* departure simulator.
- 📡 **Live Geofence & Proximity Tracker**: Tracks your real-time GPS location relative to your test centre using Haversine distance math with road curvature adjustment, triggering alerts when inside the 2.0 km geofence zone.
- 📅 **1-Tap Google Calendar Sync**: Generates structured Google Calendar events pre-populated with reporting times, departure warnings, required document checklists, and direct Google Maps navigation links.

---

## 🛠️ Tech Stack

### **Frontend**
- **Framework**: React 19 + TypeScript
- **Build Tool**: Vite
- **Styling**: Tailwind CSS v4 + Vanilla CSS Design Tokens
- **Icons**: Lucide React + Heroicons
- **Charts & Animation**: Chart.js, React-ChartJS-2, Framer Motion
- **Routing**: React Router v7

### **Backend & Engine**
- **Framework**: Python 3.11+ + FastAPI
- **OCR Engine**: EasyOCR, PyMuPDF (`fitz`), PyTesseract, OpenCV
- **Server**: Uvicorn
- **Database & Auth**: Firebase Authentication, Cloud Firestore (Real-time listeners)
- **Maps & Geolocation**: Browser Geolocation API + Google Maps Directions API

---

## 🔑 Required Local Environment Variables

Create a `.env` file in the root directory **or** in `backend/`
(refer to `.env.example`) — both locations are loaded, and
`backend/.env` takes precedence when a variable is set in both:

```env
# Path to your Firebase service account JSON key file
FIREBASE_CREDENTIALS=/path/to/service-account.json

# Background notification & reminder scheduler interval in minutes
SCHEDULER_INTERVAL_MINUTES=15

# Comma-separated frontend origins allowed by the backend (scheme + host, no path)
# Defaults to the local Vite origins when unset; localhost/127.0.0.1 dev ports are allowed
CORS_ORIGINS=https://your-frontend.example.com

# (Optional) Google Maps API key for live traffic-aware travel estimates
GOOGLE_MAPS_API_KEY=your_google_maps_api_key_here

# (Optional) Writable path for ETA sample caching
CHRONOS_CACHE_PATH=/tmp/examora-eta_cache.json

# Admit-card extraction: auto | cloud | local (see pipeline section below)
EXTRACTION_MODE=auto
OCR_SPACE_API_KEY=your_ocr_space_key_here
GROQ_API_KEY=your_groq_key_here
GROQ_MODEL=openai/gpt-oss-120b
```

For the **Frontend**, configure your Firebase project variables in `frontend/src/services/firebase.ts` (or `frontend/.env`):

```env
VITE_API_BASE_URL=http://localhost:8000
VITE_FIREBASE_API_KEY=your_api_key
VITE_FIREBASE_AUTH_DOMAIN=your_project.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=your_project_id
VITE_FIREBASE_STORAGE_BUCKET=your_project.appspot.com
VITE_FIREBASE_MESSAGING_SENDER_ID=your_sender_id
VITE_FIREBASE_APP_ID=your_app_id
```

Set `CORS_ORIGINS` in the backend deployment to the exact origin(s) serving the
frontend. Include the scheme (for example, `https://`) and separate multiple
origins with commas.

---

## 🔎 Admit-Card Extraction Pipeline

Extraction is pluggable and config-selected with `EXTRACTION_MODE`
(`auto` | `cloud` | `local`, default `auto`):

1. **PDF text layer first** — digitally-issued admit-card PDFs carry
   embedded text; when present it is read directly with PyMuPDF and
   OCR is skipped entirely (instant, free, most accurate).
2. **Cloud OCR + structuring** (production) — scanned PDFs/photos go
   to [OCR.space](https://ocr.space/ocrapi) (pages rendered and
   compressed under its 1 MB free-tier cap), then
   [Groq](https://console.groq.com) (`openai/gpt-oss-120b` by
   default; the retired `llama-3.3-70b-versatile` is auto-mapped to it)
   structures the text into the strict 9-field schema. Times are
   stored 24-hour (`14:00`) and displayed with AM/PM.
3. **Local fallback** — EasyOCR + Tesseract and Ollama `qwen2.5:3b`
   run fully offline on your own machine. Any cloud failure falls
   back here automatically; `EXTRACTION_MODE=local` never calls the
   cloud APIs at all.

Whichever engine runs, output passes the same validator: exactly 9
known keys, types checked, lengths capped, ID alternatives collapsed
into one checklist item. Uploaded files are deleted after extraction
and raw OCR text is never stored (length + hash only).

**Free API keys** (no card needed):

- OCR.space: https://ocr.space/ocrapi/freekey — 25,000 requests/month
- Groq: https://console.groq.com/keys — free tier, create an API key

Put them in `.env` locally — project root or `backend/.env`
(backend wins if both set a variable; copy `.env.example`) — or in your host's
environment-variable settings when deploying — never commit real
keys. For a cloud host, install the slim
`requirements-cloud.txt` instead of `requirements.txt`: EasyOCR,
Ollama, OpenCV and Tesseract are only needed for local mode.

---

## 📦 Dependencies & Installation

### **Prerequisites**
- **Node.js**: v18.0 or higher
- **Python**: v3.10 or higher
- **Tesseract OCR**: (Optional fallback for OCR)

---

### **1. Backend Setup**

```bash
# Navigate to repository root
cd examora-engine

# Create virtual environment
python -m venv venv

# Activate virtual environment
# On macOS/Linux:
source venv/bin/activate
# On Windows:
# venv\Scripts\activate

# Install dependencies
pip install -r requirements.txt

# Start the FastAPI server
uvicorn backend.main:app --reload --port 8000
```

---

### **2. Frontend Setup**

```bash
# Install frontend dependencies from the repository root
npm --prefix frontend install

# Start Vite dev server from the repository root
npm run dev
```

The application will run locally at `http://localhost:5173`.

You can also run frontend commands directly from `frontend/` with
`npm run dev`, `npm run build`, or `npm run lint`.

---

## 🧪 Verification & Production Build

To verify code correctness and build the production bundle:

```bash
cd frontend
npm run build
```

---

## 📄 License

Distributed under the MIT License. See `LICENSE` for details.
