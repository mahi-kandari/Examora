import { useCallback, useEffect, useState } from "react";
import { listExams } from "../services/exam";

export interface ExamDocument {
  id: string;
  userId?: string;
  status?: string;
  completed?: boolean | null;
  confirmation_status?: boolean;
  exam_title?: string | null;
  exam_date?: string | null;
  exam_start_time?: string | null;
  reporting_time?: string | null;
  gate_closing_time?: string | null;
  gate_details?: string | null;
  center_name?: string | null;
  center_address?: string | null;
  center?: string | null;
  safe_departure_time?: string | null;
  predicted_arrival_time?: string | null;
  travel_minutes?: number | null;
  traffic_data?: Record<string, number> | null;
  traffic_data_source?: "live" | "estimated" | null;
  center_lat?: number | null;
  center_lng?: number | null;
  lat?: number | null;
  lng?: number | null;
  origin?: string | null;
  long_distance?: boolean | null;
  distance_km?: number | null;
  raw_ocr_text?: string | null;
  extracted_instructions?: string | string[] | null;
  required_documents?: string[] | null;
  upload_timestamp?: string | null;
}

// Session cache: switching between Home, Exams and Calendar shows the
// last loaded exams instantly, then refreshes quietly in the background.
const examsCache = new Map<string, ExamDocument[]>();

export function useUserExams(userId?: string | null) {
  const cached = userId ? examsCache.get(userId) : undefined;
  const [exams, setExamsState] = useState<ExamDocument[]>(cached ?? []);
  const [loading, setLoading] = useState(Boolean(userId) && !cached);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;

    if (!userId) {
      setExamsState([]);
      setError(null);
      setLoading(false);
      return () => {
        active = false;
      };
    }

    const hasCache = examsCache.has(userId);
    if (hasCache) {
      setExamsState(examsCache.get(userId) ?? []);
      setLoading(false);
    } else {
      setLoading(true);
    }
    setError(null);

    listExams(userId)
      .then((result: ExamDocument[]) => {
        examsCache.set(userId, result);
        if (active) setExamsState(result);
      })
      .catch((cause: unknown) => {
        console.error("Failed to load the user's exams:", cause);
        if (active && !examsCache.has(userId)) {
          setError(
            cause instanceof Error
              ? cause.message
              : "We couldn't load your exam plans."
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [userId, reloadKey]);

  const setExams = useCallback(
    (next: ExamDocument[] | ((current: ExamDocument[]) => ExamDocument[])) => {
      setExamsState((current) => {
        const value = typeof next === "function"
          ? (next as (c: ExamDocument[]) => ExamDocument[])(current)
          : next;
        if (userId) examsCache.set(userId, value);
        return value;
      });
    },
    [userId]
  );

  const retry = useCallback(() => {
    setReloadKey((key) => key + 1);
  }, []);

  return { exams, setExams, loading, error, retry };
}
