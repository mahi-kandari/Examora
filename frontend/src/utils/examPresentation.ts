import { getGateClosingTime, parseTimeToMinutes } from "./examSchedule";

export interface ExamTimingSource {
  exam_date?: string | null;
  /** Older/alternate stored field names, read when the primary is absent. */
  date?: string | null;
  reporting_time?: string | null;
  reporting?: string | null;
  exam_start_time?: string | null;
  start_time?: string | null;
  exam_time?: string | null;
  gate_closing_time?: string | null;
  gate_details?: string | null;
  extracted_instructions?: string | string[] | null;
  completed?: boolean | null;
}

export function getExamDateValue(
  exam?: ExamTimingSource | null
): string | null {
  return exam?.exam_date || exam?.date || null;
}

function getReportingTime(exam: ExamTimingSource): string | null {
  return exam.reporting_time || exam.reporting || null;
}

function getStartTime(exam: ExamTimingSource): string | null {
  return exam.exam_start_time || exam.start_time || exam.exam_time || null;
}

/** Exam date at a given clock time ("14:00" / "2:00 PM"), local time. */
export function getExamDateTime(
  exam: ExamTimingSource,
  time?: string | null
): Date | null {
  const date = parseExamDate(getExamDateValue(exam));
  const minutes = parseTimeToMinutes(time);
  if (!date || minutes === null) return null;
  date.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
  return date;
}

/**
 * Sort key for upcoming exams: earliest reporting moment first
 * (exam start when reporting is unknown, end of day when neither is).
 */
export function getExamSortTime(exam: ExamTimingSource): number {
  const reporting = getExamDateTime(exam, getReportingTime(exam));
  if (reporting) return reporting.getTime();
  const start = getExamDateTime(exam, getStartTime(exam));
  if (start) return start.getTime();
  const date = parseExamDate(getExamDateValue(exam));
  if (!date) return Infinity;
  date.setHours(23, 59, 59, 999);
  return date.getTime();
}

const TWO_HOURS_MS = 2 * 60 * 60 * 1000;

/**
 * Finished = marked completed, a past date, or today once the exam
 * is clearly over. Stored times are imperfect — a meridiem can be
 * flipped ("11:00 PM" for a morning exam), the start can be a range,
 * gate closing may live only in the instruction text — so no single
 * future-looking field may keep a finished exam "upcoming":
 *
 * - reporting passed by 2+ hours finishes it, whatever start/gate say;
 * - start or gate passed by 2+ hours finishes it, even if reporting
 *   looks future (reporting after the start is bad data);
 * - otherwise reporting AND start/gate both passed finishes it,
 *   while reporting passed but start still ahead stays upcoming
 *   (the student is at the centre, exam not begun);
 * - reporting-only exams finish at reporting; date-only exams
 *   finish at end of day.
 */
export function isExamFinished(
  exam: ExamTimingSource,
  now: Date = new Date()
): boolean {
  if (exam.completed) return true;
  const date = parseExamDate(getExamDateValue(exam));
  if (!date) return false;

  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const examDay = new Date(date);
  examDay.setHours(0, 0, 0, 0);
  if (examDay < today) return true;
  if (examDay > today) return false;

  const reporting = getExamDateTime(exam, getReportingTime(exam));
  const start = getExamDateTime(exam, getStartTime(exam));
  const gate =
    getExamDateTime(exam, exam.gate_closing_time) ||
    getExamDateTime(exam, getGateClosingTime(exam));

  if (reporting && now.getTime() >= reporting.getTime() + TWO_HOURS_MS) {
    return true;
  }
  if (start && now.getTime() >= start.getTime() + TWO_HOURS_MS) return true;
  if (gate && now.getTime() >= gate.getTime() + TWO_HOURS_MS) return true;

  const reportingPassed = !reporting || reporting <= now;
  if (start) return reportingPassed && start <= now;
  if (gate) return reportingPassed && gate <= now;
  if (reporting) return reporting <= now;
  return false;
}

/**
 * The Home hero: earliest upcoming exam whose countdown target is
 * still in the future. An exam today with no usable future target
 * (times missing/unparseable, reporting just passed) must not hold
 * the hero at 00:00 while a real future exam exists. Future-dated
 * exams stay eligible even without times. Falls back to the first
 * upcoming exam when none qualify.
 */
export function pickHeroExam<T extends ExamTimingSource>(
  upcoming: T[],
  now: Date = new Date()
): T | undefined {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const eligible = upcoming.find((exam) => {
    const target =
      getExamDateTime(exam, getReportingTime(exam)) ||
      getExamDateTime(exam, getStartTime(exam));
    if (target) return target > now;
    const date = parseExamDate(getExamDateValue(exam));
    return Boolean(date && date > today);
  });
  return eligible || upcoming[0];
}

const MONTHS: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

function validDate(year: number, month: number, day: number): Date | null {
  const date = new Date(year, month, day);
  const ok =
    date.getFullYear() === year &&
    date.getMonth() === month &&
    date.getDate() === day;
  return ok ? date : null;
}

export function parseExamDate(value?: string | null): Date | null {
  if (!value) return null;

  const trimmed = value.trim();

  // ISO date, optionally with a time part ("2026-12-27T00:00:00.000Z"):
  // the calendar date as written is the exam day, in every timezone.
  const ymd = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/);
  if (ymd) return validDate(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]));

  // "27-12-2026" (DMY, as Confirm writes) — but a second part above
  // 12 means the stored value was MDY ("12-27-2026"); swap rather
  // than rolling into a future year.
  const dmy = trimmed.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (dmy) {
    const first = Number(dmy[1]);
    const second = Number(dmy[2]);
    const year = Number(dmy[3]);
    if (second > 12 && first <= 12) return validDate(year, first - 1, second);
    return validDate(year, second - 1, first);
  }

  // "27 December 2026" / "Sunday, 27 Dec 2026" / "December 27, 2026"
  const dayFirst = trimmed.match(
    /(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?\s+(\d{4})/
  );
  if (dayFirst) {
    const month = MONTHS[dayFirst[2].slice(0, 3).toLowerCase()];
    if (month !== undefined) {
      return validDate(Number(dayFirst[3]), month, Number(dayFirst[1]));
    }
  }
  const monthFirst = trimmed.match(
    /([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/
  );
  if (monthFirst) {
    const month = MONTHS[monthFirst[1].slice(0, 3).toLowerCase()];
    if (month !== undefined) {
      return validDate(Number(monthFirst[3]), month, Number(monthFirst[2]));
    }
  }

  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function isExamCompleted(value?: string | null): boolean {
  const examDate = parseExamDate(value);
  if (!examDate) return false;

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  examDate.setHours(0, 0, 0, 0);
  return examDate < today;
}

export function daysUntilExam(value?: string | null): number | null {
  const examDate = parseExamDate(value);
  if (!examDate) return null;

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  examDate.setHours(0, 0, 0, 0);
  return Math.round((examDate.getTime() - today.getTime()) / 86_400_000);
}

export function formatExamDate(
  value?: string | null,
  options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" }
): string {
  const date = parseExamDate(value);
  return date ? date.toLocaleDateString("en-IN", options) : "Date not set";
}

export function getExamCentre(exam: {
  center_name?: string | null;
  center_address?: string | null;
  center?: string | null;
}): string {
  const centre = exam.center_name?.trim() || exam.center?.trim() || exam.center_address?.trim();
  return centre || "Centre not provided";
}
