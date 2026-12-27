import { parseTimeToMinutes } from "./examSchedule";

export interface ExamTimingSource {
  exam_date?: string | null;
  reporting_time?: string | null;
  exam_start_time?: string | null;
  gate_closing_time?: string | null;
  completed?: boolean | null;
}

/** Exam date at a given clock time ("14:00" / "2:00 PM"), local time. */
export function getExamDateTime(
  exam: ExamTimingSource,
  time?: string | null
): Date | null {
  const date = parseExamDate(exam.exam_date);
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
  const reporting = getExamDateTime(exam, exam.reporting_time);
  if (reporting) return reporting.getTime();
  const start = getExamDateTime(exam, exam.exam_start_time);
  if (start) return start.getTime();
  const date = parseExamDate(exam.exam_date);
  if (!date) return Infinity;
  date.setHours(23, 59, 59, 999);
  return date.getTime();
}

/**
 * Finished = marked completed, a past date, or today once reporting
 * AND the exam start (or gate closing) have both passed. An exam
 * whose reporting time passed but which has not started yet still
 * counts as upcoming; with only a reporting time known, that time
 * passing finishes it. Date-only exams finish at end of day.
 */
export function isExamFinished(
  exam: ExamTimingSource,
  now: Date = new Date()
): boolean {
  if (exam.completed) return true;
  const date = parseExamDate(exam.exam_date);
  if (!date) return false;

  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const examDay = new Date(date);
  examDay.setHours(0, 0, 0, 0);
  if (examDay < today) return true;
  if (examDay > today) return false;

  const reporting = getExamDateTime(exam, exam.reporting_time);
  const start = getExamDateTime(exam, exam.exam_start_time);
  const gate = getExamDateTime(exam, exam.gate_closing_time);
  const reportingPassed = !reporting || reporting <= now;
  if (start) return reportingPassed && start <= now;
  if (gate) return reportingPassed && gate <= now;
  if (reporting) return reporting <= now;
  return false;
}

export function parseExamDate(value?: string | null): Date | null {
  if (!value) return null;

  const trimmed = value.trim();
  const ymd = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const dmy = trimmed.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  const parsed = ymd
    ? new Date(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]))
    : dmy
      ? new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]))
      : new Date(trimmed);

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
