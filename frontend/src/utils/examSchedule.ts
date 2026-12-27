export interface TrafficPoint {
  label: string;
  departureMinutes: number;
  travelMinutes: number;
}

export interface ArrivalAssessment {
  level: "safe" | "tight" | "late" | "unknown";
  label: string;
  bufferMinutes: number | null;
}

export interface ExamScheduleSource {
  safe_departure_time?: string | null;
  predicted_arrival_time?: string | null;
  reporting_time?: string | null;
  gate_closing_time?: string | null;
  gate_details?: string | null;
  extracted_instructions?: string | string[] | null;
  travel_minutes?: number | null;
  traffic_data?: Record<string, number> | null;
}

export function parseTimeToMinutes(value?: string | null): number | null {
  if (!value) return null;
  // Stored times arrive in many shapes: "11:00 AM", "11:00", "11.00 PM",
  // "11 AM", "11:00:00", and ranges like "12:00 PM - 2:00 PM" (first
  // time wins). Extract the first clock time instead of requiring the
  // whole string to be one, but never match a bare number ("2026",
  // "Room 214") — minutes or a meridiem must be present.
  const candidates = value.matchAll(
    /(\d{1,2})(?!\d)(?:[:.](\d{2})(?!\d))?(?::\d{2}(?!\d))?\s*([AP]M)?(?![A-Za-z])/gi
  );
  const match = [...candidates].find((m) => m[2] !== undefined || m[3]);
  if (!match) return null;

  const rawHour = Number(match[1]);
  const minute = match[2] === undefined ? 0 : Number(match[2]);
  const meridiem = match[3]?.toUpperCase();
  if (minute > 59 || rawHour > (meridiem ? 12 : 23)) return null;

  let hour = rawHour;
  if (meridiem) {
    if (hour < 1) return null;
    hour %= 12;
    if (meridiem === "PM") hour += 12;
  }
  return hour * 60 + minute;
}

/** All user-facing minutes are whole numbers: round at the source, never render raw floats. */
export function roundMinutes(value: number): number {
  return Math.round(value);
}

export function formatMinutesToTime(totalMinutes: number): string {
  const rounded = roundMinutes(totalMinutes);
  const normalized = ((rounded % 1440) + 1440) % 1440;
  const hour24 = Math.floor(normalized / 60);
  const minute = normalized % 60;
  const meridiem = hour24 >= 12 ? "PM" : "AM";
  const hour12 = hour24 % 12 || 12;
  return `${String(hour12).padStart(2, "0")}:${String(minute).padStart(2, "0")} ${meridiem}`;
}

/** Stored times are 24-hour ("14:00"); always show AM/PM to the user. */
export function formatTimeDisplay(value?: string | null): string | null {
  const minutes = parseTimeToMinutes(value);
  return minutes === null ? null : formatMinutesToTime(minutes);
}

export function getGateClosingTime(exam: ExamScheduleSource): string | null {
  // Admit-card instruction text wins over the stored field: stored
  // values were sometimes fabricated (reporting + 60) while the card
  // itself says e.g. "Gate closes at 01:30 PM".
  const instructionText = Array.isArray(exam.extracted_instructions)
    ? exam.extracted_instructions.join(" ")
    : exam.extracted_instructions || "";
  const source = `${exam.gate_details || ""} ${instructionText}`;
  const match = source.match(
    /(?:gate\b[^.\n]{0,50}(?:close|closing|closure)|closing\s+time)[^.\n]{0,40}?(\d{1,2}[.:]\d{2}\s*(?:AM|PM)?)/i
  );
  const fromText = formatTimeDisplay(match?.[1]);
  if (fromText) return fromText;
  const stored = formatTimeDisplay(exam.gate_closing_time);
  if (stored) return stored;
  return null;
}

export function getTrafficPoints(
  trafficData?: Record<string, number> | null
): TrafficPoint[] {
  if (!trafficData) return [];
  return Object.entries(trafficData)
    .map(([label, travelMinutes]) => ({
      label,
      departureMinutes: parseTimeToMinutes(label),
      travelMinutes: roundMinutes(travelMinutes),
    }))
    .filter((point): point is TrafficPoint =>
      point.departureMinutes !== null
      && Number.isFinite(point.travelMinutes)
      && point.travelMinutes >= 0
    )
    .sort((a, b) => a.departureMinutes - b.departureMinutes);
}

export function getSavedTravelDuration(exam: ExamScheduleSource): number | null {
  if (
    typeof exam.travel_minutes === "number"
    && Number.isFinite(exam.travel_minutes)
    && exam.travel_minutes >= 0
  ) {
    return roundMinutes(exam.travel_minutes);
  }

  const departure = parseTimeToMinutes(exam.safe_departure_time);
  const arrival = parseTimeToMinutes(exam.predicted_arrival_time);
  if (departure === null || arrival === null) return null;
  return arrival >= departure ? arrival - departure : arrival + 1440 - departure;
}

export function assessArrival(
  arrivalMinutes: number,
  reportingTime?: string | null,
  gateClosingTime?: string | null
): ArrivalAssessment {
  const gateMinutes = parseTimeToMinutes(gateClosingTime);
  if (gateMinutes !== null && arrivalMinutes >= gateMinutes) {
    return { level: "late", label: "After gate closing", bufferMinutes: null };
  }

  const reportingMinutes = parseTimeToMinutes(reportingTime);
  if (reportingMinutes === null) {
    return { level: "unknown", label: "Reporting time unavailable", bufferMinutes: null };
  }

  const bufferMinutes = roundMinutes(reportingMinutes - arrivalMinutes);
  if (bufferMinutes < 0) {
    return { level: "late", label: "After reporting time", bufferMinutes };
  }
  if (bufferMinutes < 15) {
    return { level: "tight", label: "Tight reporting buffer", bufferMinutes };
  }
  return { level: "safe", label: "Time before reporting", bufferMinutes };
}
