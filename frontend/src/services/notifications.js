import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  updateDoc,
  writeBatch,
} from "firebase/firestore";

import { db } from "./firebase";

function userNotificationsCollection(userId) {
  return collection(db, "users", userId, "notifications");
}

/** Convert Firestore timestamp/string values into a comparable epoch value. */
function toMillis(value) {
  if (!value) return 0;
  if (typeof value === "string" || typeof value === "number") {
    const parsed = new Date(value).getTime();
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof value?.toMillis === "function") return value.toMillis();
  if (typeof value?.seconds === "number") return value.seconds * 1000;
  return 0;
}

export function normalizeNotification(snapshot) {
  const data = snapshot.data() || {};
  return {
    id: snapshot.id,
    userId: data.userId || "",
    examId: data.examId || "",
    type: data.type || "update",
    category: data.category || "exams",
    title: data.title || "Examora",
    body: data.body || "",
    createdAt: data.createdAt || "",
    createdAtMs: toMillis(data.createdAt),
    read: Boolean(data.read),
    details: data.details || null,
  };
}

function sortNewestFirst(items) {
  return items.sort((a, b) => b.createdAtMs - a.createdAtMs);
}

/**
 * Load a user's notifications, newest first.
 *
 * Deliberately no server-side orderBy: ordering by `createdAt` in Firestore
 * silently drops docs missing the field and can fail outright if the field's
 * type/index state differs between writers (engine, test endpoint, older
 * docs). The collection is per-user and small, so sort client-side on the
 * normalised epoch value instead — tolerant of string and Timestamp alike.
 */
export async function listNotifications(userId) {
  if (!userId) return [];
  const snapshot = await getDocs(userNotificationsCollection(userId));
  return sortNewestFirst(snapshot.docs.map(normalizeNotification));
}

/** Subscribe to a user's notifications, newest first (client-side sort). */
export function subscribeToNotifications(userId, onData, onError) {
  if (!userId) {
    onData([]);
    return () => {};
  }
  return onSnapshot(
    userNotificationsCollection(userId),
    (snapshot) => onData(sortNewestFirst(snapshot.docs.map(normalizeNotification))),
    (error) => {
      if (onError) onError(error);
      else console.error("Failed to subscribe to notifications:", error);
    }
  );
}

export async function markNotificationRead(userId, notificationId) {
  if (!userId || !notificationId) return;
  await updateDoc(doc(db, "users", userId, "notifications", notificationId), {
    read: true,
  });
}

export async function markAllNotificationsRead(userId, notifications) {
  if (!userId) return;
  const unread = (notifications || []).filter((item) => !item.read);
  if (!unread.length) return;
  const batch = writeBatch(db);
  for (const item of unread) {
    batch.update(doc(db, "users", userId, "notifications", item.id), { read: true });
  }
  await batch.commit();
}

export const NOTIFICATION_CATEGORY_DEFAULTS = {
  departure: true,
  documents: true,
  deadlines: false,
  exams: true,
};

export const QUIET_HOURS_OPTIONS = [
  "10:00 PM – 6:30 AM",
  "11:00 PM – 6:00 AM",
  "Off",
];

export const INTENSITY_COPY = {
  relaxed: "Relaxed: one reminder the evening before, one when it's time to leave.",
  nervous:
    "Nervous: reminders two days before, the evening before, on waking, and when it's time to leave. We've got you.",
};
