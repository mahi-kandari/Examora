import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { arrayUnion, doc, onSnapshot, updateDoc } from "firebase/firestore";
import {
  ArrowLeft,
  CalendarDays,
  Clock3,
  MapPin,
  Share2,
} from "lucide-react";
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
import { useGeofence } from "../hooks/useGeofence";
import { useAuth } from "../contexts/AuthContext";
import { auth, db } from "../services/firebase";
import { confirmExam } from "../services/exam";
import { generateGoogleCalendarUrl } from "../utils/calendar";
import { formatExamDate, getExamCentre, isExamCompleted, parseExamDate } from "../utils/examPresentation";
import { parseTimeToMinutes } from "../utils/examSchedule";
import { ChronosVisualization } from "../components/ChronosVisualization";

interface Reminder {
  label: string;
  time: string;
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
  traffic_data?: Record<string, number>;
  traffic_data_source?: "live" | "estimated" | null;
  location_permission?: "granted" | "denied";
  location_shared?: boolean;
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
  const [reminderLabel, setReminderLabel] = useState("");
  const [reminderTime, setReminderTime] = useState("");
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [reminderError, setReminderError] = useState("");
  const [shareMessage, setShareMessage] = useState("");
  const [sharingLocation, setSharingLocation] = useState(false);
  const [locationMessage, setLocationMessage] = useState("");

  useEffect(() => {
    if (!id) {
      setError("This exam link is incomplete.");
      setLoading(false);
      return;
    }

    setLoading(true);
    setError("");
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
        setReminders(Array.isArray(data.reminders) ? data.reminders : []);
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

  const countdown = useCountdown(exam?.exam_date, exam?.safe_departure_time);
  const centreName = exam ? getExamCentre(exam) : "Centre not provided";
  const centreAddress = [exam?.center_name || exam?.center, exam?.center_address]
    .filter((part): part is string => Boolean(part?.trim()))
    .join(", ");
  const mapsUrl = centreAddress
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(centreAddress)}`
    : null;
  const hasCoordinates = exam !== null
    && getCoordinates(exam.center_lat ?? exam.lat) !== null
    && getCoordinates(exam.center_lng ?? exam.lng) !== null;
  const locationAllowed = exam?.location_permission === "granted" && exam.location_shared === true;
  const geofence = useGeofence(
    hasCoordinates ? getCoordinates(exam?.center_lat ?? exam?.lat) : null,
    hasCoordinates ? getCoordinates(exam?.center_lng ?? exam?.lng) : null,
    locationAllowed
  );
  const documents = useMemo(() => toList(exam?.required_documents), [exam?.required_documents]);
  const instructions = useMemo(() => toList(exam?.extracted_instructions), [exam?.extracted_instructions]);
  const examDate = parseExamDate(exam?.exam_date);
  const completed = Boolean(examDate && isExamCompleted(exam?.exam_date));
  const calendarUrl = exam && examDate
    && (parseTimeToMinutes(exam.safe_departure_time) !== null
      || parseTimeToMinutes(exam.reporting_time) !== null)
    ? generateGoogleCalendarUrl({
      exam_title: exam.exam_title,
      exam_date: exam.exam_date,
      reporting_time: exam.reporting_time,
      safe_departure_time: exam.safe_departure_time,
      center_name: exam.center_name,
      center_address: exam.center_address,
      center: exam.center,
      required_documents: toList(exam.required_documents),
    })
    : null;

  const handleAddReminder = async () => {
    if (!reminderLabel.trim() || !reminderTime.trim() || !id) {
      setReminderError("Enter both a reminder label and time.");
      return;
    }

    const newReminder = { label: reminderLabel.trim(), time: reminderTime.trim() };
    setSavingReminder(true);
    setReminderError("");
    try {
      await updateDoc(doc(db, "exams", id), { reminders: arrayUnion(newReminder) });
      setReminders((current) => [...current, newReminder]);
      setReminderLabel("");
      setReminderTime("");
      setAddingReminder(false);
    } catch (cause) {
      console.error("Failed to save reminder:", cause);
      setReminderError("This reminder couldn't be saved. Please try again.");
    } finally {
      setSavingReminder(false);
    }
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
          illustration={<img src="/design-assets/illustrations/cloud.svg" alt="" />}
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
          className="examora-back-button"
          onClick={() => navigate(-1)}
          aria-label="Go back"
        >
          <ArrowLeft size={19} aria-hidden="true" />
          <span>Back</span>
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

      <ChronosVisualization key={exam.id} exam={exam} countdown={countdown} />

      <section className="examora-detail-section" aria-labelledby="proximity-heading">
        <div className="examora-detail-section__heading">
          <div className="examora-detail-section__icon"><MapPin size={19} aria-hidden="true" /></div>
          <div>
            <h2 id="proximity-heading">Centre proximity</h2>
            <p>Distance alerts need location and centre coordinates.</p>
          </div>
        </div>
        {!hasCoordinates ? (
          <p className="examora-detail-muted">
            Centre coordinates weren't included in this exam record, so a distance estimate isn't available.
          </p>
        ) : !locationAllowed ? (
          <p className="examora-detail-muted">
            Location wasn't shared for this plan. You can still use the address and travel details above.
          </p>
        ) : (
          <div className="examora-geofence-status">
            {geofence.isLoading ? (
              <p role="status">Checking your location…</p>
            ) : geofence.distanceKm !== null ? (
              <p>{geofence.proximityMessage}</p>
            ) : (
              <p>{geofence.error || "Location is unavailable."}</p>
            )}
            <Button
              variant="secondary"
              className="examora-geofence-retry"
              onClick={geofence.requestGPS}
              loading={geofence.isLoading}
            >
              Refresh location
            </Button>
          </div>
        )}
        {!locationAllowed && (
          <div className="examora-location-sharing">
            <p className="examora-detail-muted">
              Share your location to refresh the journey estimate. This is optional; the rest of your plan remains available.
            </p>
            <Button
              variant="secondary"
              onClick={handleShareLocation}
              loading={sharingLocation}
            >
              {sharingLocation ? "Updating travel details…" : "Share my location"}
            </Button>
          </div>
        )}
        {locationMessage && <p className="examora-inline-message" role="status">{locationMessage}</p>}
      </section>

      <section className="examora-detail-section" aria-labelledby="centre-heading">
        <div className="examora-detail-section__heading">
          <div className="examora-detail-section__icon"><MapPin size={19} aria-hidden="true" /></div>
          <div>
            <h2 id="centre-heading">Exam centre</h2>
            <p>{centreName}</p>
          </div>
        </div>
        {exam.center_address && <p className="examora-detail-muted">{exam.center_address}</p>}
        {mapsUrl ? (
          <a className="examora-inline-link" href={mapsUrl} target="_blank" rel="noopener noreferrer">
            Open address in Google Maps
          </a>
        ) : (
          <p className="examora-detail-muted">No centre address is available to open in Maps.</p>
        )}
      </section>

      {calendarUrl && (
        <section className="examora-detail-section" aria-labelledby="calendar-heading">
          <div className="examora-detail-section__heading">
            <div className="examora-detail-section__icon"><CalendarDays size={19} aria-hidden="true" /></div>
            <div>
              <h2 id="calendar-heading">Calendar</h2>
              <p>Add this exam plan to Google Calendar.</p>
            </div>
          </div>
          <a className="examora-inline-link" href={calendarUrl} target="_blank" rel="noopener noreferrer">
            Add to Google Calendar
          </a>
        </section>
      )}

      <section className="examora-detail-section" aria-labelledby="documents-heading">
        <div className="examora-detail-section__heading">
          <div className="examora-detail-section__icon"><CalendarDays size={19} aria-hidden="true" /></div>
          <div>
            <h2 id="documents-heading">Documents to bring</h2>
            <p>Items found in the admit card</p>
          </div>
        </div>
        {documents.length ? (
          <ul className="examora-detail-checklist">
            {documents.map((item, index) => (
              <ChecklistRow key={`${item}-${index}`} label={item} state="pending" />
            ))}
          </ul>
        ) : (
          <p className="examora-detail-muted">No document checklist was found in this admit card.</p>
        )}
      </section>

      <section className="examora-detail-section" aria-labelledby="instructions-heading">
        <div className="examora-detail-section__heading">
          <div className="examora-detail-section__icon"><Clock3 size={19} aria-hidden="true" /></div>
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
          <div className="examora-detail-section__icon"><Clock3 size={19} aria-hidden="true" /></div>
          <div>
            <h2 id="reminders-heading">Reminders</h2>
            <p>Saved with this exam plan</p>
          </div>
        </div>
        {reminders.length ? (
          <ul className="examora-reminder-list">
            {reminders.map((reminder, index) => (
              <li key={`${reminder.label}-${reminder.time}-${index}`}>
                <span>{reminder.label}</span>
                <strong>{reminder.time}</strong>
              </li>
            ))}
          </ul>
        ) : (
          <p className="examora-detail-muted">No reminders are set for this exam.</p>
        )}
        {addingReminder ? (
          <div className="examora-reminder-form">
            <TextField
              label="Reminder label"
              value={reminderLabel}
              onChange={(event) => setReminderLabel(event.target.value)}
              placeholder="For example, pack your documents"
            />
            <TextField
              label="Reminder time"
              value={reminderTime}
              onChange={(event) => setReminderTime(event.target.value)}
              placeholder="For example, 7:00 AM"
            />
            {reminderError && <p className="examora-inline-error" role="alert">{reminderError}</p>}
            <div className="examora-reminder-form__actions">
              <Button variant="secondary" onClick={() => setAddingReminder(false)} disabled={savingReminder}>
                Cancel
              </Button>
              <Button onClick={handleAddReminder} loading={savingReminder}>Save reminder</Button>
            </div>
          </div>
        ) : (
          <Button
            variant="secondary"
            className="examora-add-reminder"
            onClick={() => {
              setReminderError("");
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
