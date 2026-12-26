import { useEffect, useState } from "react";
import { parseTimeToMinutes } from "../utils/examSchedule";

/**
 * Live countdown to a given time on the exam day.
 *
 * `examDate` is an ISO date ("YYYY-MM-DD") and `timeStr` is a clock time,
 * stored 24-hour ("13:00") or display form ("01:00 PM") — both parse.
 * Remaining time renders as "8d 21:00:28" beyond a day, never "213:00:28".
 */
export function useCountdown(
  examDate: string | undefined,
  timeStr: string | undefined
) {
  const [remaining, setRemaining] = useState("--:--:--");

  useEffect(() => {
    const minutes = parseTimeToMinutes(timeStr);
    if (!examDate || minutes === null) return;
    const deadline = new Date(
      `${examDate}T${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}:00`
    );
    if (Number.isNaN(deadline.getTime())) return;

    const tick = () => {
      const diff = deadline.getTime() - Date.now();
      if (diff <= 0) {
        setRemaining("Time to leave!");
        return;
      }
      const days = Math.floor(diff / 86400000);
      const hrs = Math.floor((diff % 86400000) / 3600000);
      const mins = Math.floor((diff % 3600000) / 60000);
      const secs = Math.floor((diff % 60000) / 1000);
      const clock = `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
      setRemaining(days > 0 ? `${days}d ${clock}` : clock);
    };

    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [examDate, timeStr]);

  return remaining;
}
