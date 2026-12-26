import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { addDoc, collection } from "firebase/firestore";
import { ArrowLeft, Check, FileText, Plus, Trash2 } from "lucide-react";
import type { User } from "firebase/auth";
import Screen from "../components/Screen";
import { Button } from "../components/design/DesignSystem";
import { useAuth } from "../contexts/AuthContext";
import { db } from "../services/firebase";
import clayCalendar from "../assets/brand/clay-calendar.webp";

interface DateSheetRow {
  id: string;
  subject: string;
  date: string; // yyyy-mm-dd for the date input
  time: string; // HH:MM for the time input
  centre: string;
}

const MONTHS: Record<string, number> = {
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2,
  apr: 3, april: 3, may: 4, jun: 5, june: 5, jul: 6, july: 6,
  aug: 7, august: 7, sep: 8, sept: 8, september: 8, oct: 9, october: 9,
  nov: 10, november: 10, dec: 11, december: 11,
};

let rowCounter = 0;
function emptyRow(): DateSheetRow {
  rowCounter += 1;
  return { id: `row-${Date.now()}-${rowCounter}`, subject: "", date: "", time: "", centre: "" };
}

function toISODate(year: number, monthIndex: number, day: number): string | null {
  const date = new Date(year, monthIndex, day);
  if (date.getFullYear() !== year || date.getMonth() !== monthIndex || date.getDate() !== day) {
    return null;
  }
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${year}-${pad(monthIndex + 1)}-${pad(day)}`;
}

/* No year on the sheet: assume the next occurrence of that day. */
function resolveYear(monthIndex: number, day: number): number {
  const now = new Date();
  const candidate = new Date(now.getFullYear(), monthIndex, day);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return candidate < today ? now.getFullYear() + 1 : now.getFullYear();
}

function extractDate(line: string): { iso: string; rest: string } | null {
  let match = line.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  if (match) {
    const iso = toISODate(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    if (iso) return { iso, rest: line.replace(match[0], " ") };
  }
  match = line.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/);
  if (match) {
    const iso = toISODate(Number(match[3]), Number(match[2]) - 1, Number(match[1]));
    if (iso) return { iso, rest: line.replace(match[0], " ") };
  }
  match = line.match(
    /\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b\.?(?:\s*,?\s*(\d{4}))?/i
  );
  if (match) {
    const month = MONTHS[match[2].toLowerCase()];
    const day = Number(match[1]);
    const year = match[3] ? Number(match[3]) : resolveYear(month, day);
    const iso = toISODate(year, month, day);
    if (iso) return { iso, rest: line.replace(match[0], " ") };
  }
  match = line.match(
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s*,?\s*(\d{4}))?/i
  );
  if (match) {
    const month = MONTHS[match[1].toLowerCase()];
    const day = Number(match[2]);
    const year = match[3] ? Number(match[3]) : resolveYear(month, day);
    const iso = toISODate(year, month, day);
    if (iso) return { iso, rest: line.replace(match[0], " ") };
  }
  return null;
}

function extractTime(line: string): { time: string; rest: string } {
  const match = line.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i)
    || line.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  if (!match) return { time: "", rest: line };
  let hours = Number(match[1]);
  const minutes = match[2] ? Number(match[2]) : 0;
  const meridiem = match[3]?.toLowerCase();
  if (meridiem === "pm" && hours < 12) hours += 12;
  if (meridiem === "am" && hours === 12) hours = 0;
  if (hours > 23 || minutes > 59) return { time: "", rest: line };
  const pad = (value: number) => String(value).padStart(2, "0");
  // Drop a trailing range end ("11:00 AM - 1:00 PM" keeps 11:00).
  const rest = line
    .replace(match[0], " ")
    .replace(/[-–—]\s*\d{1,2}(?::\d{2})?\s*(?:am|pm)?\b/i, " ");
  return { time: `${pad(hours)}:${pad(minutes)}`, rest };
}

function cleanSubject(value: string): string {
  return value
    .replace(/\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)\b/gi, " ")
    .replace(/^\s*\d+[.)]\s*/, " ")
    .replace(/[|•·]/g, " ")
    .replace(/\s*[-–—:]\s*/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s,;.-]+|[\s,;.-]+$/g, "")
    .trim();
}

export function parseDateSheetText(text: string): DateSheetRow[] {
  const rows: DateSheetRow[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const date = extractDate(line);
    if (!date) continue;
    const { time, rest } = extractTime(date.rest);
    const subject = cleanSubject(rest);
    if (!subject) continue;
    rows.push({ ...emptyRow(), subject, date: date.iso, time });
  }
  return rows;
}

function formatTime(time: string): string | null {
  const match = time.match(/^(\d{2}):(\d{2})$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const suffix = hours >= 12 ? "PM" : "AM";
  const display = hours % 12 === 0 ? 12 : hours % 12;
  return `${display}:${match[2]} ${suffix}`;
}

function rowError(row: DateSheetRow): string | null {
  if (!row.subject.trim()) return "Add the subject name.";
  if (!row.date) return "Add the exam date.";
  const match = row.date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match || !toISODate(Number(match[1]), Number(match[2]) - 1, Number(match[3]))) {
    return "That date doesn't look right.";
  }
  return null;
}

const TONES = ["mint", "peach", "blue", "lavender", "pink"] as const;

const DateSheet: React.FC = () => {
  const { user } = useAuth() as { user: User | null };
  const navigate = useNavigate();
  const [pasteText, setPasteText] = useState("");
  const [rows, setRows] = useState<DateSheetRow[]>(() => [emptyRow()]);
  const [pasteMessage, setPasteMessage] = useState<string | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [addedCount, setAddedCount] = useState<number | null>(null);

  const validCount = useMemo(() => rows.filter((row) => !rowError(row)).length, [rows]);

  const updateRow = (id: string, patch: Partial<DateSheetRow>) => {
    setRows((current) => current.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  };

  const handleParse = () => {
    const parsed = parseDateSheetText(pasteText);
    if (parsed.length === 0) {
      setPasteMessage(
        "We couldn't find exams in that text. Check each line has a date and subject — or add the rows yourself below."
      );
      return;
    }
    setPasteMessage(null);
    setShowErrors(false);
    setSaveMessage(null);
    setRows(parsed);
  };

  const handleSave = async () => {
    if (!user || saving) return;
    setShowErrors(true);
    const validRows = rows.filter((row) => !rowError(row));
    if (validRows.length === 0) {
      setSaveMessage("Fix the highlighted rows first — each exam needs a subject and a date.");
      return;
    }
    setSaving(true);
    setSaveMessage(null);
    const results = await Promise.allSettled(
      validRows.map((row) => {
        const reportingTime = formatTime(row.time);
        return addDoc(collection(db, "exams"), {
          userId: user.uid,
          status: "completed",
          confirmation_status: true,
          source: "date-sheet",
          exam_title: row.subject.trim(),
          exam_date: row.date,
          exam_start_time: reportingTime,
          reporting_time: reportingTime,
          gate_closing_time: null,
          gate_details: null,
          center_name: row.centre.trim() || null,
          center_address: null,
          required_documents: ["Admit card", "Photo ID"],
          extracted_instructions: [],
          upload_timestamp: new Date().toISOString(),
        });
      })
    );
    const savedIds = new Set(
      validRows.filter((_, index) => results[index].status === "fulfilled").map((row) => row.id)
    );
    const failedCount = validRows.length - savedIds.size;
    setSaving(false);

    if (failedCount === 0 && savedIds.size === rows.length) {
      setAddedCount(savedIds.size);
      return;
    }
    setRows((current) => current.filter((row) => !savedIds.has(row.id)));
    setSaveMessage(
      savedIds.size > 0
        ? `${savedIds.size} exam${savedIds.size === 1 ? "" : "s"} added. ${failedCount > 0 ? `${failedCount} couldn't be saved — ` : ""}the rows below still need attention.`
        : "We couldn't save these exams. Check your connection, then try again."
    );
  };

  if (addedCount !== null) {
    return (
      <Screen withNav className="examora-datesheet-page">
        <section className="examora-datesheet-done" aria-live="polite">
          <img className="examora-clay examora-clay--datesheet" src={clayCalendar} alt="" aria-hidden="true" />
          <p className="examora-eyebrow">DATE SHEET ADDED</p>
          <h1>{addedCount} exam{addedCount === 1 ? "" : "s"} <strong>added</strong></h1>
          <p>
            They're on your home screen and calendar. Add each admit card when it
            arrives and Examora will fill in the centre, gate and leaving time.
          </p>
          <div className="examora-datesheet-done__actions">
            <Button onClick={() => navigate("/exams")}>View exams</Button>
            <Button variant="secondary" onClick={() => navigate("/home")}>Done</Button>
          </div>
        </section>
      </Screen>
    );
  }

  return (
    <Screen withNav className="examora-datesheet-page">
      <header className="examora-appbar">
        <button
          className="examora-icon-btn"
          type="button"
          aria-label="Back"
          onClick={() => navigate("/home")}
        >
          <ArrowLeft size={19} aria-hidden="true" />
        </button>
        <h1>Date sheet</h1>
      </header>

      <p className="examora-datesheet-intro">
        Add all your exams at once from your date sheet.
      </p>

      <section className="examora-datesheet-paste" aria-labelledby="datesheet-paste-heading">
        <h2 id="datesheet-paste-heading">Paste your date sheet</h2>
        <p>One exam per line — date, subject and time in any order.</p>
        <label className="examora-datesheet-sr" htmlFor="datesheet-paste">Date sheet text</label>
        <textarea
          id="datesheet-paste"
          value={pasteText}
          onChange={(event) => setPasteText(event.target.value)}
          placeholder={"27 Dec 2026 – Data Structures – 11:00 AM\n29/12/2026 Operating Systems 2 PM\nJan 2, 2027 Computer Networks"}
          rows={5}
        />
        {pasteMessage && <p className="examora-inline-message" role="status">{pasteMessage}</p>}
        <Button variant="secondary" onClick={handleParse} disabled={!pasteText.trim()}>
          <FileText size={18} aria-hidden="true" /> Read date sheet
        </Button>
      </section>

      <section className="examora-datesheet-review" aria-labelledby="datesheet-review-heading">
        <div className="examora-section-title-row">
          <h2 className="examora-section-heading" id="datesheet-review-heading">Check your exams</h2>
          <span className="examora-count-pill">{validCount} ready</span>
        </div>
        <p className="examora-datesheet-review__hint">
          Fix anything that looks off. Centre is optional — add the university,
          school or organisation name if you know it and the map will use it.
          Your admit card can fill it in later.
        </p>

        <div className="examora-datesheet-rows">
          {rows.map((row, index) => {
            const error = showErrors ? rowError(row) : null;
            return (
              <div
                className={`examora-datesheet-row${error ? " is-invalid" : ""}`}
                key={row.id}
              >
                <span
                  className={`examora-datesheet-row__badge examora-datesheet-row__badge--${TONES[index % TONES.length]}`}
                  aria-hidden="true"
                >
                  {index + 1}
                </span>
                <div className="examora-datesheet-row__fields">
                  <label>
                    <span>Subject</span>
                    <input
                      type="text"
                      value={row.subject}
                      placeholder="Data Structures"
                      aria-invalid={Boolean(error && !row.subject.trim())}
                      onChange={(event) => updateRow(row.id, { subject: event.target.value })}
                    />
                  </label>
                  <div className="examora-datesheet-row__pair">
                    <label>
                      <span>Date</span>
                      <input
                        type="date"
                        value={row.date}
                        aria-invalid={Boolean(error && !row.date)}
                        onChange={(event) => updateRow(row.id, { date: event.target.value })}
                      />
                    </label>
                    <label>
                      <span>Reporting time</span>
                      <input
                        type="time"
                        value={row.time}
                        onChange={(event) => updateRow(row.id, { time: event.target.value })}
                      />
                    </label>
                  </div>
                  <label>
                    <span>Exam centre (optional)</span>
                    <input
                      type="text"
                      value={row.centre}
                      placeholder="University, school or organisation name"
                      onChange={(event) => updateRow(row.id, { centre: event.target.value })}
                    />
                  </label>
                  {error && <p className="examora-datesheet-row__error" role="alert">{error}</p>}
                </div>
                <button
                  className="examora-datesheet-row__delete"
                  type="button"
                  aria-label={`Remove ${row.subject.trim() || `exam ${index + 1}`}`}
                  disabled={rows.length === 1}
                  onClick={() => setRows((current) => current.filter((item) => item.id !== row.id))}
                >
                  <Trash2 size={17} aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>

        <button
          className="examora-datesheet-add"
          type="button"
          onClick={() => setRows((current) => [...current, emptyRow()])}
        >
          <Plus size={18} aria-hidden="true" /> Add another exam
        </button>

        {saveMessage && <p className="examora-inline-message" role="status">{saveMessage}</p>}
        <Button loading={saving} disabled={saving} onClick={handleSave}>
          <Check size={18} aria-hidden="true" />
          {saving ? "Adding exams…" : `Add ${validCount || ""} exam${validCount === 1 ? "" : "s"}`.trim()}
        </Button>
      </section>
    </Screen>
  );
};

export default DateSheet;
