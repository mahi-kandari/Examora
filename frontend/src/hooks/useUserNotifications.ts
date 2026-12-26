import { useCallback, useEffect, useState } from "react";
import { subscribeToNotifications } from "../services/notifications";

export interface NotificationDetails {
  examTitle?: string;
  centre?: string;
  leaveBy?: string;
  arriveBy?: string;
  travelMinutes?: number | null;
  reportingTime?: string;
  gateClosingTime?: string;
  documents?: string[];
  mapQuery?: string;
  mapUrl?: string;
}

export interface AppNotification {
  id: string;
  userId: string;
  examId: string;
  type: string;
  category: "departure" | "documents" | "deadlines" | "exams" | string;
  title: string;
  body: string;
  createdAt: string;
  createdAtMs: number;
  read: boolean;
  details: NotificationDetails | null;
}

export function useUserNotifications(userId?: string | null) {
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [loading, setLoading] = useState(Boolean(userId));
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!userId) {
      setNotifications([]);
      setLoading(false);
      setError(null);
      return () => {};
    }

    setLoading(true);
    setError(null);
    const unsubscribe = subscribeToNotifications(
      userId,
      (items) => {
        setNotifications(items as AppNotification[]);
        setLoading(false);
        setError(null);
      },
      (cause) => {
        console.error("Failed to load notifications:", cause);
        setLoading(false);
        const code = (cause as { code?: string } | null)?.code || "";
        if (code.includes("permission-denied")) {
          // Repo rules allow owner read; this means the deployed Firestore
          // rules lag firestore.rules — deploy them (see README/firebase.json).
          setError(
            "Your notifications couldn't load — Firestore denied access to them. " +
            "The deployed security rules likely need updating (firebase deploy --only firestore:rules), then try again."
          );
        } else if (code.includes("failed-precondition")) {
          setError(
            "Your notifications couldn't load — Firestore needs an index for this list. " +
            "Check the browser console for the index link, then try again."
          );
        } else {
          setError("Your notifications couldn't load. Check your connection, then try again.");
        }
      },
    );
    return () => unsubscribe();
  }, [userId, reloadKey]);

  const retry = useCallback(() => {
    setReloadKey((key) => key + 1);
  }, []);

  return { notifications, setNotifications, loading, error, retry };
}
