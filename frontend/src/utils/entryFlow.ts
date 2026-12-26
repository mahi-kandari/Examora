// Entry-flow gating: onboarding seen once, permissions asked once, and a
// safe return-to path after login.
//
// The onboarding/permissions keys use a hyphen ("examora-…") on purpose:
// clearUserCaches() sweeps every "examora_"/"examora:" key on logout, and
// these two device-level flags must survive logout so a returning user is
// not put through onboarding again. The permissions record carries the uid
// it belongs to, so a different account on the same device is still asked.
const ONBOARDING_SEEN_KEY = "examora-onboarding-seen";
const PERMISSIONS_FLOW_KEY = "examora-permissions-flow";
const NOTIFICATION_CONSENT_KEY = "examora_notification_consent";
const LOCATION_PERMISSION_KEY = "examora_location_permission";

function readKey(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeKey(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Gating still works for this session via routing state.
  }
}

export function hasSeenOnboarding(): boolean {
  return readKey(ONBOARDING_SEEN_KEY) === "1";
}

export function markOnboardingSeen() {
  writeKey(ONBOARDING_SEEN_KEY, "1");
}

const NON_RETURN_PATHS = new Set(["/", "/login", "/onboarding", "/permissions"]);

/** Only same-app absolute paths may be used as a post-login destination. */
export function safeReturnPath(value: unknown, fallback = "/home"): string {
  if (typeof value !== "string") return fallback;
  const path = value.trim();
  if (
    !path.startsWith("/")
    || path.startsWith("//")
    || path.includes("\\")
    || path.includes("://")
    || /[\u0000-\u001f\u007f]/.test(path)
  ) {
    return fallback;
  }
  const pathname = path.split(/[?#]/)[0];
  if (NON_RETURN_PATHS.has(pathname)) return fallback;
  return path;
}

export function returnPathFromState(state: unknown): string {
  const from = state && typeof state === "object" && "from" in state
    ? (state as { from?: unknown }).from
    : undefined;
  return safeReturnPath(from);
}

export type PermissionsFlowState = "completed" | "dismissed";

interface PermissionsFlowRecord {
  uid: string;
  state: PermissionsFlowState;
}

function readPermissionsFlow(): PermissionsFlowRecord | null {
  const raw = readKey(PERMISSIONS_FLOW_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PermissionsFlowRecord>;
    if (
      typeof parsed.uid === "string"
      && (parsed.state === "completed" || parsed.state === "dismissed")
    ) {
      return { uid: parsed.uid, state: parsed.state };
    }
  } catch {
    // Corrupt record: treat as never asked.
  }
  return null;
}

export function markPermissionsFlow(uid: string | null | undefined, state: PermissionsFlowState) {
  if (!uid) return;
  const existing = readPermissionsFlow();
  // A completed flow is never downgraded to dismissed.
  if (existing?.uid === uid && existing.state === "completed" && state === "dismissed") {
    return;
  }
  writeKey(PERMISSIONS_FLOW_KEY, JSON.stringify({ uid, state }));
}

export function notificationGranted(): boolean {
  if (readKey(NOTIFICATION_CONSENT_KEY) === "granted") return true;
  return typeof Notification !== "undefined" && Notification.permission === "granted";
}

export function locationGranted(): boolean {
  return readKey(LOCATION_PERMISSION_KEY) === "granted";
}

function notificationDecided(): boolean {
  if (notificationGranted()) return true;
  if (readKey(NOTIFICATION_CONSENT_KEY) !== null) return true;
  return typeof Notification !== "undefined" && Notification.permission === "denied";
}

function locationDecided(): boolean {
  return readKey(LOCATION_PERMISSION_KEY) !== null;
}

/**
 * Permission steps (0 = notifications, 1 = location) still worth asking:
 * not granted and not already skipped/denied. Users from before this
 * gating existed have both choices stored, so they are not asked again.
 */
export function pendingPermissionSteps(): number[] {
  const steps: number[] = [];
  if (!notificationDecided()) steps.push(0);
  if (!locationDecided()) steps.push(1);
  return steps;
}

export function needsPermissions(uid: string | null | undefined): boolean {
  if (pendingPermissionSteps().length === 0) return false;
  const record = readPermissionsFlow();
  if (record && uid && record.uid === uid) return false;
  return true;
}
