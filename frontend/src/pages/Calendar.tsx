import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { User } from "firebase/auth";
import Screen from "../components/Screen";
import { QuoteLoader } from "../components/QuoteLoader";
import { ErrorState, StatusLabel } from "../components/design/DesignSystem";
import clayCalendar from "../assets/brand/clay-calendar.webp";
import { useAuth } from "../contexts/AuthContext";
import { useUserExams, type ExamDocument } from "../hooks/useUserExams";
import {
  getExamCentre,
  isExamCompleted,
  parseExamDate,
} from "../utils/examPresentation";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function startOfDay(date: Date): Date {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

function dayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function sameDay(a: Date, b: Date): boolean {
  return dayKey(a) === dayKey(b);
}

interface CalendarCell {
  date: Date;
  inMonth: boolean;
}

function buildMonthCells(monthStart: Date): CalendarCell[] {
  const year = monthStart.getFullYear();
  const month = monthStart.getMonth();
  // Monday-first: JS getDay() is Sunday-first, so shift by one.
  const leadingDays = (new Date(year, month, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cellCount = Math.ceil((leadingDays + daysInMonth) / 7) * 7;

  return Array.from({ length: cellCount }, (_, index) => {
    const date = new Date(year, month, 1 - leadingDays + index);
    return { date, inMonth: date.getMonth() === month };
  });
}

const CalendarPage: React.FC = () => {
  const { user } = useAuth() as { user: User | null };
  const navigate = useNavigate();
  const { exams, loading, error, retry } = useUserExams(user?.uid);

  const today = useMemo(() => startOfDay(new Date()), []);
  const [visibleMonth, setVisibleMonth] = useState(
    () => new Date(today.getFullYear(), today.getMonth(), 1),
  );
  const [selectedDay, setSelectedDay] = useState<Date>(today);

  const examsByDay = useMemo(() => {
    const map = new Map<string, ExamDocument[]>();
    for (const exam of exams) {
      const date = parseExamDate(exam.exam_date);
      if (!date) continue;
      const key = dayKey(startOfDay(date));
      const bucket = map.get(key);
      if (bucket) bucket.push(exam);
      else map.set(key, [exam]);
    }
    return map;
  }, [exams]);

  const cells = useMemo(() => buildMonthCells(visibleMonth), [visibleMonth]);
  const selectedExams = examsByDay.get(dayKey(selectedDay)) ?? [];

  const moveMonth = (delta: number) => {
    setVisibleMonth(
      (current) =>
        new Date(current.getFullYear(), current.getMonth() + delta, 1),
    );
  };

  const jumpToToday = () => {
    setVisibleMonth(new Date(today.getFullYear(), today.getMonth(), 1));
    setSelectedDay(today);
  };

  const selectDay = (date: Date) => {
    setSelectedDay(startOfDay(date));
    if (
      date.getMonth() !== visibleMonth.getMonth() ||
      date.getFullYear() !== visibleMonth.getFullYear()
    ) {
      setVisibleMonth(new Date(date.getFullYear(), date.getMonth(), 1));
    }
  };

  if (loading) {
    return (
      <Screen withNav>
        <QuoteLoader message="Loading your calendar…" />
      </Screen>
    );
  }

  if (error) {
    return (
      <Screen withNav>
        <ErrorState
          title="Your calendar hasn't loaded"
          message="Check your connection, then try again. Your saved plans haven't been changed."
          onRetry={retry}
          retryLabel="Try again"
          illustration={<img className="examora-clay examora-clay--empty" src={clayCalendar} alt="" aria-hidden="true" />}
        />
      </Screen>
    );
  }

  const monthLabel = visibleMonth.toLocaleDateString("en-IN", {
    month: "long",
    year: "numeric",
  });
  const selectedLabel = selectedDay.toLocaleDateString("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  return (
    <Screen withNav className="examora-calendar-page">
      <header className="examora-page-header">
        <div>
          <p className="examora-eyebrow">YOUR SCHEDULE</p>
          <h1>
            Your <strong>calendar</strong>
          </h1>
        </div>
      </header>

      <section className="examora-calendar" aria-label="Exam calendar">
        <div className="examora-calendar__toolbar">
          <h2 className="examora-calendar__month">{monthLabel}</h2>
          <div className="examora-calendar__controls">
            <button
              type="button"
              className="examora-calendar__today"
              onClick={jumpToToday}
            >
              Today
            </button>
            <button
              type="button"
              className="examora-calendar__nav-btn"
              onClick={() => moveMonth(-1)}
              aria-label="Previous month"
            >
              <ChevronLeft size={19} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="examora-calendar__nav-btn"
              onClick={() => moveMonth(1)}
              aria-label="Next month"
            >
              <ChevronRight size={19} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="examora-calendar__weekdays" aria-hidden="true">
          {WEEKDAYS.map((day) => (
            <span key={day}>{day}</span>
          ))}
        </div>

        <div className="examora-calendar__grid" role="grid" aria-label={monthLabel}>
          {cells.map(({ date, inMonth }) => {
            const dayExams = examsByDay.get(dayKey(date)) ?? [];
            const isToday = sameDay(date, today);
            const isSelected = sameDay(date, selectedDay);
            const label = date.toLocaleDateString("en-IN", {
              weekday: "long",
              day: "numeric",
              month: "long",
              year: "numeric",
            });
            return (
              <button
                key={dayKey(date)}
                type="button"
                role="gridcell"
                aria-selected={isSelected}
                aria-label={
                  dayExams.length
                    ? `${label}, ${dayExams.length} exam${dayExams.length === 1 ? "" : "s"}`
                    : label
                }
                className={[
                  "examora-calendar__day",
                  inMonth ? "" : "is-outside",
                  isToday ? "is-today" : "",
                  isSelected ? "is-selected" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                onClick={() => selectDay(date)}
              >
                <span className="examora-calendar__day-number">
                  {date.getDate()}
                </span>
                <span className="examora-calendar__dots" aria-hidden="true">
                  {dayExams.slice(0, 3).map((exam) => (
                    <i
                      key={exam.id}
                      className={
                        isExamCompleted(exam.exam_date)
                          ? "is-completed"
                          : "is-upcoming"
                      }
                    />
                  ))}
                </span>
              </button>
            );
          })}
        </div>

        <p className="examora-calendar__legend" aria-hidden="true">
          <span>
            <i className="is-upcoming" /> Upcoming
          </span>
          <span>
            <i className="is-completed" /> Completed
          </span>
        </p>
      </section>

      <section
        className="examora-calendar__selected"
        aria-label={`Exams on ${selectedLabel}`}
      >
        <h2 className="examora-section-heading">{selectedLabel}</h2>
        {selectedExams.length === 0 ? (
          <p className="examora-calendar__empty">No exams on this day.</p>
        ) : (
          <div className="examora-calendar__exam-list">
            {selectedExams.map((exam) => {
              const completed = isExamCompleted(exam.exam_date);
              return (
                <button
                  key={exam.id}
                  type="button"
                  className="examora-calendar__exam-row"
                  onClick={() => navigate(`/exams/${exam.id}`)}
                >
                  <span className="examora-calendar__exam-main">
                    <span className="examora-calendar__exam-title">
                      {exam.exam_title || "Exam"}
                    </span>
                    <span className="examora-calendar__exam-meta">
                      {getExamCentre(exam)}
                      {exam.reporting_time
                        ? ` · Report ${exam.reporting_time}`
                        : ""}
                    </span>
                  </span>
                  <StatusLabel status={completed ? "completed" : "upcoming"}>
                    {completed ? "Completed" : "Upcoming"}
                  </StatusLabel>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </Screen>
  );
};

export default CalendarPage;
