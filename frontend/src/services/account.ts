import type { User } from "firebase/auth";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  where,
  writeBatch,
  type DocumentReference,
  type Query,
} from "firebase/firestore";
import { db } from "./firebase";

/* Account data export + deletion.
   Export never includes tokens or secrets: sensitive keys are stripped
   recursively, and the legacy raw admit-card text field is excluded.
   Deletion is chunked well under Firestore's 500-write batch limit and
   stops at the first failure so the caller can report honestly and
   must not delete the auth user if data deletion did not finish. */

const BATCH_SIZE = 400;

const SENSITIVE_KEY = /(token|secret|password|passwd|api[_-]?key|credential|private[_-]?key)/i;
const EXCLUDED_KEYS = new Set(["raw_ocr_text", "rawOcrText"]);

function sanitize(value: unknown): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (typeof value !== "object") return value;
  const maybeTimestamp = value as { toDate?: unknown };
  if (typeof maybeTimestamp.toDate === "function") {
    try {
      return (maybeTimestamp.toDate as () => Date).call(value).toISOString();
    } catch {
      return null;
    }
  }
  if (Array.isArray(value)) return value.map(sanitize);
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY.test(key) || EXCLUDED_KEYS.has(key)) continue;
    out[key] = sanitize(entry);
  }
  return out;
}

export interface AccountExport {
  exportedAt: string;
  account: Record<string, unknown>;
  profile: unknown;
  exams: unknown[];
  notifications: unknown[];
}

export async function buildAccountExport(user: User): Promise<AccountExport> {
  const [profileSnap, examsSnap, notificationsSnap] = await Promise.all([
    getDoc(doc(db, "users", user.uid)),
    getDocs(query(collection(db, "exams"), where("userId", "==", user.uid))),
    getDocs(collection(db, "users", user.uid, "notifications")),
  ]);
  return {
    exportedAt: new Date().toISOString(),
    account: {
      uid: user.uid,
      email: user.email,
      displayName: user.displayName,
      emailVerified: user.emailVerified,
      signInMethods: user.providerData.map((provider) => provider.providerId),
      createdAt: user.metadata.creationTime ?? null,
      lastSignInAt: user.metadata.lastSignInTime ?? null,
    },
    profile: profileSnap.exists() ? sanitize(profileSnap.data()) : null,
    exams: examsSnap.docs.map((snap) => sanitize({ id: snap.id, ...snap.data() })),
    notifications: notificationsSnap.docs.map((snap) =>
      sanitize({ id: snap.id, ...snap.data() })
    ),
  };
}

export function downloadAccountExport(data: AccountExport): string {
  const date = new Date().toISOString().slice(0, 10);
  const filename = `examora-export-${date}.json`;
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}

export class AccountDataDeletionError extends Error {
  stage: string;
  deletedSoFar: Record<string, number>;
  causeCode: string;
  constructor(stage: string, deletedSoFar: Record<string, number>, cause: unknown) {
    super(`Account data deletion stopped while deleting ${stage}.`);
    this.name = "AccountDataDeletionError";
    this.stage = stage;
    this.deletedSoFar = deletedSoFar;
    const code = (cause as { code?: unknown } | null)?.code;
    this.causeCode = typeof code === "string" ? code : "";
  }
}

async function deleteQueryInChunks(
  makeQuery: () => Query,
  stage: string,
  deletedSoFar: Record<string, number>
): Promise<void> {
  for (;;) {
    let refs: DocumentReference[];
    try {
      const snap = await getDocs(query(makeQuery(), limit(BATCH_SIZE)));
      refs = snap.docs.map((entry) => entry.ref);
    } catch (cause) {
      throw new AccountDataDeletionError(stage, { ...deletedSoFar }, cause);
    }
    if (!refs.length) return;
    const batch = writeBatch(db);
    refs.forEach((ref) => batch.delete(ref));
    try {
      await batch.commit();
    } catch (cause) {
      throw new AccountDataDeletionError(stage, { ...deletedSoFar }, cause);
    }
    deletedSoFar[stage] = (deletedSoFar[stage] || 0) + refs.length;
    if (refs.length < BATCH_SIZE) return;
  }
}

/**
 * Delete notifications, exams, then the profile document, in that order.
 * Throws AccountDataDeletionError on the first failure; anything already
 * deleted stays deleted, and the caller must not delete the auth user.
 */
export async function deleteAccountData(uid: string): Promise<Record<string, number>> {
  const deleted: Record<string, number> = {
    notifications: 0,
    exams: 0,
    profile: 0,
  };
  await deleteQueryInChunks(
    () => collection(db, "users", uid, "notifications"),
    "notifications",
    deleted
  );
  await deleteQueryInChunks(
    () => query(collection(db, "exams"), where("userId", "==", uid)),
    "exams",
    deleted
  );
  try {
    await deleteDoc(doc(db, "users", uid));
    deleted.profile = 1;
  } catch (cause) {
    throw new AccountDataDeletionError("profile", { ...deleted }, cause);
  }
  return deleted;
}
