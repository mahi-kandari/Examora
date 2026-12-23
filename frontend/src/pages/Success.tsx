import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { doc, onSnapshot } from "firebase/firestore";
import type { User } from "firebase/auth";
import { ArrowRight, Check, MapPin, Route } from "lucide-react";
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Tooltip,
} from "chart.js";
import { Line } from "react-chartjs-2";
import Screen from "../components/Screen";
import {
  Button,
  ErrorState,
  LoadingState,
} from "../components/design/DesignSystem";
import { useAuth } from "../contexts/AuthContext";
import { useCountdown } from "../hooks/useCountdown";
import { db } from "../services/firebase";
import { getGateClosingTime, getTrafficPoints } from "../utils/examSchedule";
import { formatExamDate } from "../utils/examPresentation";

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Tooltip);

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
  reminders?: unknown[];
  traffic_data?: Record<string, number>;
  traffic_data_source?: "live" | "estimated" | null;
  location_shared?: boolean;
  location_permission?: "granted" | "denied";
}

function toList(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  return typeof value === "string"
    ? value.split(",").map((item) => item.trim()).filter(Boolean)
    : [];
}

const Success: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth() as { user: User | null };
  const [exam, setExam] = useState<SuccessExam | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retryKey, setRetryKey] = useState(0);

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
  const countdown = useCountdown(exam?.exam_date, exam?.safe_departure_time);
  const firstName = user?.displayName?.split(/\s+/)[0]
    || user?.email?.split("@")[0]
    || "there";
  const chartColors = useMemo(() => {
    const readToken = (name: string) =>
      getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return {
      line: readToken("--examora-amber"),
      text: readToken("--examora-ink-muted"),
      grid: readToken("--examora-line-subtle"),
    };
  }, []);

  const chartData = useMemo(() => ({
    labels: trafficPoints.map((point) => point.label),
    datasets: [{
      data: trafficPoints.map((point) => point.travelMinutes),
      borderColor: chartColors.line,
      backgroundColor: chartColors.line,
      borderWidth: 2.5,
      pointRadius: 2.5,
      pointHoverRadius: 5,
      pointBackgroundColor: chartColors.line,
      pointBorderWidth: 0,
      tension: .25,
    }],
  }), [trafficPoints, chartColors]);

  const chartOptions = useMemo(() => ({
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: {
        callbacks: {
          label: (context: { formattedValue: string }) => `${context.formattedValue} min travel time`,
        },
      },
    },
    scales: {
      x: {
        grid: { display: false },
        ticks: { color: chartColors.text, maxRotation: 0, autoSkip: true, maxTicksLimit: 7 },
      },
      y: {
        beginAtZero: true,
        grid: { color: chartColors.grid },
        ticks: { color: chartColors.text },
        title: { display: true, text: "Travel time (min)", color: chartColors.text },
      },
    },
  }), [chartColors]);

  if (loading) {
    return <Screen><LoadingState message="Loading your saved plan…" /></Screen>;
  }

  if (error || !exam) {
    return (
      <Screen>
        <ErrorState
          title="Your plan isn't available"
          message={error || "This exam plan couldn't be found."}
          illustration={<img src="/design-assets/illustrations/cloud.svg" alt="" />}
          onRetry={() => setRetryKey((key) => key + 1)}
          retryLabel="Try again"
          secondaryAction={
            <Button variant="secondary" onClick={() => navigate("/home")}>Back to home</Button>
          }
        />
      </Screen>
    );
  }

  const documents = toList(exam.required_documents);
  const reminders = Array.isArray(exam.reminders) ? exam.reminders : [];
  const centre = exam.center_name || exam.center || exam.center_address;
  const hasCentreAddress = Boolean(exam.center_address || exam.center);
  const gateClosingTime = getGateClosingTime(exam);
  const travelUnavailableMessage = !exam.reporting_time
    ? "A reporting time is needed before a departure suggestion can be prepared."
    : !exam.exam_date
      ? "An exam date is needed before a departure suggestion can be prepared."
      : !hasCentreAddress
        ? `A centre address is needed to estimate the journey. Reporting is ${exam.reporting_time}${gateClosingTime ? ` and the gate closes at ${gateClosingTime}` : ""}.`
        : "A departure suggestion couldn't be prepared for this plan. Your exam details and checklist are still saved.";
  const travelSourceLabel = exam.traffic_data_source === "live"
    ? "Live route estimate"
    : exam.traffic_data_source === "estimated"
      ? "Estimated travel times"
      : "Time-buffer suggestion";
  const mapsUrl = centre
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(centre)}`
    : null;

  return (
    <Screen className="examora-success-page">
      <section className="examora-success-message">
        <span className="examora-success-check"><Check size={26} strokeWidth={2.5} aria-hidden="true" /></span>
        <p className="examora-eyebrow">PLAN SAVED</p>
        <h1>You’re all set, {firstName}.</h1>
        <p>{exam.exam_title || "Your exam"} is organised — details, documents and reminders are in one place.</p>
      </section>

      <section className="examora-success-summary" aria-label="Saved plan summary">
        <div>
          <strong>{formatExamDate(exam.exam_date, { weekday: "short", day: "numeric", month: "short" })}</strong>
          <span>Exam date</span>
        </div>
        <div>
          <strong>{documents.length}</strong>
          <span>{documents.length === 1 ? "Document listed" : "Documents listed"}</span>
        </div>
        <div>
          <strong>{reminders.length}</strong>
          <span>{reminders.length === 1 ? "Reminder saved" : "Reminders saved"}</span>
        </div>
      </section>

      {exam.safe_departure_time && (
        <section className="examora-success-travel">
          <div className="examora-success-travel__heading">
            <span className="examora-success-travel__icon"><Route size={20} aria-hidden="true" /></span>
            <div>
              <p className="examora-eyebrow">{travelSourceLabel}</p>
              <h2>Suggested departure</h2>
            </div>
          </div>
          <strong className="examora-success-travel__time">{exam.safe_departure_time}</strong>
          {exam.predicted_arrival_time && (
            <p>Expected arrival <strong>{exam.predicted_arrival_time}</strong></p>
          )}
          {!exam.traffic_data_source && (
            <p className="examora-success-travel__note">This is a time-buffer suggestion; journey duration data isn’t available.</p>
          )}
          {countdown !== "--:--:--" && (
            <p className="examora-success-travel__countdown">Departure in {countdown}</p>
          )}
        </section>
      )}

      {exam.safe_departure_time && (
        <section className="examora-success-milestones" aria-label="Exam morning times">
          <h2>Your morning at a glance</h2>
          <div>
            <span><strong>{exam.safe_departure_time}</strong>Leave home</span>
            {exam.predicted_arrival_time && <span><strong>{exam.predicted_arrival_time}</strong>Expected arrival</span>}
            {exam.reporting_time && <span><strong>{exam.reporting_time}</strong>Reporting</span>}
            {gateClosingTime && <span><strong>{gateClosingTime}</strong>Gate closes</span>}
          </div>
          {typeof exam.travel_minutes === "number" && (
            <p>{exam.travel_minutes} min travel time, based on the saved plan.</p>
          )}
        </section>
      )}

      {!exam.safe_departure_time && (
        <section className="examora-success-travel examora-success-travel--unavailable">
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

      <section className="examora-success-details">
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

      <section className="examora-success-traffic" aria-labelledby="traffic-heading">
        <div className="examora-success-traffic__heading">
          <h2 id="traffic-heading">Travel times</h2>
          {exam.traffic_data_source && (
            <span className={`examora-data-source examora-data-source--${exam.traffic_data_source}`}>
              {exam.traffic_data_source === "live" ? "Live" : "Estimated"}
            </span>
          )}
        </div>
        {trafficPoints.length > 0 ? (
          <>
            <p>
              {exam.traffic_data_source === "live"
                ? "Travel times returned for departure times on your exam day."
                : "These are estimated travel times, not live traffic readings."}
            </p>
            <div className="examora-success-traffic__chart" role="img" aria-label="Travel time by departure time">
              <Line data={chartData} options={chartOptions} />
            </div>
          </>
        ) : (
          <p>Traffic-time data isn't available for this plan. The saved departure suggestion is shown above when provided.</p>
        )}
      </section>

      <p className="examora-success-footnote">
        {documents.length
          ? `${documents.length} document ${documents.length === 1 ? "item is" : "items are"} listed in your plan.`
          : "No document checklist was extracted from this admit card."}
        {reminders.length === 0 && " No reminders are set."}
      </p>

      <Button onClick={() => navigate(`/exams/${exam.id}`)}>
        Open full exam plan <ArrowRight size={17} aria-hidden="true" />
      </Button>
    </Screen>
  );
};

export default Success;
