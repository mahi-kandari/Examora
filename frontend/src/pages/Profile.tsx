import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Bell, Moon, Sun, UserRound } from "lucide-react";
import type { User } from "firebase/auth";
import { doc, getDoc, setDoc } from "firebase/firestore";
import Screen from "../components/Screen";
import {
  Button,
  ConfirmationDialog,
  SegmentedSwitch,
  Toggle,
  type SegmentedOption,
} from "../components/design/DesignSystem";
import { useAuth } from "../contexts/AuthContext";
import { useUserExams } from "../hooks/useUserExams";
import { isExamCompleted, parseExamDate } from "../utils/examPresentation";
import { db } from "../services/firebase";
import {
  hasNotificationConsent,
  registerPushToken,
  saveNotificationConsent,
  unregisterPushToken,
} from "../services/messaging";

type ReminderIntensity = "relaxed" | "nervous";

const reminderOptions: SegmentedOption<ReminderIntensity>[] = [
  { value: "relaxed", label: "Relaxed" },
  { value: "nervous", label: "Nervous" },
];

const Profile: React.FC = () => {
  const { user, logout } = useAuth() as {
    user: User | null;
    logout: () => Promise<void>;
  };
  const navigate = useNavigate();
  const { exams, loading: examsLoading, error: examsError, retry } = useUserExams(user?.uid);
  const [notificationsEnabled, setNotificationsEnabled] = useState(false);
  const [reminderIntensity, setReminderIntensity] = useState<ReminderIntensity>("relaxed");
  const [loadingPreferences, setLoadingPreferences] = useState(true);
  const [savingPreference, setSavingPreference] = useState(false);
  const [preferenceMessage, setPreferenceMessage] = useState<string | null>(null);
  const [signOutOpen, setSignOutOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [deleteInfoOpen, setDeleteInfoOpen] = useState(false);

  useEffect(() => {
    let active = true;
    if (!user) {
      setLoadingPreferences(false);
      return () => { active = false; };
    }

    setLoadingPreferences(true);
    getDoc(doc(db, "users", user.uid))
      .then((snapshot) => {
        if (!active || !snapshot.exists()) return;
        const data = snapshot.data();
        if (typeof data.notificationsEnabled === "boolean") {
          setNotificationsEnabled(data.notificationsEnabled && hasNotificationConsent());
        }
        if (data.reminderIntensity === "relaxed" || data.reminderIntensity === "nervous") {
          setReminderIntensity(data.reminderIntensity);
        }
      })
      .catch((cause: unknown) => {
        console.error("Failed to load profile settings:", cause);
        if (active) setPreferenceMessage("Your settings couldn't be loaded. You can try changing them again.");
      })
      .finally(() => {
        if (active) setLoadingPreferences(false);
      });

    return () => { active = false; };
  }, [user]);

  if (!user) return null;

  const displayName = user.displayName || user.email || "Examora user";
  const initials = displayName
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] || "")
    .join("")
    .toUpperCase();
  const upcomingCount = exams.filter((exam) =>
    Boolean(parseExamDate(exam.exam_date)) && !isExamCompleted(exam.exam_date)
  ).length;

  const persistPreference = async (partial: Record<string, unknown>) => {
    try {
      await setDoc(doc(db, "users", user.uid), partial, { merge: true });
      return true;
    } catch (cause) {
      console.error("Failed to save profile setting:", cause);
      setPreferenceMessage("We couldn't save that setting. Please try again.");
      return false;
    }
  };

  const handleNotificationChange = async (enabled: boolean) => {
    setPreferenceMessage(null);
    setSavingPreference(true);
    try {
      if (enabled) {
        if (typeof window === "undefined" || !("Notification" in window)) {
          saveNotificationConsent(false);
          setPreferenceMessage("Notifications aren't supported in this browser. You can continue using your exam plans.");
          return;
        }

        const token = await registerPushToken(user);
        if (!token) {
          saveNotificationConsent(false);
          setNotificationsEnabled(false);
          setPreferenceMessage(Notification.permission === "denied"
            ? "Notifications are blocked in your browser settings. Your exam plans will still be available."
            : "Push reminders aren't available on this device right now. Your exam plans are unchanged.");
          return;
        }

        saveNotificationConsent(true);
        setNotificationsEnabled(true);
        return;
      }

      saveNotificationConsent(false);
      await unregisterPushToken(user);
      setNotificationsEnabled(false);
      await persistPreference({ notificationsEnabled: false });
    } catch (cause) {
      console.error("Failed to update notification settings:", cause);
      setPreferenceMessage("We couldn't update notifications. Your other exam settings are unchanged.");
    } finally {
      setSavingPreference(false);
    }
  };

  const handleReminderIntensityChange = async (value: ReminderIntensity) => {
    const next = value;
    setPreferenceMessage(null);
    setSavingPreference(true);
    const saved = await persistPreference({ reminderIntensity: next });
    if (saved) setReminderIntensity(next);
    setSavingPreference(false);
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await logout();
      navigate("/login");
    } catch (cause) {
      console.error("Failed to sign out:", cause);
      setPreferenceMessage("We couldn't sign you out. Please try again.");
      setSignOutOpen(false);
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <Screen withNav className="examora-profile-page">
      <header className="examora-page-header">
        <div>
          <p className="examora-eyebrow">YOUR ACCOUNT</p>
          <h1>Profile</h1>
        </div>
      </header>

      <section className="examora-profile-card" aria-label="Account details">
        <div className="examora-profile-identity">
          <div className="examora-avatar examora-avatar--large" aria-hidden="true">
            {initials || <UserRound size={23} />}
          </div>
          <div className="examora-profile-card__copy">
            <h2>{displayName}</h2>
            <p>{user.email || "Email not available"}</p>
          </div>
        </div>
        <div className="examora-profile-stats">
          <div><small>Exams organised</small><strong>{examsLoading || examsError ? "—" : exams.length}</strong></div>
          <div><small>Upcoming</small><strong>{examsLoading || examsError ? "—" : upcomingCount}</strong></div>
        </div>
      </section>

      <h2 className="examora-profile-section-title">Reminders</h2>
      <section className="examora-settings-card" aria-labelledby="notifications-heading">
        <div className="examora-settings-card__icon"><Bell size={20} aria-hidden="true" /></div>
        <div className="examora-settings-card__content">
          <h2 id="notifications-heading">Notifications</h2>
          <p>Deadlines, departure nudges and the night-before document checklist.</p>
        </div>
        <Toggle
          label="Enable notifications"
          checked={notificationsEnabled}
          disabled={loadingPreferences || savingPreference}
          onChange={handleNotificationChange}
        />
      </section>

      <section className="examora-settings-card examora-settings-card--stacked" aria-labelledby="reminder-heading">
        <div className="examora-settings-card__heading">
          <div className="examora-settings-card__icon"><Bell size={20} aria-hidden="true" /></div>
          <div>
            <h2 id="reminder-heading">How much reminding?</h2>
          </div>
        </div>
        <SegmentedSwitch<ReminderIntensity>
          label="Reminder frequency"
          options={reminderOptions}
          value={reminderIntensity}
          onChange={handleReminderIntensityChange}
          className="examora-reminder-switch"
        />
        <p className="examora-settings-note">
          {reminderIntensity === "relaxed"
            ? "Relaxed: one reminder the evening before, one when it's time to leave."
            : "Nervous: extra check-ins to help you stay on top of documents and timing."}
        </p>
      </section>

      <h2 className="examora-profile-section-title">Appearance</h2>
      <section className="examora-settings-card" aria-label="Appearance">
        <div className="examora-settings-card__icon"><Sun size={20} aria-hidden="true" /></div>
        <div className="examora-settings-card__content">
          <h2>Theme</h2>
          <p>Warm cream in the day, easy on the eyes at night.</p>
        </div>
        <span className="examora-theme-setting">System <Moon size={16} aria-hidden="true" /></span>
      </section>

      {examsError && <p className="examora-profile-stat" role="status">Your exam count couldn't load. <button type="button" onClick={retry}>Retry</button></p>}

      <h2 className="examora-profile-section-title">Account</h2>
      {preferenceMessage && <p className="examora-inline-message" role="status">{preferenceMessage}</p>}

      <div className="examora-profile-actions">
        <Button variant="secondary" onClick={() => setSignOutOpen(true)}>Sign out</Button>
        <button
          className="examora-delete-account"
          type="button"
          onClick={() => setDeleteInfoOpen(true)}
        >
          Delete account
        </button>
      </div>

      <ConfirmationDialog
        open={signOutOpen}
        title="Sign out of Examora?"
        description="You can sign back in to see your saved exam plans and preferences."
        confirmLabel="Sign out"
        destructive
        busy={signingOut}
        onCancel={() => !signingOut && setSignOutOpen(false)}
        onConfirm={handleSignOut}
      />
      <ConfirmationDialog
        open={deleteInfoOpen}
        title="Account deletion isn't available yet"
        description="The current backend doesn't provide a safe account-and-data deletion flow. Nothing will be deleted from this screen."
        confirmLabel="Okay"
        cancelLabel="Close"
        onCancel={() => setDeleteInfoOpen(false)}
        onConfirm={() => setDeleteInfoOpen(false)}
      />
    </Screen>
  );
};

export default Profile;
