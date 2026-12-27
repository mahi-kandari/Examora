import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { arrayUnion, doc, getDoc, onSnapshot, updateDoc } from "firebase/firestore";
import type { User } from "firebase/auth";
import { ArrowRight, BedDouble, ClipboardCheck, DoorClosed, Home, MapPin, Route, TrainFront } from "lucide-react";
import Screen from "../components/Screen";
import {
  Button,
  ErrorState,
  LoadingState,
} from "../components/design/DesignSystem";
import { useAuth } from "../contexts/AuthContext";
import { useCountdown } from "../hooks/useCountdown";
import { db } from "../services/firebase";
import { formatMinutesToTime, formatTimeDisplay, getGateClosingTime, getTrafficPoints, parseTimeToMinutes, roundMinutes } from "../utils/examSchedule";
import { formatExamDate, parseExamDate } from "../utils/examPresentation";
import { formatDistanceKm, longDistanceMessage, useTravelAssessment } from "../utils/travelDistance";
import { computeRouteDeparture, useRoutePlan } from "../utils/routePlan";
import clayBackpack from "../assets/brand/clay-backpack.webp";
import { normalizeDocuments } from "../utils/documents";

interface SuccessExam {
  id: string;
  exam_title?: string;
  exam_date?: string;
  reporting_time?: string;
  gate_closing_time?: string;
  gate_details?: string;
  extracted_instructions?: string[] | string;
  safe_departure_time?: string;
  predicted_arrival_time?: string;
  travel_minutes?: number;
  center_name?: string;
  center_address?: string;
  center?: string;
  required_documents?: string[] | string;
  reminders?: { label: string; time: string; created_at?: string; scheduled_at?: string }[];
  default_reminders_set?: boolean;
  traffic_data?: Record<string, number>;
  traffic_data_source?: "live" | "estimated" | null;
  location_shared?: boolean;
  location_permission?: "granted" | "denied";
  center_lat?: number;
  center_lng?: number;
  lat?: number;
  lng?: number;
  origin?: string | null;
  long_distance?: boolean;
  distance_km?: number;
  source?: string;
  group_id?: string;
  exams?: { subject?: string; date?: string }[];
}

function toList(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  return typeof value === "string"
    ? value.split(",").map((item) => item.trim()).filter(Boolean)
    : [];
}

const Success: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const boardCount = Number(searchParams.get("count") || 0);
  const navigate = useNavigate();
  const { user } = useAuth() as { user: User | null };
  const [exam, setExam] = useState<SuccessExam | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retryKey, setRetryKey] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [reminderStatus, setReminderStatus] = useState<"idle" | "saving" | "saved" | "failed" | "skipped">("idle");
  const defaultRemindersAttemptedFor = useRef<string | null>(null);
  const travel = useTravelAssessment(exam);
  const isLongDistance = travel.status === "long-distance";
  // Real route (cached by the route map on ExamDetail) beats the saved
  // estimate everywhere on this screen too.
  const cachedRoute = useRoutePlan(id, travel.origin, travel.destination);
  const routePlan = isLongDistance
    ? null
    : computeRouteDeparture(
        parseTimeToMinutes(exam?.reporting_time),
        cachedRoute?.minutes
      );
  // Stored times are 24-hour; every user-facing time shows AM/PM.
  const displayDepartureTime = routePlan
    ? formatMinutesToTime(routePlan.departureMinutes)
    : formatTimeDisplay(exam?.safe_departure_time) ?? undefined;
  const displayArrivalTime = routePlan
    ? formatMinutesToTime(routePlan.arrivalMinutes)
    : formatTimeDisplay(exam?.predicted_arrival_time) ?? undefined;
  const displayReportingTime = formatTimeDisplay(exam?.reporting_time) ?? undefined;

  // Google Pay-style tick first, then the page reveals section by section.
  useEffect(() => {
    if (!exam) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setRevealed(true);
      return;
    }
    const timer = window.setTimeout(() => setRevealed(true), 1250);
    return () => window.clearTimeout(timer);
  }, [exam]);

  // Default reminders, timed by Chronos: created once, on first Success load,
  // only when the plan has no reminders yet. arrayUnion + the
  // default_reminders_set marker make revisits/re-confirms duplicate-proof.
  useEffect(() => {
    if (!exam || !user || !id) return;
    // Wait for the distance check so a far centre gets travel-day
    // reminders instead of a same-morning "time to leave".
    if (travel.status === "checking") return;
    if (defaultRemindersAttemptedFor.current === id) return;
    const existing = Array.isArray(exam.reminders) ? exam.reminders : [];
    if (existing.length > 0 || exam.default_reminders_set) {
      defaultRemindersAttemptedFor.current = id;
      setReminderStatus("saved");
      return;
    }
    defaultRemindersAttemptedFor.current = id;
    let cancelled = false;
    (async () => {
      try {
        const examDate = parseExamDate(exam.exam_date);
        if (!examDate) { if (!cancelled) setReminderStatus("skipped"); return; }
        examDate.setHours(0, 0, 0, 0);
        const now = new Date();
        const today = new Date(); today.setHours(0, 0, 0, 0);
        if (examDate < today) { if (!cancelled) setReminderStatus("skipped"); return; }

        // Respect the user's notification category preferences.
        let categories: Record<string, unknown> = {};
        try {
          const prefs = await getDoc(doc(db, "users", user.uid));
          const raw = prefs.exists() ? prefs.data().notificationCategories : null;
          if (raw && typeof raw === "object") categories = raw as Record<string, unknown>;
        } catch { /* defaults apply */ }

        const defaults: { label: string; time: string; created_at: string; scheduled_at: string }[] = [];
        const localIso = (when: Date) => {
          const pad = (part: number) => String(part).padStart(2, "0");
          return `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`
            + `T${pad(when.getHours())}:${pad(when.getMinutes())}:00`;
        };
        const createdAt = new Date().toISOString();
        const nightBefore = new Date(examDate);
        nightBefore.setDate(nightBefore.getDate() - 1);
        nightBefore.setHours(20, 0, 0, 0);
        if (isLongDistance) {
          const travelDay = new Date(examDate);
          travelDay.setDate(travelDay.getDate() - 1);
          travelDay.setHours(8, 0, 0, 0);
          if (categories.departure !== false && travelDay > now) {
            defaults.push({
              label: travel.city ? `Travel to ${travel.city} today` : "Travel to your exam city today",
              time: "8:00 AM",
              created_at: createdAt,
              scheduled_at: localIso(travelDay),
            });
          }
          if (categories.documents !== false && nightBefore > now) {
            defaults.push({ label: "Night before: check your documents", time: "8:00 PM", created_at: createdAt, scheduled_at: localIso(nightBefore) });
          }
          const reportingMinutes = parseTimeToMinutes(exam.reporting_time);
          if (categories.departure !== false && reportingMinutes !== null) {
            const reportAt = new Date(examDate.getTime() + reportingMinutes * 60_000);
            if (reportAt > now) {
              defaults.push({ label: "Report at the exam centre", time: formatMinutesToTime(reportingMinutes), created_at: createdAt, scheduled_at: localIso(reportAt) });
            }
          }
        } else if (categories.documents !== false && nightBefore > now) {
          defaults.push({ label: "Night before: check your documents", time: "8:00 PM", created_at: createdAt, scheduled_at: localIso(nightBefore) });
        }
        let leaveMinutes = isLongDistance ? null : routePlan?.departureMinutes ?? parseTimeToMinutes(exam.safe_departure_time);
        if (leaveMinutes === null) {
          const reporting = parseTimeToMinutes(exam.reporting_time);
          if (reporting !== null) {
            const travel = typeof exam.travel_minutes === "number" && Number.isFinite(exam.travel_minutes)
              ? roundMinutes(exam.travel_minutes) : 30;
            leaveMinutes = reporting - travel - 30;
          }
        }
        if (categories.departure !== false && leaveMinutes !== null) {
          const leaveAt = new Date(examDate.getTime() + leaveMinutes * 60_000);
          if (leaveAt > now) {
            defaults.push({ label: "Time to leave for your exam", time: formatMinutesToTime(leaveMinutes), created_at: createdAt, scheduled_at: localIso(leaveAt) });
          }
        }
        if (defaults.length === 0) { if (!cancelled) setReminderStatus("skipped"); return; }
        if (!cancelled) setReminderStatus("saving");
        await updateDoc(doc(db, "exams", id), {
          reminders: arrayUnion(...defaults),
          default_reminders_set: true,
        });
        if (!cancelled) setReminderStatus("saved");
      } catch (cause) {
        console.error("Failed to set default reminders:", cause);
        if (!cancelled) setReminderStatus("failed");
      }
    })();
    return () => { cancelled = true; };
  }, [exam, user, id, travel.status, travel.city, isLongDistance, routePlan]);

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
        setExam({ ...snapshot.data(), id: snapshot.id } as SuccessExam);
        setLoading(false);
      },
      (cause) => {
        console.error("Failed to load the saved exam plan:", cause);
        setError("We couldn't load the saved plan. Check your connection and try again.");
        setLoading(false);
      }
    );
    return () => unsubscribe();
  }, [id, retryKey]);

  const trafficPoints = useMemo(() => getTrafficPoints(exam?.traffic_data), [exam?.traffic_data]);
  const countdown = useCountdown(
    exam?.exam_date,
    isLongDistance || travel.status === "checking"
      ? exam?.reporting_time
      : displayDepartureTime,
  );
  const firstName = user?.displayName?.split(/\s+/)[0]
    || user?.email?.split("@")[0]
    || "there";
  if (loading) {
    return <Screen><LoadingState message="Loading your saved plan…" /></Screen>;
  }

  if (error || !exam) {
    return (
      <Screen>
        <ErrorState
          title="Your plan isn't available"
          message={error || "This exam plan couldn't be found."}
          illustration={<img className="examora-clay examora-clay--empty" src={clayBackpack} alt="" aria-hidden="true" />}
          onRetry={() => setRetryKey((key) => key + 1)}
          retryLabel="Try again"
          secondaryAction={
            <Button variant="secondary" onClick={() => navigate("/home")}>Back to home</Button>
          }
        />
      </Screen>
    );
  }

  const documents = normalizeDocuments(exam.required_documents);
  const isDateSheet = exam.source === "date-sheet";
  const reminders = Array.isArray(exam.reminders) ? exam.reminders : [];
  const centre = exam.center_name || exam.center || exam.center_address;
  const hasCentreAddress = Boolean(exam.center_address || exam.center);
  const gateClosingTime = getGateClosingTime(exam);
  const travelUnavailableMessage = !exam.reporting_time
    ? "A reporting time is needed before a departure suggestion can be prepared."
    : !exam.exam_date
      ? "An exam date is needed before a departure suggestion can be prepared."
      : !hasCentreAddress
        ? `A centre address is needed to estimate the journey. Reporting is ${displayReportingTime}${gateClosingTime ? ` and the gate closes at ${gateClosingTime}` : ""}.`
        : "A departure suggestion couldn't be prepared for this plan. Your exam details and checklist are still saved.";
  const travelSourceLabel = routePlan
    ? "Route-based plan"
    : exam.traffic_data_source === "live"
    ? "Live route estimate"
    : exam.traffic_data_source === "estimated"
      ? "Estimated travel times"
      : "Time-buffer suggestion";
  const mapsUrl = centre
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(centre)}`
    : null;
  const maxTravel = trafficPoints.reduce((max, point) => Math.max(max, point.travelMinutes), 0);
  const heaviest = trafficPoints.reduce(
    (worst, point) => (!worst || point.travelMinutes > worst.travelMinutes ? point : worst),
    null as (typeof trafficPoints)[number] | null,
  );
  const departureMinutes = routePlan?.departureMinutes ?? parseTimeToMinutes(exam.safe_departure_time);
  const suggestedPoint = departureMinutes === null || trafficPoints.length === 0
    ? null
    : trafficPoints.reduce((closest, point) =>
        Math.abs(point.departureMinutes - departureMinutes)
          < Math.abs(closest.departureMinutes - departureMinutes) ? point : closest);
  const reportingHour = (() => {
    const minutes = parseTimeToMinutes(exam.reporting_time);
    return minutes === null ? null : Math.floor(minutes / 60);
  })();
  const glanceHeading = isLongDistance
    ? "Your travel at a glance"
    : reportingHour !== null && reportingHour >= 17
      ? "Your evening at a glance"
      : reportingHour !== null && reportingHour >= 12
        ? "Your afternoon at a glance"
        : "Your morning at a glance";
  const morningSteps = (isLongDistance
    ? [
        { time: "Day before", label: travel.city ? `Travel to ${travel.city}` : "Travel to the centre city", Icon: TrainFront, tone: "lavender" },
        { time: "Night before", label: "Stay near the centre", Icon: BedDouble, tone: "pink" },
        displayReportingTime && { time: displayReportingTime, label: "Reporting", Icon: ClipboardCheck, tone: "blue" },
        gateClosingTime && { time: gateClosingTime, label: "Gate closes", Icon: DoorClosed, tone: "peach" },
      ]
    : [
        displayDepartureTime && { time: displayDepartureTime, label: "Leave home", Icon: Home, tone: "lavender" },
        displayArrivalTime && { time: displayArrivalTime, label: "Reach the centre", Icon: MapPin, tone: "pink" },
        displayReportingTime && { time: displayReportingTime, label: "Reporting", Icon: ClipboardCheck, tone: "blue" },
        gateClosingTime && { time: gateClosingTime, label: "Gate closes", Icon: DoorClosed, tone: "peach" },
      ]
  ).filter(Boolean) as { time: string; label: string; Icon: typeof Home; tone: string }[];

  return (
    <Screen className={`examora-success-page${revealed ? " is-revealed" : ""}`}>
      {!revealed && (
        <div className="examora-celebration" role="status" aria-label="Plan saved">
          <span className="examora-celebration__ring" aria-hidden="true" />
          <svg className="examora-celebration__tick" viewBox="0 0 96 96" aria-hidden="true">
            <circle cx="48" cy="48" r="44" />
            <path d="M30 50 L43 63 L67 36" />
          </svg>
          <p>Plan saved</p>
        </div>
      )}
      <section className="examora-success-message examora-reveal">
        <img className="examora-clay examora-clay--success" src={clayBackpack} alt="" aria-hidden="true" />
        <p className="examora-eyebrow">PLAN SAVED</p>
        <h1>You’re all set, {firstName}.</h1>
        <p>{exam.exam_title || "Your exam"} is organised — {isDateSheet ? "details and reminders" : "details, documents and reminders"} are in one place.</p>
        {boardCount > 1 && (
          <p className="examora-board-saved" role="status">
            {boardCount} board exams saved from this card. Your next exam,{" "}
            <strong>{exam.exam_title}</strong>, is shown below — the rest are on
            your home screen and calendar, each with its own reminders.
          </p>
        )}
      </section>

      <section className="examora-success-summary examora-reveal" aria-label="Saved plan summary">
        <div>
          <strong>{formatExamDate(exam.exam_date, { weekday: "short", day: "numeric", month: "short" })}</strong>
          <span>Exam date</span>
        </div>
        {!isDateSheet && (
          <div>
            <strong>{documents.length}</strong>
            <span>{documents.length === 1 ? "Document listed" : "Documents listed"}</span>
          </div>
        )}
        <div>
          <strong>{reminders.length}</strong>
          <span>{reminders.length === 1 ? "Reminder saved" : "Reminders saved"}</span>
        </div>
      </section>

      {travel.status === "checking" && (
        <section className="examora-success-travel examora-success-travel--unavailable examora-reveal">
          <div className="examora-success-travel__heading">
            <span className="examora-success-travel__icon"><Route size={20} aria-hidden="true" /></span>
            <div>
              <p className="examora-eyebrow">TRAVEL PLAN</p>
              <h2>Checking the distance</h2>
            </div>
          </div>
          <p role="status">Checking how far your centre is before suggesting a leaving time…</p>
        </section>
      )}

      {isLongDistance && (
        <section className="examora-success-travel examora-reveal">
          <div className="examora-success-travel__heading">
            <span className="examora-success-travel__icon"><TrainFront size={20} aria-hidden="true" /></span>
            <div>
              <p className="examora-eyebrow">LONG-DISTANCE CENTRE{travel.distanceKm !== null ? ` · ${formatDistanceKm(travel.distanceKm)} KM` : ""}</p>
              <h2>Travel the day before</h2>
            </div>
          </div>
          <p>{longDistanceMessage(travel)}</p>
          {exam.reporting_time && (
            <p>Reporting time <strong>{displayReportingTime}</strong> on exam day.</p>
          )}
          {countdown !== "--:--:--" && (
            <p className="examora-success-travel__countdown">Reporting in {countdown}</p>
          )}
        </section>
      )}

      {!isLongDistance && travel.status !== "checking" && displayDepartureTime && (
        <section className="examora-success-travel examora-reveal">
          <div className="examora-success-travel__heading">
            <span className="examora-success-travel__icon"><Route size={20} aria-hidden="true" /></span>
            <div>
              <p className="examora-eyebrow">{travelSourceLabel}</p>
              <h2>Suggested departure</h2>
            </div>
          </div>
          <strong className="examora-success-travel__time">{displayDepartureTime}</strong>
          {displayArrivalTime && (
            <p>Expected arrival <strong>{displayArrivalTime}</strong></p>
          )}
          {routePlan && (
            <p className="examora-success-travel__note">
              {routePlan.driveMinutes} min drive · plan allows {routePlan.travelMinutes} min
              travel + {routePlan.comfortBufferMinutes} min buffer before reporting.
            </p>
          )}
          {!routePlan && !exam.traffic_data_source && (
            <p className="examora-success-travel__note">This is a time-buffer suggestion; journey duration data isn’t available.</p>
          )}
          {countdown !== "--:--:--" && (
            <p className="examora-success-travel__countdown">Departure in {countdown}</p>
          )}
        </section>
      )}

      {(isLongDistance || (travel.status !== "checking" && displayDepartureTime)) && morningSteps.length > 0 && (
        <section className="examora-success-milestones examora-reveal" aria-label="Exam day times">
          <h2>{glanceHeading}</h2>
          <ol className="examora-morning-path">
            {morningSteps.map(({ time, label, Icon, tone }) => (
              <li key={label} className="examora-morning-path__step">
                <span className={`examora-morning-path__node examora-morning-path__node--${tone}`}>
                  <Icon size={22} aria-hidden="true" />
                </span>
                <span className="examora-morning-path__copy">
                  <strong>{time}</strong>
                  <span>{label}</span>
                </span>
              </li>
            ))}
          </ol>
          {!isLongDistance && routePlan ? (
            <p className="examora-morning-path__note">
              {routePlan.driveMinutes} min drive · plan allows {routePlan.travelMinutes} min travel + {routePlan.comfortBufferMinutes} min buffer.
            </p>
          ) : !isLongDistance && typeof exam.travel_minutes === "number" && (
            <p className="examora-morning-path__note">About {Math.round(exam.travel_minutes)} minutes on the road, based on the saved plan.</p>
          )}
        </section>
      )}

      {!isLongDistance && travel.status !== "checking" && !displayDepartureTime && (
        <section className="examora-success-travel examora-success-travel--unavailable examora-reveal">
          <div className="examora-success-travel__heading">
            <span className="examora-success-travel__icon"><MapPin size={20} aria-hidden="true" /></span>
            <div>
              <p className="examora-eyebrow">TRAVEL PLAN</p>
              <h2>No leaving time yet</h2>
            </div>
          </div>
          <p>{travelUnavailableMessage}</p>
          {!exam.location_shared && (
            <p>You can share your location from the full exam plan; sharing is optional.</p>
          )}
        </section>
      )}

      <section className="examora-success-details examora-reveal">
        <div className="examora-success-details__heading">
          <span className="examora-success-details__icon"><MapPin size={19} aria-hidden="true" /></span>
          <div>
            <h2>Exam centre</h2>
            <p>{centre || "Centre address not provided"}</p>
          </div>
        </div>
        {mapsUrl && (
          <a className="examora-inline-link" href={mapsUrl} target="_blank" rel="noopener noreferrer">
            Open address in Google Maps
          </a>
        )}
      </section>

      {!isLongDistance && travel.status !== "checking" && (
      <section className="examora-success-traffic examora-reveal" aria-labelledby="traffic-heading">
        <div className="examora-success-traffic__heading">
          <h2 id="traffic-heading">How long the trip takes</h2>
          {routePlan ? (
            <span className="examora-data-source examora-data-source--live">Route-based</span>
          ) : exam.traffic_data_source && (
            <span className={`examora-data-source examora-data-source--${exam.traffic_data_source}`}>
              {exam.traffic_data_source === "live" ? "Live" : "Estimated"}
            </span>
          )}
        </div>
        {routePlan ? (
          <p className="examora-traffic-bars__sentence">
            The drive itself is about {routePlan.driveMinutes} minutes
            {cachedRoute ? ` (${cachedRoute.km} km)` : ""}. The plan allows{" "}
            {routePlan.travelMinutes} minutes for travel plus a{" "}
            {routePlan.comfortBufferMinutes}-minute buffer, so leaving at{" "}
            {displayDepartureTime} gets you there by {displayArrivalTime},
            comfortably before reporting.
          </p>
        ) : trafficPoints.length > 0 ? (
          <>
            {heaviest && suggestedPoint && displayDepartureTime && (
              <p className="examora-traffic-bars__sentence">
                Traffic is heaviest around {heaviest.label} ({heaviest.travelMinutes} min).
                Leaving at {displayDepartureTime} keeps your trip to about {suggestedPoint.travelMinutes} minutes.
              </p>
            )}
            <div className="examora-traffic-bars" role="img"
              aria-label={`Travel minutes by departure time${suggestedPoint ? `; suggested departure ${displayDepartureTime}, about ${suggestedPoint.travelMinutes} minutes` : ""}`}>
              {trafficPoints.map((point, index) => {
                const isSuggested = suggestedPoint !== null
                  && point.departureMinutes === suggestedPoint.departureMinutes;
                const showLabel = index === 0 || index === trafficPoints.length - 1
                  || index % 2 === 0 || isSuggested;
                return (
                  <div key={point.label} className={`examora-traffic-bars__slot${isSuggested ? " is-suggested" : ""}`}>
                    {isSuggested && <span className="examora-traffic-bars__marker">Leave at {displayDepartureTime}</span>}
                    <span className="examora-traffic-bars__minutes">{point.travelMinutes}</span>
                    <span
                      className="examora-traffic-bars__bar"
                      style={{ height: `${maxTravel ? Math.max(14, Math.round((point.travelMinutes / maxTravel) * 120)) : 14}px` }}
                    />
                    <span className="examora-traffic-bars__time">{showLabel ? point.label.replace(":00", "") : "\u00a0"}</span>
                  </div>
                );
              })}
            </div>
            <p className="examora-traffic-bars__note">
              {exam.traffic_data_source === "live"
                ? "Bars show travel minutes if you leave at each time, from live route data."
                : "Bars show estimated travel minutes if you leave at each time — these are estimates, not live traffic readings."}
            </p>
          </>
        ) : (
          <p>Traffic-time data isn't available for this plan. The saved departure suggestion is shown above when provided.</p>
        )}
      </section>
      )}

      <p className="examora-success-footnote examora-reveal">
        {isDateSheet
          ? ""
          : documents.length
            ? `${documents.length} document ${documents.length === 1 ? "item is" : "items are"} listed in your plan.`
            : "No document checklist was extracted from this admit card."}
        {reminders.length > 0
          ? reminders.some((r) => r.label.startsWith("Travel to"))
            ? " We’ll remind you on your travel day and the night before."
            : reminders.some((r) => r.label.startsWith("Night before"))
              && reminders.some((r) => r.label.startsWith("Time to leave"))
              ? " We’ll remind you the night before and when it’s time to leave."
            : ` ${reminders.length} reminder${reminders.length === 1 ? " is" : "s are"} saved with this plan.`
          : reminderStatus === "saving" || reminderStatus === "idle"
            ? " Setting your reminders…"
            : reminderStatus === "failed"
              ? " We couldn’t set reminders automatically — you can add them from the full exam plan."
              : " No reminders are set."}
      </p>

      <Button onClick={() => navigate(`/exams/${exam.id}`)}>
        Open full exam plan <ArrowRight size={17} aria-hidden="true" />
      </Button>
    </Screen>
  );
};

export default Success;
