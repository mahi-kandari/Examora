import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  Bell,
  CalendarDays,
  Check,
  ChevronDown,
  Clock3,
  FileText,
  Moon,
} from "lucide-react";
import type { User } from "firebase/auth";
import { doc, getDoc, setDoc } from "firebase/firestore";
import Screen from "../components/Screen";
import {
  Button,
  LoadingState,
  SegmentedSwitch,
  type SegmentedOption,
} from "../components/design/DesignSystem";
import { useAuth } from "../contexts/AuthContext";
import { db } from "../services/firebase";
import {
  hasNotificationConsent,
  registerPushToken,
  saveNotificationConsent,
  unregisterPushToken,
} from "../services/messaging";
import {
  INTENSITY_COPY,
  NOTIFICATION_CATEGORY_DEFAULTS,
  QUIET_HOURS_OPTIONS,
} from "../services/notifications";

type ReminderIntensity = "relaxed" | "nervous";
type NotificationCategory = keyof typeof NOTIFICATION_CATEGORY_DEFAULTS;

const reminderOptions: SegmentedOption<ReminderIntensity>[] = [
  { value: "relaxed", label: "Relaxed" },
  { value: "nervous", label: "Nervous" },
];

const categories: {
  key: NotificationCategory;
  title: string;
  description: string;
  tone: string;
  icon: typeof Clock3;
}[] = [
  {
    key: "departure",
    title: "Departure & travel",
    description: "Leave-by times, traffic changes and the gate-closing nudge.",
    tone: "departure",
    icon: Clock3,
  },
  {
    key: "documents",
    title: "Documents",
    description: "The night-before checklist, named item by item.",
    tone: "documents",
    icon: FileText,
  },
  {
    key: "deadlines",
    title: "Deadlines & date sheets",
    description: "Admit cards still to add, new exams on your date sheet.",
    tone: "deadlines",
    icon: CalendarDays,
  },
  {
    key: "exams",
    title: "Exam updates",
    description: "Plan ready, exam completed and archived.",
    tone: "exams",
    icon: Check,
  },
];

function browserPermission(): NotificationPermission | "unsupported" {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return "unsupported";
  }
  return Notification.permission;
}

export default function NotificationSettings() {
  const { user } = useAuth() as { user: User | null };
  const navigate = useNavigate();
  const [loadingPreferences, setLoadingPreferences] = useState(true);
  const [notificationsEnabled, setNotificationsEnabled] = useState(false);
  const [reminderIntensity, setReminderIntensity] = useState<ReminderIntensity>("relaxed");
  const [categoryPrefs, setCategoryPrefs] = useState<Record<NotificationCategory, boolean>>(
    { ...NOTIFICATION_CATEGORY_DEFAULTS }
  );
  const [quietHours, setQuietHours] = useState(QUIET_HOURS_OPTIONS[0]);
  const [savingPush, setSavingPush] = useState(false);
  const [savingPreference, setSavingPreference] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (!user) {
      setLoadingPreferences(false);
      return () => { active = false; };
    }

    setLoadingPreferences(true);
    getDoc(doc(db, "users", user.uid))
      .then((snapshot) => {
        if (!active) return;
        if (snapshot.exists()) {
          const data = snapshot.data();
          const permission = browserPermission();
          const storedEnabled = typeof data.notificationsEnabled === "boolean"
            ? data.notificationsEnabled
            : false;
          setNotificationsEnabled(
            storedEnabled && hasNotificationConsent() && permission === "granted"
          );
          if (data.reminderIntensity === "relaxed" || data.reminderIntensity === "nervous") {
            setReminderIntensity(data.reminderIntensity);
          }
          if (data.notificationCategories && typeof data.notificationCategories === "object") {
            setCategoryPrefs({
              ...NOTIFICATION_CATEGORY_DEFAULTS,
              ...data.notificationCategories,
            });
          }
          if (typeof data.quietHours === "string" && data.quietHours.trim()) {
            setQuietHours(data.quietHours);
          }
        }
      })
      .catch((cause: unknown) => {
        console.error("Failed to load notification settings:", cause);
        if (active) {
          setMessage("Your notification settings couldn't be loaded. You can try changing them again.");
        }
      })
      .finally(() => {
        if (active) setLoadingPreferences(false);
      });

    return () => { active = false; };
  }, [user]);

  if (!user) return null;

  const displayName = user.displayName || user.email || "Examora user";
  const firstName = displayName.split(/\s+/)[0];
  const permission = browserPermission();

  const persistPreference = async (partial: Record<string, unknown>) => {
    try {
      await setDoc(doc(db, "users", user.uid), partial, { merge: true });
      return true;
    } catch (cause) {
      console.error("Failed to save notification setting:", cause);
      setMessage("We couldn't save that setting. Please try again.");
      return false;
    }
  };

  const goBack = () => {
    if (window.history.length > 1) navigate(-1);
    else navigate("/profile");
  };

  const handleRecoveryToggle = async () => {
    setMessage(null);
    setSavingPush(true);
    try {
      if (notificationsEnabled) {
        saveNotificationConsent(false);
        await unregisterPushToken(user);
        const saved = await persistPreference({ notificationsEnabled: false });
        if (saved) setNotificationsEnabled(false);
        return;
      }

      if (permission === "unsupported") {
        saveNotificationConsent(false);
        setMessage("Notifications aren't supported in this browser. Your exam plans still work as usual.");
        return;
      }

      if (permission === "denied") {
        saveNotificationConsent(false);
        setMessage(
          "Notifications are blocked in your browser settings. Your exam plans still work — turn them back on whenever you're ready."
        );
        return;
      }

      const token = await registerPushToken(user);
      if (!token) {
        saveNotificationConsent(false);
        setMessage(
          browserPermission() === "denied"
            ? "Notifications are blocked in your browser settings. Your exam plans will still be available."
            : "Push reminders aren't available on this device right now. Your exam plans are unchanged."
        );
        return;
      }

      saveNotificationConsent(true);
      setNotificationsEnabled(true);
    } catch (cause) {
      console.error("Failed to update notifications:", cause);
      setMessage("We couldn't update notifications. Your other exam settings are unchanged.");
    } finally {
      setSavingPush(false);
    }
  };


  const handleCategoryChange = async (key: NotificationCategory, checked: boolean) => {
    setMessage(null);
    const previous = categoryPrefs;
    const next = { ...categoryPrefs, [key]: checked };
    setCategoryPrefs(next);
    setSavingPreference(true);
    const saved = await persistPreference({ notificationCategories: next });
    if (!saved) setCategoryPrefs(previous);
    setSavingPreference(false);
  };

  const handleIntensityChange = async (value: ReminderIntensity) => {
    setMessage(null);
    setSavingPreference(true);
    const saved = await persistPreference({ reminderIntensity: value });
    if (saved) setReminderIntensity(value);
    setSavingPreference(false);
  };

  const cycleQuietHours = async () => {
    setMessage(null);
    const currentIndex = QUIET_HOURS_OPTIONS.indexOf(quietHours);
    const next = QUIET_HOURS_OPTIONS[(currentIndex + 1) % QUIET_HOURS_OPTIONS.length];
    const previous = quietHours;
    setQuietHours(next);
    setSavingPreference(true);
    const saved = await persistPreference({ quietHours: next });
    if (!saved) setQuietHours(previous);
    setSavingPreference(false);
  };

  return (
    <Screen withNav className="examora-notification-settings-page">
      <header className="examora-appbar">
        <button
          className="examora-icon-btn"
          type="button"
          aria-label="Back"
          onClick={goBack}
        >
          <ArrowLeft size={19} aria-hidden="true" />
        </button>
        <h1>Notifications</h1>
      </header>

      {loadingPreferences ? (
        <LoadingState message="Loading notification settings…" showBrand={false} />
      ) : (
        <>
          <section
            className={`examora-recovery-card${notificationsEnabled ? " examora-recovery-card--on" : ""}`}
            aria-label="Notification permission"
          >
            <span className="examora-recovery-card__icon" aria-hidden="true">
              <Bell size={20} />
            </span>
            <h2>
              {notificationsEnabled
                ? "Notifications are on"
                : "Notifications are off on this phone"}
            </h2>
            <p>
              {notificationsEnabled
                ? `You're covered${firstName ? `, ${firstName}` : ""} — departure, document and deadline nudges will arrive with the exam, place and time named.`
                : "Your plans still work — you just won't get the departure and document nudges. Turn them on whenever you're ready; nothing else changes."}
            </p>
            <Button loading={savingPush} onClick={handleRecoveryToggle}>
              {notificationsEnabled ? "Turn off notifications" : "Turn on notifications"}
            </Button>
          </section>

          {message && (
            <p className="examora-inline-message" role="status" style={{ marginTop: 12 }}>
              {message}
            </p>
          )}

          <div className="examora-notification-settings-section">
            <h2>What we send</h2>
          </div>
          <section className="examora-notification-settings-card" aria-label="Notification categories">
            {categories.map(({ key, title, description, tone, icon: Icon }) => (
              <div className="examora-notification-settings-row" key={key}>
                <span className={`examora-cat-ic examora-cat-ic--${tone}`} aria-hidden="true">
                  <Icon size={20} />
                </span>
                <div className="examora-notification-settings-row__copy">
                  <h3>{title}</h3>
                  <p>{description}</p>
                </div>
                <button
                  className="examora-toggle"
                  type="button"
                  role="switch"
                  aria-checked={categoryPrefs[key]}
                  aria-label={`${title} notifications`}
                  disabled={savingPreference}
                  onClick={() => handleCategoryChange(key, !categoryPrefs[key])}
                />
              </div>
            ))}
          </section>

          <div className="examora-notification-settings-section">
            <h2>How much reminding?</h2>
          </div>
          <section className="examora-notification-settings-card" aria-label="Reminder intensity and quiet hours">
            <div className="examora-notification-settings-card__intensity">
              <p>{INTENSITY_COPY[reminderIntensity]}</p>
              <SegmentedSwitch<ReminderIntensity>
                label="Reminder intensity"
                options={reminderOptions}
                value={reminderIntensity}
                onChange={handleIntensityChange}
              />
            </div>
            <div className="examora-notification-settings-card__quiet">
              <span className="examora-cat-ic examora-cat-ic--documents" aria-hidden="true">
                <Moon size={20} />
              </span>
              <div className="examora-notification-settings-row__copy">
                <h3>Quiet hours</h3>
                <p>Exam-morning nudges still come through.</p>
              </div>
              <button
                className="examora-quiet-hours-btn"
                type="button"
                onClick={cycleQuietHours}
                disabled={savingPreference}
                aria-label={`Quiet hours ${quietHours}. Tap to change.`}
              >
                <span>{quietHours}</span>
                <ChevronDown size={16} aria-hidden="true" />
              </button>
            </div>
          </section>


          <p className="examora-notification-settings-note">
            Gate-closing alerts always come through, even in quiet hours — everything
            else waits until morning.
          </p>
        </>
      )}
    </Screen>
  );
}
