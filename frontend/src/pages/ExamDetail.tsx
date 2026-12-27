import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { arrayUnion, doc, onSnapshot, updateDoc } from "firebase/firestore";
import {
  ArrowLeft,
  ArrowUpRight,
  BellRing,
  CalendarDays,
  Check,
  Clock3,
  ListChecks,
  MapPin,
  Share2,
} from "lucide-react";
import clayBackpack from "../assets/brand/clay-backpack.webp";
import type { User } from "firebase/auth";
import Screen from "../components/Screen";
import {
  Button,
  ChecklistRow,
  ErrorState,
  LoadingState,
  StatusLabel,
  TextField,
} from "../components/design/DesignSystem";
import { useCountdown } from "../hooks/useCountdown";
import { useAuth } from "../contexts/AuthContext";
import { auth, db } from "../services/firebase";
import { confirmExam } from "../services/exam";
import { generateGoogleCalendarUrl } from "../utils/calendar";
import { formatExamDate, getExamCentre, isExamCompleted, parseExamDate } from "../utils/examPresentation";
import { parseTimeToMinutes } from "../utils/examSchedule";
import { ChronosVisualization } from "../components/ChronosVisualization";
import { ExamRouteMap } from "../components/ExamRouteMap";
import { useTravelAssessment } from "../utils/travelDistance";
import { normalizeDocuments } from "../utils/documents";
import { normalizeInstructions } from "../utils/instructions";
import TimeWheelPicker, {
  formatWheelTime,
  minutesToWheelTime,
  wheelTimeToMinutes,
  type WheelTime,
} from "../components/TimeWheelPicker";

interface Reminder {
  label: string;
  time: string;
  created_at?: string;
  scheduled_at?: string;
}

// One reminder identity: same label + same time (case/space-insensitive)
// is the same reminder, however many copies were stored.
function reminderKey(reminder: Reminder): string {
  return `${reminder.label.trim().toLowerCase()}|${reminder.time.trim().toUpperCase()}`;
}

function dedupeReminders(list: Reminder[]): Reminder[] {
  const seen = new Set<string>();
  return list.filter((reminder) => {
    if (!reminder || typeof reminder.label !== "string" || typeof reminder.time !== "string") return false;
    const key = reminderKey(reminder);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

interface ExamData {
  id: string;
  exam_title?: string;
  exam_date?: string;
  exam_start_time?: string;
  reporting_time?: string;
  gate_closing_time?: string;
  gate_details?: string;
  safe_departure_time?: string;
  predicted_arrival_time?: string;
  travel_minutes?: number;
  center_name?: string;
  center_address?: string;
  center?: string;
  center_lat?: number;
  center_lng?: number;
  lat?: number;
  lng?: number;
  required_documents?: string[] | string;
  extracted_instructions?: string[] | string;
  reminders?: Reminder[];
  completed?: boolean;
  source?: string;
  traffic_data?: Record<string, number>;
  traffic_data_source?: "live" | "estimated" | null;
  location_permission?: "granted" | "denied";
  location_shared?: boolean;
  origin?: string | null;
  long_distance?: boolean;
  distance_km?: number;
}

function toList(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  return typeof value === "string"
    ? value.split(",").map((item) => item.trim()).filter(Boolean)
    : [];
}

function getCoordinates(value: number | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

// Display-only split for alternatives, e.g.
// "One original photo ID (PAN Card or Aadhaar Card)" renders as a
// main line plus a muted "PAN Card | Aadhaar Card" sub-line.
// The stored item (and its single tick) is unchanged.
function splitDocumentAlternatives(item: string): { main: string; options: string | null } {
  const match = item.match(/^(.+?)\s*\(([^()]+)\)\s*(.*)$/);
  if (!match) return { main: item, options: null };
  const [, before, inside, after] = match;
  if (!/\bor\b/i.test(inside)) return { main: item, options: null };
  const options = inside
    .split(/\s+or\s+/i)
    .map((option) => option.trim())
    .filter(Boolean);
  if (options.length < 2) return { main: item, options: null };
  const main = [before.trim(), after.trim()].filter(Boolean).join(" ");
  return { main, options: options.join(" | ") };
}

const ExamDetail: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth() as { user: User | null };
  const [exam, setExam] = useState<ExamData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retryKey, setRetryKey] = useState(0);
  const [addingReminder, setAddingReminder] = useState(false);
  const [savingReminder, setSavingReminder] = useState(false);
  const savingReminderRef = useRef(false);
  const [reminderLabel, setReminderLabel] = useState("");
  const [reminderWheel, setReminderWheel] = useState<WheelTime>({ hour: 7, minute: 0, meridiem: "AM" });
  const [reminderMessage, setReminderMessage] = useState("");
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [reminderError, setReminderError] = useState("");
  const [shareMessage, setShareMessage] = useState("");
  const [sharingLocation, setSharingLocation] = useState(false);
  const [locationMessage, setLocationMessage] = useState("");
  // Document ticks are local to this visit (not persisted).
  const [checkedDocuments, setCheckedDocuments] = useState<Set<string>>(new Set());
  const [centreDraft, setCentreDraft] = useState("");
  const [savingCentre, setSavingCentre] = useState(false);
  const [centreMessage, setCentreMessage] = useState("");

  useEffect(() => {
    if (!id) {
      setError("This exam link is incomplete.");
      setLoading(false);
      return;
    }

    setLoading(true);
    setError("");
    setCheckedDocuments(new Set());
    const unsubscribe = onSnapshot(
      doc(db, "exams", id),
      (snapshot) => {
        if (!snapshot.exists()) {
          setExam(null);
          setError("This exam plan couldn't be found.");
          setLoading(false);
          return;
        }
        const data = snapshot.data() as Omit<ExamData, "id">;
        const nextExam = { ...data, id: snapshot.id };
        setExam(nextExam);
        setReminders(dedupeReminders(Array.isArray(data.reminders) ? data.reminders : []));
        setLoading(false);
      },
      (cause) => {
        console.error("Failed to load exam details:", cause);
        setError("We couldn't load this plan. Check your connection and try again.");
        setLoading(false);
      }
    );
    return () => unsubscribe();
  }, [id, retryKey]);

  const travel = useTravelAssessment(exam);
  const examDateEarly = parseExamDate(exam?.exam_date);
  const isCompletedEarly = exam?.completed === true
    || Boolean(examDateEarly && isExamCompleted(exam?.exam_date));
  const countdown = useCountdown(
    exam?.exam_date,
    isCompletedEarly
      ? undefined
      : travel.status === "long-distance" || travel.status === "checking"
        ? exam?.reporting_time
        : exam?.safe_departure_time,
  );
  const hasCentre = Boolean(
    exam?.center_name?.trim() || exam?.center?.trim() || exam?.center_address?.trim(),
  );
  const centreName = exam ? getExamCentre(exam) : "Centre not provided";
  const centreAddress = [exam?.center_name || exam?.center, exam?.center_address]
    .filter((part): part is string => Boolean(part?.trim()))
    .join(", ");
  const mapsUrl = centreAddress
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(centreAddress)}`
    : null;
  const documents = useMemo(() => normalizeDocuments(exam?.required_documents), [exam?.required_documents]);
  const instructions = useMemo(() => normalizeInstructions(exam?.extracted_instructions), [exam?.extracted_instructions]);
  const examDate = parseExamDate(exam?.exam_date);
  const completed = exam?.completed === true || Boolean(examDate && isExamCompleted(exam?.exam_date));
  const isDateSheet = exam?.source === "date-sheet";
  const calendarUrl = !completed && exam && examDate
    && ((travel.status !== "long-distance" && travel.status !== "checking"
        && parseTimeToMinutes(exam.safe_departure_time) !== null)
      || parseTimeToMinutes(exam.reporting_time) !== null)
    ? generateGoogleCalendarUrl({
      exam_title: exam.exam_title,
      exam_date: exam.exam_date,
      reporting_time: exam.reporting_time,
      safe_departure_time: travel.status === "long-distance" || travel.status === "checking"
        ? undefined
        : exam.safe_departure_time,
      center_name: exam.center_name,
      center_address: exam.center_address,
      center: exam.center,
      required_documents: documents,
    })
    : null;

  // Mirror of the backend rule: the chosen time on the exam date, except
  // evening (>= 5 PM) night/pack/documents reminders, which fire the
  // previous evening. Stored as scheduled_at so the engine is unambiguous.
  const reminderScheduledAt = (label: string, wheel: WheelTime): string | undefined => {
    const date = parseExamDate(exam?.exam_date);
    if (!date) return undefined;
    const minutes = wheelTimeToMinutes(wheel);
    const when = new Date(date);
    when.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
    const lowered = label.toLowerCase();
    if (
      minutes >= 17 * 60
      && ["night", "before", "pack", "document"].some((word) => lowered.includes(word))
    ) {
      when.setDate(when.getDate() - 1);
    }
    const pad = (part: number) => String(part).padStart(2, "0");
    return `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`
      + `T${pad(when.getHours())}:${pad(when.getMinutes())}:00`;
  };

  const describeFireTime = (scheduledAt: string | undefined, time: string): string => {
    if (!scheduledAt) return `at ${time}`;
    const when = new Date(scheduledAt);
    if (Number.isNaN(when.getTime())) return `at ${time}`;
    const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
    const dayDiff = Math.round((startOfDay(when) - startOfDay(new Date())) / 86_400_000);
    const dateText = when.toLocaleDateString("en-IN", {
      weekday: "short", day: "numeric", month: "short", year: "numeric",
    });
    const relative = dayDiff === 0 ? "today" : dayDiff === 1 ? "tomorrow" : dayDiff === -1 ? "yesterday" : null;
    return relative ? `${relative}, ${dateText} at ${time}` : `on ${dateText} at ${time}`;
  };

  const handleAddReminder = async () => {
    // Synchronous in-flight guard: a double tap / double invoke must not
    // write twice (differing created_at would defeat arrayUnion dedupe).
    if (savingReminderRef.current) return;
    const label = reminderLabel.trim();
    if (!label || !id) {
      setReminderError("Give your reminder a label first.");
      return;
    }

    const time = formatWheelTime(reminderWheel);
    const scheduledAt = reminderScheduledAt(label, reminderWheel);
    const newReminder: Reminder = {
      label,
      time,
      created_at: new Date().toISOString(),
      ...(scheduledAt ? { scheduled_at: scheduledAt } : {}),
    };
    if (reminders.some((reminder) => reminderKey(reminder) === reminderKey(newReminder))) {
      setReminderLabel("");
      setAddingReminder(false);
      setReminderError("");
      setReminderMessage(
        `That reminder is already set — we'll notify you ${describeFireTime(scheduledAt, time)}.`,
      );
      return;
    }
    savingReminderRef.current = true;
    setSavingReminder(true);
    setReminderError("");
    try {
      await updateDoc(doc(db, "exams", id), { reminders: arrayUnion(newReminder) });
      // Dedupe the optimistic append: the Firestore snapshot may already
      // have delivered this reminder, which previously showed it twice.
      setReminders((current) => dedupeReminders([...current, newReminder]));
      setReminderLabel("");
      setAddingReminder(false);
      setReminderMessage(
        `Reminder saved — we'll notify you ${describeFireTime(scheduledAt, time)}.`,
      );
    } catch (cause) {
      console.error("Failed to save reminder:", cause);
      setReminderError("This reminder couldn't be saved. Please try again.");
    } finally {
      savingReminderRef.current = false;
      setSavingReminder(false);
    }
  };

  const handleDeleteReminder = async (index: number) => {
    if (!id) return;
    // Remove every stored copy of this label+time, not just the shown row.
    const target = reminders[index];
    const next = target
      ? reminders.filter((reminder) => reminderKey(reminder) !== reminderKey(target))
      : reminders.filter((_, itemIndex) => itemIndex !== index);
    setReminders(next);
    setReminderMessage("");
    try {
      await updateDoc(doc(db, "exams", id), { reminders: next });
    } catch (cause) {
      console.error("Failed to delete reminder:", cause);
      setReminders(reminders);
      setReminderError("That reminder couldn't be deleted. Please try again.");
    }
  };

  const handleAddCentre = async () => {
    const name = centreDraft.trim();
    if (!id || !name || savingCentre) return;
    setSavingCentre(true);
    setCentreMessage("");
    try {
      await updateDoc(doc(db, "exams", id), { center_name: name });
      setCentreDraft("");
      // Snapshot delivers the new centre; the map section appears and
      // geocodes from the name the user just typed.
    } catch (cause) {
      console.error("Failed to save centre:", cause);
      setCentreMessage("Couldn't save the centre. Check your connection and try again.");
    } finally {
      setSavingCentre(false);
    }
  };

  const toggleCheckedDocument = (item: string) => {
    setCheckedDocuments((current) => {
      const next = new Set(current);
      if (next.has(item)) next.delete(item); else next.add(item);
      return next;
    });
  };

  const handleShare = useCallback(async () => {
    if (!exam) return;
    setShareMessage("");
    try {
      if (navigator.share) {
        await navigator.share({
          title: exam.exam_title || "Exam plan",
          text: `Exam plan for ${exam.exam_title || "my upcoming exam"}`,
          url: window.location.href,
        });
        setShareMessage("Exam plan shared.");
        return;
      }
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(window.location.href);
        setShareMessage("Plan link copied.");
        return;
      }
      setShareMessage("Sharing isn't supported here. You can copy the page link from your browser.");
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError") return;
      console.error("Failed to share exam plan:", cause);
      setShareMessage("The plan link couldn't be shared. Please try again.");
    }
  }, [exam]);

  const handleShareLocation = async () => {
    if (!exam || !id) return;
    if (!user || !auth.currentUser) {
      setLocationMessage("Your session has ended. Sign in again before sharing your location.");
      return;
    }
    if (!navigator.geolocation) {
      setLocationMessage("Location sharing isn't supported in this browser. You can still use the rest of your plan.");
      return;
    }

    setLocationMessage("");
    setSharingLocation(true);
    try {
      const position = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          timeout: 10000,
          maximumAge: 300000,
        });
      });
      const fields: Record<string, unknown> = {
        userId: user.uid,
        location_permission: "granted",
        location_shared: true,
        origin: `${position.coords.latitude},${position.coords.longitude}`,
        required_documents: documents,
        extracted_instructions: instructions,
      };
      for (const key of [
        "exam_title",
        "exam_date",
        "exam_start_time",
        "reporting_time",
        "center_name",
        "center_address",
        "center",
        "gate_details",
        "gate_closing_time",
      ] as const) {
        if (typeof exam[key] === "string") fields[key] = exam[key];
      }

      await confirmExam(id, fields);
      try {
        localStorage.setItem("examora_user_origin", fields.origin as string);
        localStorage.setItem("examora_location_permission", "granted");
      } catch {
        // The exam record still carries the origin for the route map.
      }
      setLocationMessage("Location shared. Your travel details are being updated.");
    } catch (cause) {
      if (
        typeof cause === "object"
        && cause !== null
        && "code" in cause
        && typeof cause.code === "number"
      ) {
        setLocationMessage(cause.code === 1
          ? "Location wasn't shared. Your saved plan is unchanged, and you can continue without it."
          : "We couldn't get your location just now. You can try sharing again.");
      } else {
        console.error("Failed to update the travel plan with location:", cause);
        setLocationMessage(cause instanceof Error
          ? cause.message
          : "Your travel estimate couldn't be updated. Please try again.");
      }
    } finally {
      setSharingLocation(false);
    }
  };

  if (loading) {
    return <Screen withNav><LoadingState message="Loading your exam plan…" /></Screen>;
  }

  if (error || !exam) {
    return (
      <Screen withNav>
        <ErrorState
          title="Exam plan unavailable"
          message={error || "This exam plan couldn't be found."}
          illustration={<img className="examora-clay examora-clay--empty" src={clayBackpack} alt="" aria-hidden="true" />}
          onRetry={() => setRetryKey((key) => key + 1)}
          retryLabel="Try again"
          secondaryAction={
            <Button variant="secondary" onClick={() => navigate("/exams")}>
              Back to exams
            </Button>
          }
        />
      </Screen>
    );
  }

  const daysLeft = examDate
    ? Math.max(Math.round((new Date(examDate.getFullYear(), examDate.getMonth(), examDate.getDate()).getTime()
      - new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate()).getTime()) / 86_400_000), 0)
    : null;

  return (
    <Screen withNav className="examora-detail-page">
      <header className="examora-detail-header">
        <Button
          variant="ghost"
          className="examora-back-button examora-back-button--circle"
          onClick={() => navigate(-1)}
          aria-label="Go back"
        >
<ArrowLeft size={20} aria-hidden="true" />
        </Button>
        <button className="examora-share-button" type="button" onClick={handleShare} aria-label="Share exam plan">
          <Share2 size={19} aria-hidden="true" />
        </button>
      </header>
      {shareMessage && <p className="examora-inline-message" role="status">{shareMessage}</p>}

      <section className="examora-detail-overview">
        <div className="examora-detail-overview__top">
          <p className="examora-eyebrow">EXAM PLAN</p>
          <StatusLabel status={completed ? "completed" : "upcoming"}>
            {completed ? "Completed" : daysLeft === null ? "Date needed" : daysLeft === 0 ? "Today" : `${daysLeft} days to go`}
          </StatusLabel>
        </div>
        <h1>{exam.exam_title || "Exam"}</h1>
        <div className="examora-detail-overview__facts">
          <span><CalendarDays size={16} aria-hidden="true" />{formatExamDate(exam.exam_date, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</span>
          {exam.reporting_time && <span><Clock3 size={16} aria-hidden="true" />Reports {exam.reporting_time}</span>}
        </div>
      </section>

      <ChronosVisualization key={exam.id} exam={exam} countdown={completed ? undefined : countdown} completed={completed} examDate={examDate} />

      <section className="examora-detail-section" aria-labelledby="centre-heading">
        <div className="examora-detail-section__heading">
          <div className="examora-detail-section__icon examora-detail-section__icon--pink"><MapPin size={20} aria-hidden="true" /></div>
          <div>
            <h2 id="centre-heading">Exam centre</h2>
            <p>{hasCentre ? centreName : "Centre not added yet"}</p>
          </div>
        </div>
        {exam.center_address && <p className="examora-detail-muted">{exam.center_address}</p>}
        {!hasCentre && (
          <>
            <p className="examora-detail-muted">
              Add the university, school or organisation where this exam is
              held and Examora will draw the route and leaving plan from it.
            </p>
            <TextField
              label="Exam centre"
              value={centreDraft}
              onChange={(event) => setCentreDraft(event.target.value)}
              placeholder="University, school or organisation name"
            />
            {centreMessage && <p className="examora-inline-message" role="alert">{centreMessage}</p>}
            <Button
              variant="secondary"
              className="examora-detail-full-action"
              onClick={handleAddCentre}
              disabled={!centreDraft.trim() || savingCentre}
            >
              {savingCentre ? "Saving centre…" : "Save centre"}
            </Button>
          </>
        )}
        {hasCentre && (
        <ExamRouteMap
          examId={exam.id}
          centreName={centreName}
          centreAddress={centreAddress}
          centreLat={getCoordinates(exam.center_lat ?? exam.lat)}
          centreLng={getCoordinates(exam.center_lng ?? exam.lng)}
          savedOrigin={exam.origin}
          onShareLocation={handleShareLocation}
          sharingLocation={sharingLocation}
          completed={completed}
        />
        )}
        {locationMessage && <p className="examora-inline-message" role="status">{locationMessage}</p>}
        {!hasCentre ? null : mapsUrl ? (
          <a className="examora-detail-action-link" href={mapsUrl} target="_blank" rel="noopener noreferrer">
            Open address in Google Maps <ArrowUpRight size={17} aria-hidden="true" />
          </a>
        ) : (
          <p className="examora-detail-muted">No centre address is available to open in Maps.</p>
        )}
      </section>

      {calendarUrl && (
        <section className="examora-detail-section" aria-labelledby="calendar-heading">
          <div className="examora-detail-section__heading">
            <div className="examora-detail-section__icon examora-detail-section__icon--lavender"><CalendarDays size={20} aria-hidden="true" /></div>
            <div>
              <h2 id="calendar-heading">Calendar</h2>
              <p>Add this exam plan to Google Calendar.</p>
            </div>
          </div>
          <a className="examora-detail-action-link" href={calendarUrl} target="_blank" rel="noopener noreferrer">
            Add to Google Calendar <ArrowUpRight size={17} aria-hidden="true" />
          </a>
        </section>
      )}

      {!isDateSheet && (
      <section className="examora-detail-section" aria-labelledby="documents-heading">
        <div className="examora-documents-heading">
          <div>
            <h2 id="documents-heading">{completed ? "Documents" : "Documents to bring"}</h2>
            <p>{completed ? "What the admit card asked you to bring." : "Tap each item as you pack it."}</p>
          </div>
          <img className="examora-documents-art" src={clayBackpack} alt="" aria-hidden="true" />
        </div>
        {documents.length ? (
          <ul className="examora-detail-checklist examora-document-checklist">
            {documents.map((item, index) => {
              const key = `${item}-${index}`;
              const checked = checkedDocuments.has(item);
              const { main, options } = splitDocumentAlternatives(item);
              return (
                <li key={key}>
                  <button
                    type="button"
                    className={`examora-document-row${checked ? " is-checked" : ""}`}
                    aria-pressed={checked}
                    onClick={() => toggleCheckedDocument(item)}
                  >
                    <span className="examora-document-row__check" aria-hidden="true">
                      {checked && <Check size={15} strokeWidth={3} />}
                    </span>
                    <span className="examora-document-row__text">
                      <span className="examora-document-row__main">{main}</span>
                      {options && (
                        <span className="examora-document-row__options">{options}</span>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="examora-detail-muted">No document checklist was found in this admit card.</p>
        )}
      </section>
      )}

      <section className="examora-detail-section" aria-labelledby="instructions-heading">
        <div className="examora-detail-section__heading">
          <div className="examora-detail-section__icon examora-detail-section__icon--peach"><ListChecks size={20} aria-hidden="true" /></div>
          <div>
            <h2 id="instructions-heading">Exam-day instructions</h2>
            <p>Details extracted from the admit card</p>
          </div>
        </div>
        {instructions.length ? (
          <ul className="examora-detail-checklist">
            {instructions.map((line, index) => (
              <ChecklistRow key={`${line}-${index}`} label={line} state="pending" />
            ))}
          </ul>
        ) : (
          <p className="examora-detail-muted">No special instructions were found.</p>
        )}
      </section>

      <section className="examora-detail-section" aria-labelledby="reminders-heading">
        <div className="examora-detail-section__heading">
          <div className="examora-detail-section__icon examora-detail-section__icon--mint"><BellRing size={20} aria-hidden="true" /></div>
          <div>
            <h2 id="reminders-heading">Reminders</h2>
            <p>Saved with this exam plan</p>
          </div>
        </div>
        {reminders.length ? (
          <ul className="examora-reminder-list">
            {reminders.map((reminder, index) => (
              <li key={`${reminder.label}-${reminder.time}-${index}`}>
                <span className="examora-reminder-list__label">
                  {reminder.label}
                  {reminder.scheduled_at && exam?.exam_date
                    && !reminder.scheduled_at.startsWith(exam.exam_date.slice(0, 10)) ? (
                      <small>Night before</small>
                    ) : null}
                </span>
                <span className="examora-reminder-list__side">
                  <strong>{reminder.time}</strong>
                  {completed ? null : (
                    <button
                      type="button"
                      className="examora-reminder-delete"
                      aria-label={`Delete reminder ${reminder.label}`}
                      onClick={() => handleDeleteReminder(index)}
                    >
                      Delete
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="examora-detail-muted">{completed ? "No reminders were set for this exam." : "No reminders are set for this exam."}</p>
        )}
        {reminderMessage ? (
          <p className="examora-reminder-saved" role="status">{reminderMessage}</p>
        ) : null}
        {reminderError && !addingReminder ? (
          <p className="examora-inline-error" role="alert">{reminderError}</p>
        ) : null}
        {completed ? null : addingReminder ? (
          <div className="examora-reminder-form">
            <TextField
              label="Reminder label"
              value={reminderLabel}
              onChange={(event) => setReminderLabel(event.target.value)}
              placeholder="For example, pack your documents"
            />
            <div className="examora-reminder-time">
              <span className="examora-reminder-time__label" id="reminder-time-label">
                Reminder time
              </span>
              <TimeWheelPicker value={reminderWheel} onChange={setReminderWheel} />
              <p className="examora-reminder-time__hint">
                Fires at {formatWheelTime(reminderWheel)} on exam day. Evening
                reminders about packing or documents fire the night before.
              </p>
            </div>
            {reminderError && <p className="examora-inline-error" role="alert">{reminderError}</p>}
            <div className="examora-reminder-form__actions">
              <Button variant="secondary" onClick={() => setAddingReminder(false)} disabled={savingReminder}>
                Cancel
              </Button>
              <Button onClick={handleAddReminder} loading={savingReminder} disabled={savingReminder}>Save reminder</Button>
            </div>
          </div>
        ) : (
          <Button
            variant="secondary"
            className="examora-add-reminder examora-detail-full-action"
            onClick={() => {
              setReminderError("");
              setReminderMessage("");
              const leaveMinutes = parseTimeToMinutes(exam?.safe_departure_time);
              setReminderWheel(
                leaveMinutes !== null
                  ? minutesToWheelTime(leaveMinutes - 30)
                  : { hour: 7, minute: 0, meridiem: "AM" },
              );
              setAddingReminder(true);
            }}
          >
            + Add a reminder
          </Button>
        )}
      </section>

      <p className="examora-detail-source-note">
        Exam details come from your uploaded admit card and may need checking against the original.
      </p>
    </Screen>
  );
};

export default ExamDetail;
