import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Bell, Car, FileText, MapPin, Plane, QrCode } from "lucide-react";
import clayBell from "../assets/brand/clay-bell.webp";
import clayCalendar from "../assets/brand/clay-calendar.webp";
import type { User } from "firebase/auth";
import { useAuth } from "../contexts/AuthContext";
import Screen from "../components/Screen";
import UserAvatar from "../components/UserAvatar";
import {
  Button,
  EmptyState,
  ErrorState,
  ExamCard,
  LoadingState,
} from "../components/design/DesignSystem";
import { useCountdown } from "../hooks/useCountdown";
import { useUserExams, type ExamDocument } from "../hooks/useUserExams";
import { useUserNotifications } from "../hooks/useUserNotifications";
import {
  daysUntilExam,
  formatExamDate,
  getExamCentre,
  getExamDateValue,
  getExamSortTime,
  isExamFinished,
  parseExamDate,
  pickHeroExam,
} from "../utils/examPresentation";
import { useTravelAssessment } from "../utils/travelDistance";
import { computeRouteDeparture, useRoutePlan } from "../utils/routePlan";
import { formatMinutesToTime, parseTimeToMinutes } from "../utils/examSchedule";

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
  tone,
  onClick,
  disabled = false,
}: {
  label: string;
  description: string;
  icon: ReactNode;
  tone: "mint" | "peach";
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <Button
      variant="secondary"
      className={`examora-home-action examora-home-action--${tone}`}
      onClick={onClick}
      disabled={disabled}
    >
      <span className="examora-home-action__icon" aria-hidden="true">{icon}</span>
      <span>{label}</span>
      <small>{description}</small>
    </Button>
  );
}

function HomeHeader({
  user,
  firstName,
  initials,
  unreadCount,
}: {
  user: User | null;
  firstName: string;
  initials: string;
  unreadCount: number;
}) {
  const date = new Date().toLocaleDateString("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  return (
    <header className="examora-home-header">
      <div>
        <p className="examora-eyebrow">{date}</p>
        <h1>Hi, <strong>{firstName}</strong></h1>
      </div>
      <div className="examora-home-header__actions">
        <Link
          to="/notifications"
          className="examora-notification-bell"
          aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : "Notifications"}
        >
          <Bell size={20} aria-hidden="true" />
          {unreadCount > 0 && <span className="examora-notification-bell__dot" aria-hidden="true" />}
        </Link>
        <UserAvatar
          user={user}
          initials={initials}
          label={`Profile for ${firstName}`}
        />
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
          tone="mint"
          icon={<QrCode size={22} />}
          onClick={onAdmitCard}
        />
        <QuickAction
          label="Add Date Sheet"
          description={hasUpcoming ? "Import a full schedule" : "Every exam in one go"}
          tone="peach"
          icon={<FileText size={22} />}
          onClick={onDateSheet}
        />
      </div>
    </section>
  );
}

const EXAM_TONES = ["blue", "mint", "peach", "lavender", "pink"] as const;

function ExamListCard({
  exam,
  onOpen,
  completed = false,
  index = 0,
}: {
  exam: ExamDocument;
  onOpen: () => void;
  completed?: boolean;
  index?: number;
}) {
  const date = formatExamDate(getExamDateValue(exam), { day: "numeric", month: "short" });
  const dateParts = date.split(" ");

  return (
    <ExamCard
      title={exam.exam_title || "Exam"}
      dateLabel={formatExamDate(getExamDateValue(exam))}
      dateDay={dateParts[0] === "Date" ? undefined : dateParts[0]}
      dateMonth={dateParts[0] === "Date" ? undefined : dateParts.slice(1).join(" ")}
      centre={getExamCentre(exam)}
      detail={exam.reporting_time ? `Report ${exam.reporting_time}` : undefined}
      status={completed ? "completed" : "upcoming"}
      statusLabel={completed ? "Completed" : "Upcoming"}
      tone={EXAM_TONES[index % EXAM_TONES.length]}
      onOpen={onOpen}
    />
  );
}

const Home: React.FC = () => {
  const auth = useAuth() as { user: User | null };
  const user = auth.user;
  const navigate = useNavigate();
  const { exams, loading, error, retry } = useUserExams(user?.uid);
  const { notifications } = useUserNotifications(user?.uid);
  const unreadNotifications = notifications.filter((item) => !item.read).length;

  const userName = user?.displayName || user?.email || "there";
  const firstName = userName.split(/\s+/)[0];
  const initials = getInitials(user?.displayName || user?.email || "E");

  // Re-evaluate every 30s so an exam that finishes while Home is open
  // hands the hero over to the next upcoming exam by itself.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const upcoming = useMemo(
    () => exams
      .filter((exam) => Boolean(parseExamDate(getExamDateValue(exam))) && !isExamFinished(exam, now))
      .sort((a, b) => getExamSortTime(a) - getExamSortTime(b)),
    [exams, now]
  );
  const completed = useMemo(
    () => exams
      .filter((exam) => getExamDateValue(exam) && isExamFinished(exam, now))
      .sort((a, b) => getExamSortTime(b) - getExamSortTime(a)),
    [exams, now]
  );
  const needsDate = exams.filter((exam) => !parseExamDate(getExamDateValue(exam)));
  // Never let a finished/zero-countdown exam hold the hero while a
  // future exam exists (see pickHeroExam).
  const nextExam = pickHeroExam(upcoming, now);
  const daysToNext = daysUntilExam(getExamDateValue(nextExam)) ?? 0;
  const nextTravel = useTravelAssessment(nextExam);
  const nextIsLongDistance = nextTravel.status === "long-distance";
  const nextIsChecking = nextTravel.status === "checking";
  const reportingTime = nextExam?.reporting_time || null;
  // A same-day leave time is only meaningful once distance is settled
  // and the centre is actually reachable that morning.
  const nextCachedRoute = useRoutePlan(
    nextExam?.id,
    nextTravel.origin,
    nextTravel.destination
  );
  const nextRoutePlan = nextIsLongDistance
    ? null
    : computeRouteDeparture(
        parseTimeToMinutes(reportingTime),
        nextCachedRoute?.minutes
      );
  // Prefer the leaving time derived from the real route (cached by
  // the route map) over the saved estimate.
  const leaveTime = nextRoutePlan
    ? formatMinutesToTime(nextRoutePlan.departureMinutes)
    : !nextIsLongDistance && !nextIsChecking
      ? nextExam?.safe_departure_time || null
      : null;
  const countdownTargetTime = reportingTime || leaveTime || undefined;
  const countdownLabel = reportingTime
    ? `Time until reporting · ${reportingTime}`
    : leaveTime
      ? `Time until you leave · ${leaveTime}`
      : "Time until reporting";
  const countdown = useCountdown(
    getExamDateValue(nextExam) || undefined,
    countdownTargetTime
  );
  // useCountdown renders "8d 21:00:28" beyond a day, "21:00:28" within.
  const countdownParts = countdown.match(/^(?:(\d+)d )?(\d{2}):(\d{2}):(\d{2})$/);
  const countdownUnits = countdownParts
    ? [
      String(Number(countdownParts[1] || 0)).padStart(2, "0"),
      countdownParts[2],
      countdownParts[3],
      countdownParts[4],
    ]
    : countdown === "Time to leave!" ? ["00", "00", "00", "00"] : ["—", "—", "—", "—"];
  const otherUpcoming = upcoming.filter((exam) => exam.id !== nextExam?.id);
  const groupedUpcoming = useMemo(() => {
    const groups = new Map<string, ExamDocument[]>();
    for (const exam of otherUpcoming) {
      const label = getDateGroup(getExamDateValue(exam));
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
          illustration={<img className="examora-clay examora-clay--empty" src={clayBell} alt="" aria-hidden="true" />}
        />
      </Screen>
    );
  }

  return (
    <Screen withNav>
      <HomeHeader user={user} firstName={firstName} initials={initials} unreadCount={unreadNotifications} />

      {exams.length === 0 ? (
        <div className="examora-home-layout">
          <EmptyState
            className="examora-home-empty examora-home-empty--first"
            title="Let's plan your first exam day."
            message="Add an admit card and Examora pulls out the reporting time, centre and documents — then builds your leaving-time plan."
            illustration={<img className="examora-clay examora-clay--empty" src={clayCalendar} alt="" aria-hidden="true" />}
          />
          <UploadActions
            onAdmitCard={() => navigate("/upload")}
            onDateSheet={() => navigate("/date-sheet")}
          />
          <p className="examora-home-note">Takes about a minute. You review everything before a plan is made.</p>
        </div>
      ) : nextExam ? (
        <div className="examora-home-layout">
          <div className="examora-home-primary">
            <section
              className="examora-countdown-panel examora-home-hero"
              aria-labelledby="next-exam-heading"
              aria-label={daysToNext === 0 ? "Your next exam is today" : `${daysToNext} days until your next exam`}
            >
              <div className="examora-home-hero__top">
                <p className="examora-eyebrow examora-countdown-copy__eyebrow">Next exam</p>
                <span className="examora-date-tag">
                  {formatExamDate(getExamDateValue(nextExam), { weekday: "short", day: "numeric", month: "short" })}
                </span>
              </div>
              <div className="examora-countdown-copy examora-home-hero__copy">
                <h2 id="next-exam-heading">{nextExam.exam_title || "Your upcoming exam"}</h2>
                <p className="examora-home-hero__detail">
                  <MapPin size={16} aria-hidden="true" />
                  <span>{getExamCentre(nextExam)}</span>
                </p>
                {nextIsLongDistance ? (
                  <p className="examora-home-hero__leave">
                    <Plane size={17} aria-hidden="true" />
                    <span>
                      Travel the day before
                      {nextTravel.city ? ` · Centre in ${nextTravel.city}` : ""}
                    </span>
                  </p>
                ) : nextIsChecking ? (
                  <p className="examora-home-hero__leave">
                    <Car size={17} aria-hidden="true" />
                    <span>Checking the distance to your centre…</span>
                  </p>
                ) : reportingTime && leaveTime ? (
                  <p className="examora-home-hero__leave">
                    <Car size={17} aria-hidden="true" />
                    <span>Leave by <strong>{leaveTime}</strong></span>
                  </p>
                ) : null}
              </div>
              <div className="examora-home-hero__countdown">
                <p className="examora-home-hero__countdown-label">{countdownLabel}</p>
                <div
                  className="examora-countdown-units"
                  aria-label={countdownParts
                    ? `${countdownLabel}: ${countdownUnits[0]} days, ${countdownUnits[1]} hours, ${countdownUnits[2]} minutes`
                    : "Countdown unavailable"}
                >
                  {countdownUnits.map((value, index) => (
                    <div key={index}>
                      <b>{value}</b>
                      <span>{["Days", "Hours", "Mins", "Secs"][index]}</span>
                    </div>
                  ))}
                </div>
              </div>
              <Button onClick={() => navigate(`/exams/${nextExam.id}`)}>
                View exam plan
              </Button>
            </section>
          </div>

          <div className="examora-home-secondary">
            <UploadActions
              onAdmitCard={() => navigate("/upload")}
              onDateSheet={() => navigate("/date-sheet")}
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
                      {groupExams.map((exam, index) => (
                        <ExamListCard
                          key={exam.id}
                          index={index}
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
                  {completed.slice(0, 3).map((exam, index) => (
                    <ExamListCard
                      key={exam.id}
                      exam={exam}
                      index={index + 2}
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
            illustration={<img className="examora-clay examora-clay--empty" src={clayCalendar} alt="" aria-hidden="true" />}
          />
          {needsDate.length > 0 && (
            <section className="examora-home-section">
              <h2 className="examora-section-heading">Dates to review</h2>
              <div className="examora-exam-list">
                {needsDate.map((exam, index) => (
                  <ExamCard
                    key={exam.id}
                    title={exam.exam_title || "Exam"}
                    dateLabel="Date not set"
                    centre={getExamCentre(exam)}
                    status="upcoming"
                    statusLabel="Needs date"
                    tone={EXAM_TONES[index % EXAM_TONES.length]}
                    onOpen={() => navigate(`/exams/${exam.id}`)}
                  />
                ))}
              </div>
            </section>
          )}
          <UploadActions
            onAdmitCard={() => navigate("/upload")}
            onDateSheet={() => navigate("/date-sheet")}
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

    </Screen>
  );
};

export default Home;
