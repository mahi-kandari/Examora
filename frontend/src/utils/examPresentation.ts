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
