import { useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { Clock3, FileText, MapPin, QrCode } from "lucide-react";
import type { User } from "firebase/auth";
import { useAuth } from "../contexts/AuthContext";
import Screen from "../components/Screen";
import {
  Button,
  ConfirmationDialog,
  EmptyState,
  ErrorState,
  ExamCard,
  LoadingState,
} from "../components/design/DesignSystem";
import { useCountdown } from "../hooks/useCountdown";
import { useUserExams, type ExamDocument } from "../hooks/useUserExams";
import {
  daysUntilExam,
  formatExamDate,
  getExamCentre,
  isExamCompleted,
  parseExamDate,
} from "../utils/examPresentation";

function getDateGroup(value?: string | null): string {
  const days = daysUntilExam(value);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days !== null && days <= 7) return "This week";
  if (days !== null && days <= 14) return "Next week";
  const date = parseExamDate(value);
  return date
    ? date.toLocaleDateString("en-IN", { month: "long", year: "numeric" })
    : "Date needed";
}

function getInitials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] || "")
    .join("")
    .toUpperCase();
}

function QuickAction({
  label,
  description,
  icon,
  onClick,
  disabled = false,
}: {
  label: string;
  description: string;
  icon: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <Button
      variant="secondary"
      className="examora-home-action"
      onClick={onClick}
      disabled={disabled}
    >
      <span className="examora-home-action__icon" aria-hidden="true">{icon}</span>
      <span>{label}</span>
      <small>{description}</small>
    </Button>
  );
}

function HomeHeader({ firstName, initials }: { firstName: string; initials: string }) {
  const date = new Date().toLocaleDateString("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  return (
    <header className="examora-home-header">
      <div>
        <p className="examora-eyebrow">{date}</p>
        <h1>Hi, {firstName}</h1>
      </div>
      <div className="examora-avatar" aria-label={`Profile for ${firstName}`}>
        {initials}
      </div>
    </header>
  );
}

function UploadActions({
  onAdmitCard,
  onDateSheet,
  hasUpcoming = false,
}: {
  onAdmitCard: () => void;
  onDateSheet: () => void;
  hasUpcoming?: boolean;
}) {
  return (
    <section className="examora-home-section" aria-labelledby="home-actions-heading">
      <h2 className="examora-section-heading" id="home-actions-heading">Quick actions</h2>
      <div className="examora-home-actions">
        <QuickAction
          label="Scan Admit Card"
          description={hasUpcoming ? "Add another exam" : "Photo or PDF of one exam"}
          icon={<QrCode size={22} />}
          onClick={onAdmitCard}
        />
        <QuickAction
          label="Upload Date Sheet"
          description={hasUpcoming ? "Import a full schedule" : "Every exam in one go"}
          icon={<FileText size={22} />}
          onClick={onDateSheet}
        />
      </div>
    </section>
  );
}

function ExamListCard({
  exam,
  onOpen,
  completed = false,
}: {
  exam: ExamDocument;
  onOpen: () => void;
  completed?: boolean;
}) {
  const date = formatExamDate(exam.exam_date, { day: "numeric", month: "short" });
  const dateParts = date.split(" ");

  return (
    <ExamCard
      title={exam.exam_title || "Exam"}
      dateLabel={formatExamDate(exam.exam_date)}
      dateDay={dateParts[0] === "Date" ? undefined : dateParts[0]}
      dateMonth={dateParts[0] === "Date" ? undefined : dateParts.slice(1).join(" ")}
      centre={getExamCentre(exam)}
      detail={exam.reporting_time ? `Report ${exam.reporting_time}` : undefined}
      status={completed ? "completed" : "upcoming"}
      statusLabel={completed ? "Completed" : "Upcoming"}
      onOpen={onOpen}
    />
  );
}

const Home: React.FC = () => {
  const auth = useAuth() as { user: User | null };
  const user = auth.user;
  const navigate = useNavigate();
  const { exams, loading, error, retry } = useUserExams(user?.uid);
  const [dateSheetInfoOpen, setDateSheetInfoOpen] = useState(false);

  const userName = user?.displayName || user?.email || "there";
  const firstName = userName.split(/\s+/)[0];
  const initials = getInitials(user?.displayName || user?.email || "E");

  const upcoming = useMemo(
    () => exams
      .filter((exam) => Boolean(parseExamDate(exam.exam_date)) && !isExamCompleted(exam.exam_date))
      .sort((a, b) => {
        const firstDate = parseExamDate(a.exam_date)?.getTime() ?? Infinity;
        const secondDate = parseExamDate(b.exam_date)?.getTime() ?? Infinity;
        return firstDate - secondDate;
      }),
    [exams]
  );
  const completed = useMemo(
    () => exams
      .filter((exam) => exam.exam_date && isExamCompleted(exam.exam_date))
      .sort((a, b) => {
        const firstDate = parseExamDate(a.exam_date)?.getTime() ?? 0;
        const secondDate = parseExamDate(b.exam_date)?.getTime() ?? 0;
        return secondDate - firstDate;
      }),
    [exams]
  );
  const needsDate = exams.filter((exam) => !parseExamDate(exam.exam_date));
  const nextExam = upcoming[0];
  const daysToNext = daysUntilExam(nextExam?.exam_date) ?? 0;
  const countdown = useCountdown(
    nextExam?.exam_date || undefined,
    nextExam?.safe_departure_time || nextExam?.reporting_time || undefined
  );
  const countdownParts = countdown.match(/^(\d+):(\d{2}):(\d{2})$/);
  const countdownHours = countdownParts ? Number(countdownParts[1]) : null;
  const countdownUnits = countdownParts
    ? [
      String(Math.floor(countdownHours! / 24)).padStart(2, "0"),
      String(countdownHours! % 24).padStart(2, "0"),
      countdownParts[2],
      countdownParts[3],
    ]
    : countdown === "Time to leave!" ? ["00", "00", "00", "00"] : ["—", "—", "—", "—"];
  const otherUpcoming = upcoming.slice(1);
  const groupedUpcoming = useMemo(() => {
    const groups = new Map<string, ExamDocument[]>();
    for (const exam of otherUpcoming) {
      const label = getDateGroup(exam.exam_date);
      groups.set(label, [...(groups.get(label) || []), exam]);
    }
    return groups;
  }, [otherUpcoming]);

  if (loading) {
    return <Screen withNav><LoadingState message="Loading your exam plans…" /></Screen>;
  }

  if (error) {
    return (
      <Screen withNav>
        <ErrorState
          title="Your plans haven't loaded"
          message="Check your connection, then try again. Your saved exam details haven't been changed."
          onRetry={retry}
          retryLabel="Try again"
          illustration={<img src="/design-assets/illustrations/cloud.svg" alt="" />}
        />
      </Screen>
    );
  }

  return (
    <Screen withNav>
      <HomeHeader firstName={firstName} initials={initials} />

      {exams.length === 0 ? (
        <div className="examora-home-layout">
          <EmptyState
            className="examora-home-empty examora-home-empty--first"
            title="Let's plan your first exam day."
            message="Add an admit card and Examora pulls out the reporting time, centre and documents — then builds your leaving-time plan."
            illustration={<img src="/design-assets/illustrations/folder.svg" alt="" />}
          />
          <UploadActions
            onAdmitCard={() => navigate("/upload")}
            onDateSheet={() => setDateSheetInfoOpen(true)}
          />
          <p className="examora-home-note">Takes about a minute. You review everything before a plan is made.</p>
        </div>
      ) : nextExam ? (
        <div className="examora-home-layout">
          <div className="examora-home-primary">
            <section
              className="examora-countdown-panel"
              aria-label={daysToNext === 0 ? "Your next exam is today" : `${daysToNext} days until your next exam`}
            >
              <div className="examora-countdown-card__top">
                <div className="examora-countdown-ring" aria-hidden="true">
                <svg viewBox="0 0 92 92">
                  <circle className="examora-countdown-ring__track" cx="46" cy="46" r="40" />
                  <circle
                    className="examora-countdown-ring__value"
                    cx="46"
                    cy="46"
                    r="40"
                    strokeDasharray="251"
                    strokeDashoffset={251 * (1 - Math.max(.08, Math.min(1, daysToNext / 30)))}
                  />
                </svg>
                  <span><strong>{daysToNext}</strong><small>days</small></span>
                </div>
                <div className="examora-countdown-copy">
                  <h2>{nextExam.exam_title || "Your upcoming exam"}</h2>
                  <p>
                    {nextExam.safe_departure_time
                      ? <>Leave by <strong>{nextExam.safe_departure_time}</strong> · {formatExamDate(nextExam.exam_date, { weekday: "short", day: "numeric", month: "short" })}</>
                      : <>Report by <strong>{nextExam.reporting_time || "time not set"}</strong> · {formatExamDate(nextExam.exam_date, { weekday: "short", day: "numeric", month: "short" })}</>}
                  </p>
                </div>
              </div>
              <div
                className="examora-countdown-units"
                aria-label={countdownParts
                  ? `Time until departure: ${countdownUnits[0]} days, ${countdownUnits[1]} hours, ${countdownUnits[2]} minutes`
                  : "Departure countdown unavailable"}
              >
                {countdownUnits.map((value, index) => (
                  <div key={index}>
                    <b>{value}</b>
                    <span>{["Days", "Hours", "Mins", "Secs"][index]}</span>
                  </div>
                ))}
              </div>
            </section>

            <section className="examora-featured-exam" aria-labelledby="next-exam-heading">
              <div className="examora-featured-exam__top">
                <p className="examora-eyebrow">UP NEXT</p>
                <span className="examora-date-tag">{formatExamDate(nextExam.exam_date, { weekday: "short", day: "numeric", month: "short" })}</span>
              </div>
              <h2 id="next-exam-heading">{nextExam.exam_title || "Upcoming exam"}</h2>
              <p className="examora-featured-exam__detail">
                <MapPin size={16} aria-hidden="true" />
                <span>{getExamCentre(nextExam)}</span>
              </p>
              {nextExam.reporting_time && (
                <p className="examora-featured-exam__detail">
                  <Clock3 size={16} aria-hidden="true" />
                  <span>Reporting at {nextExam.reporting_time}</span>
                </p>
              )}
              <Button onClick={() => navigate(`/exams/${nextExam.id}`)}>
                View exam plan
              </Button>
            </section>
          </div>

          <div className="examora-home-secondary">
            <UploadActions
              onAdmitCard={() => navigate("/upload")}
              onDateSheet={() => setDateSheetInfoOpen(true)}
              hasUpcoming
            />
            {otherUpcoming.length > 0 && (
              <section className="examora-home-section" aria-labelledby="more-exams-heading">
                <div className="examora-section-title-row">
                  <h2 className="examora-section-heading" id="more-exams-heading">Coming up after that</h2>
                  <span className="examora-count-pill">{otherUpcoming.length}</span>
                </div>
                {[...groupedUpcoming.entries()].map(([group, groupExams]) => (
                  <div className="examora-exam-group" key={group}>
                    <h3>{group}</h3>
                    <div className="examora-exam-list">
                      {groupExams.map((exam) => (
                        <ExamListCard
                          key={exam.id}
                          exam={exam}
                          onOpen={() => navigate(`/exams/${exam.id}`)}
                        />
                      ))}
                    </div>
                  </div>
                ))}
              </section>
            )}
            {completed.length > 0 && (
              <section className="examora-home-section" aria-labelledby="completed-exams-heading">
                <div className="examora-section-title-row">
                  <h2 className="examora-section-heading" id="completed-exams-heading">Recently completed</h2>
                  <span className="examora-count-pill">{completed.length}</span>
                </div>
                <div className="examora-exam-list">
                  {completed.slice(0, 3).map((exam) => (
                    <ExamListCard
                      key={exam.id}
                      exam={exam}
                      completed
                      onOpen={() => navigate(`/exams/${exam.id}`)}
                    />
                  ))}
                </div>
              </section>
            )}
          </div>
        </div>
      ) : (
        <div className="examora-home-layout">
          <EmptyState
            className="examora-home-empty"
            title={needsDate.length ? "Your exam dates need a check" : "All caught up"}
            message={needsDate.length
              ? "Some saved exams don't have a confirmed date yet. Open a plan to review its details."
              : "No exams on the horizon. When the next date sheet lands, add it here and we'll take it from there."}
            illustration={<img src="/design-assets/illustrations/calendar.svg" alt="" />}
          />
          {needsDate.length > 0 && (
            <section className="examora-home-section">
              <h2 className="examora-section-heading">Dates to review</h2>
              <div className="examora-exam-list">
                {needsDate.map((exam) => (
                  <ExamCard
                    key={exam.id}
                    title={exam.exam_title || "Exam"}
                    dateLabel="Date not set"
                    centre={getExamCentre(exam)}
                    status="upcoming"
                    statusLabel="Needs date"
                    onOpen={() => navigate(`/exams/${exam.id}`)}
                  />
                ))}
              </div>
            </section>
          )}
          <UploadActions
            onAdmitCard={() => navigate("/upload")}
            onDateSheet={() => setDateSheetInfoOpen(true)}
          />
          {completed.length > 0 && (
            <section className="examora-home-section">
              <h2 className="examora-section-heading">Recently completed</h2>
              <div className="examora-exam-list">
                {completed.slice(0, 3).map((exam) => (
                  <ExamListCard
                    key={exam.id}
                    exam={exam}
                    completed
                    onOpen={() => navigate(`/exams/${exam.id}`)}
                  />
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      <ConfirmationDialog
        open={dateSheetInfoOpen}
        title="Date-sheet import isn't available yet"
        description="The current upload service can read one admit card at a time. You can add exams by scanning their individual admit cards."
        confirmLabel="Got it"
        cancelLabel="Close"
        onCancel={() => setDateSheetInfoOpen(false)}
        onConfirm={() => setDateSheetInfoOpen(false)}
      />
    </Screen>
  );
};

export default Home;
