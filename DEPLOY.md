# Deploying Examora — step by step

Order matters: **backend first** (you need its URL), then frontend env vars,
then tell the backend the frontend's domain (CORS), then Firebase, then test.
Total: about 30–40 minutes, most of it waiting for builds.

Before anything: commit and push everything (Render and Vercel deploy from GitHub).

```
cd /Users/mahikandari/examora-engine
git log --all --oneline -- backend/serviceAccountKey.json
```
Nothing printed = safe. If a line prints, **stop** — that key must be rotated first.
```
git add -A
git status        # must NOT list backend/.env, serviceAccountKey.json, venv/, node_modules/
git commit -m "Deploy configs: Render backend, Vercel frontend, health check"
git push
```

---

## 1. Backend on Render (free)

1. Go to https://dashboard.render.com → **New +** → **Blueprint**.
2. Connect GitHub if asked, pick the **Examora** repo. Render reads `render.yaml`
   automatically and creates a web service named **examora-api** (free plan).
3. Render asks for the secret values (the `sync: false` ones). Paste each:
   - `FIREBASE_CREDENTIALS_JSON` — open `backend/serviceAccountKey.json` on your Mac
     in a text editor, select **all** (Cmd+A), copy, paste the whole thing as the value.
     It is one long JSON blob; that is correct. Never paste it in chat or commit it.
   - `OCR_SPACE_API_KEY` — same value as in your `backend/.env`.
   - `GROQ_API_KEY` — same value as in your `backend/.env`.
   - `NOTIFICATIONS_CRON_SECRET` — invent any long random string (e.g. mash the keyboard
     for 30+ characters). You only need it if you later call the cron endpoint.
   - `CORS_ORIGINS` — for now put `http://localhost:5173`. You will replace it in step 3
     once the Vercel domain exists.
   - `GOOGLE_MAPS_API_KEY` — optional; paste the value from `backend/.env` if you have
     one there, otherwise leave blank (departure times fall back to estimates).
   The rest (`TZ=Asia/Kolkata`, `EXTRACTION_MODE=cloud`, `GROQ_MODEL=openai/gpt-oss-120b`,
   cache paths, Python version) are already set by `render.yaml` — don't change them.
4. Click **Apply / Create**. First build takes a few minutes (installing
   `requirements-cloud.txt` — the slim cloud set, no EasyOCR/Ollama).
5. When it says **Live**, copy the service URL, like `https://examora-api.onrender.com`.
6. Check it: open `https://examora-api.onrender.com/health` in your browser.
   You should see `{"status":"ok","service":"examora-backend","firestore":true}`.
   - `firestore:false` means the service-account JSON paste went wrong — redo that value.
   - Free tier sleeps after ~15 min idle; the first request after sleep takes
     ~30–60 seconds. That is normal, not a bug. The notification scheduler only
     runs while the service is awake, so reminders can be late on free tier.

## 2. Frontend on Vercel

Your PR #1 preview already built successfully, so the Vercel project exists.

1. Vercel dashboard → the Examora project → **Settings → General → Root Directory**.
   Either setting now works (`frontend` uses `frontend/vercel.json`; repo root uses
   the root `vercel.json` which builds `frontend/`). If the preview built fine,
   **leave it as it is**.
2. **Settings → Environment Variables** — add these for **Production** (and Preview):
   - `VITE_API_BASE_URL` = your Render URL from step 1, e.g. `https://examora-api.onrender.com`
     (no trailing slash, no `/health`)
   - `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`,
     `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`,
     `VITE_FIREBASE_APP_ID`, `VITE_VAPID_KEY` — copy the values from
     `frontend/.env` on your Mac, same names, same values.
   (These Firebase web values are public client config, not secrets — but still
   copy them yourself; don't paste them in chat.)
3. Merge PR #1 into `main` (or **Deployments → ⋯ → Promote to Production** on the
   Ready preview). Wait for the production deployment to finish.
4. Copy the production domain, like `https://examora.vercel.app`.

## 3. Tell the backend the frontend domain (CORS)

1. Render dashboard → **examora-api** → **Environment**.
2. Set `CORS_ORIGINS` to your Vercel domain plus local dev, comma-separated,
   no trailing slash:
   `https://examora.vercel.app,http://localhost:5173`
   (use your real domain). If you later add a custom domain, add it here too.
3. Save — Render redeploys automatically. Wait until it is Live again.

## 4. Firebase

1. **Authorized domains** (needed for Google sign-in on the live site):
   https://console.firebase.google.com → your project → **Authentication →
   Settings → Authorized domains → Add domain** → your Vercel domain
   (just the domain, no `https://`).
2. **Firestore rules** — from your Mac terminal:
   ```
   cd /Users/mahikandari/examora-engine
   firebase deploy --only firestore:rules
   ```
   If it says no project is selected, run `firebase use examora-engine` first
   (the project ID must match `VITE_FIREBASE_PROJECT_ID`), then deploy again.
   Success looks like `Deploy complete!`.

## 5. Live smoke test (the Teacher card)

1. Open the live Vercel site, sign in (Google sign-in working = authorized domain OK).
2. Delete the old saved Teacher exam if it is still there (it stored 02:00 from
   before the AM/PM fix).
3. Upload `admit-card-teacher-cgc-5jan2027.pdf`.
   - First upload after idle may take ~a minute while Render wakes up.
4. Render dashboard → **examora-api → Logs** should show:
   `cloud_ocr=True, cloud_llm=True`, `PDF text layer used`, and
   `Groq (openai/gpt-oss-120b) structured the extraction.`
5. Success screen must read: departure **~01:00 PM**, reporting **02:00 PM**,
   "Your afternoon at a glance", countdown in days.
6. Open the exam plan: map draws (Mohali/CGC area), leave-by bar spans suggested
   departure → reporting. Check Home, Calendar, documents, reminders, date-sheet,
   and a completed exam still look right.

## 6. Before sharing the link publicly

- Add a real contact email to Privacy/Terms.
- Remember free-tier limits: Render sleeps when idle (slow first load, reminders
  only while awake), OCR.space 25,000 requests/month, Groq free-tier rate limits.
- Keep the backend at **one instance** — scaling out would double-send notifications.

## If something breaks

- **Site loads but upload fails / CORS error in console** → step 3 value doesn't
  exactly match the Vercel domain (check `https://`, no trailing slash), or Render
  hasn't finished redeploying.
- **`firestore:false` on /health** → re-paste `FIREBASE_CREDENTIALS_JSON` (whole file).
- **Google sign-in popup error `auth/unauthorized-domain`** → step 4.1 not done
  for this exact domain.
- **Blank page on refresh at /exams/...** → SPA rewrite missing; confirm
  `vercel.json` was in the pushed commit and redeploy.
- **Everything slow once, then fast** → Render free-tier wake-up. Normal.
