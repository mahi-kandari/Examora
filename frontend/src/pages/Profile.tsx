import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Bell, Check, ChevronRight, Download, MailCheck, Pencil, X } from "lucide-react";
import {
  EmailAuthProvider,
  GoogleAuthProvider,
  deleteUser,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  reload,
  sendEmailVerification,
  type User,
} from "firebase/auth";
import Screen from "../components/Screen";
import {
  Button,
  ConfirmationDialog,
  TextField,
} from "../components/design/DesignSystem";
import {
  AccountDataDeletionError,
  buildAccountExport,
  deleteAccountData,
  downloadAccountExport,
} from "../services/account";
import { unregisterPushToken } from "../services/messaging";
import { clearUserCaches } from "../services/userCache";
import { useAuth } from "../contexts/AuthContext";
import { useUserExams } from "../hooks/useUserExams";
import { isExamCompleted, parseExamDate } from "../utils/examPresentation";
import UserAvatar, {
  AVATAR_OPTIONS,
  useUserAvatar,
  type AvatarId,
} from "../components/UserAvatar";

const Profile: React.FC = () => {
  const { user, logout } = useAuth() as {
    user: User | null;
    logout: () => Promise<void>;
  };
  const navigate = useNavigate();
  const { exams, loading: examsLoading, error: examsError, retry } = useUserExams(user?.uid);
  const [preferenceMessage, setPreferenceMessage] = useState<string | null>(null);
  const [signOutOpen, setSignOutOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deletePassword, setDeletePassword] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportMessage, setExportMessage] = useState<string | null>(null);
  const [emailVerified, setEmailVerified] = useState(Boolean(user?.emailVerified));
  const [verificationMessage, setVerificationMessage] = useState<string | null>(null);
  const [resendingVerification, setResendingVerification] = useState(false);
  const [checkingVerification, setCheckingVerification] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const { avatarId, chooseAvatar } = useUserAvatar(user);
  const [avatarPickerOpen, setAvatarPickerOpen] = useState(false);
  const [pendingAvatarId, setPendingAvatarId] = useState<AvatarId>(avatarId);
  const [savingAvatar, setSavingAvatar] = useState(false);

  // Pick up a verification completed in another tab / from the email link.
  useEffect(() => {
    if (!user) return;
    if (user.emailVerified) {
      setEmailVerified(true);
      return;
    }
    let active = true;
    reload(user)
      .then(() => {
        if (active) setEmailVerified(user.emailVerified);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setTimeout(
      () => setResendCooldown((value) => Math.max(0, value - 1)),
      1000
    );
    return () => window.clearTimeout(timer);
  }, [resendCooldown]);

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
  const completedCount = exams.filter((exam) =>
    isExamCompleted(exam.exam_date)
  ).length;
  const statValue = (value: number) =>
    examsLoading || examsError ? "—" : value;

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

  const openAvatarPicker = () => {
    setPendingAvatarId(avatarId);
    setAvatarPickerOpen(true);
  };

  const handleSaveAvatar = async () => {
    setSavingAvatar(true);
    setPreferenceMessage(null);
    try {
      await chooseAvatar(pendingAvatarId);
      setAvatarPickerOpen(false);
    } catch (cause) {
      console.error("Failed to save avatar choice:", cause);
      setAvatarPickerOpen(false);
      setPreferenceMessage(
        "Your avatar is updated on this device, but we couldn't save it to your account yet."
      );
    } finally {
      setSavingAvatar(false);
    }
  };

  const providerIds = user.providerData.map((provider) => provider.providerId);
  const hasPasswordProvider = providerIds.includes("password");
  const hasGoogleProvider = providerIds.includes("google.com");
  const showVerificationBanner = Boolean(user.email) && !emailVerified;

  const handleResendVerification = async () => {
    setResendingVerification(true);
    setVerificationMessage(null);
    try {
      await sendEmailVerification(user);
      setVerificationMessage(`Verification email sent to ${user.email}. Check your inbox (and spam folder).`);
      setResendCooldown(60);
    } catch (cause) {
      const code = (cause as { code?: string } | null)?.code || "";
      setVerificationMessage(
        code === "auth/too-many-requests"
          ? "Too many emails sent just now. Wait a few minutes, then try again."
          : "We couldn't send the verification email. Check your connection and try again."
      );
      if (code === "auth/too-many-requests") setResendCooldown(60);
    } finally {
      setResendingVerification(false);
    }
  };

  const handleCheckVerification = async () => {
    setCheckingVerification(true);
    setVerificationMessage(null);
    try {
      await reload(user);
      setEmailVerified(user.emailVerified);
      setVerificationMessage(
        user.emailVerified
          ? "Your email is verified. Thank you."
          : "Not verified yet. Open the link in the verification email, then check again."
      );
    } catch {
      setVerificationMessage("We couldn't check just now. Check your connection and try again.");
    } finally {
      setCheckingVerification(false);
    }
  };

  const handleExport = async () => {
    setExporting(true);
    setExportMessage(null);
    try {
      const data = await buildAccountExport(user);
      const filename = downloadAccountExport(data);
      setExportMessage(`Downloaded ${filename} — your profile, ${data.exams.length} exam plan${data.exams.length === 1 ? "" : "s"} and ${data.notifications.length} notification${data.notifications.length === 1 ? "" : "s"}.`);
    } catch (cause) {
      console.error("Failed to export account data:", cause);
      setExportMessage("We couldn't prepare your export. Check your connection and try again.");
    } finally {
      setExporting(false);
    }
  };

  const openDelete = () => {
    setDeleteConfirmText("");
    setDeletePassword("");
    setDeleteError(null);
    setDeleteOpen(true);
  };

  const handleDeleteAccount = async () => {
    if (deleteConfirmText !== "DELETE") return;
    setDeleting(true);
    setDeleteError(null);
    const uid = user.uid;
    // Re-authenticate first: if this fails, nothing has been deleted.
    try {
      if (hasPasswordProvider) {
        if (!user.email || !deletePassword) {
          setDeleteError("Enter your password to confirm it's you.");
          setDeleting(false);
          return;
        }
        await reauthenticateWithCredential(
          user,
          EmailAuthProvider.credential(user.email, deletePassword)
        );
      } else if (hasGoogleProvider) {
        const result = await reauthenticateWithPopup(user, new GoogleAuthProvider());
        if (result.user.uid !== uid) {
          setDeleteError("That Google account doesn't match this Examora account. Nothing was deleted.");
          setDeleting(false);
          return;
        }
      }
    } catch (cause) {
      const code = (cause as { code?: string } | null)?.code || "";
      setDeleteError(
        code === "auth/wrong-password" || code === "auth/invalid-credential"
          ? "That password isn't right. Nothing was deleted."
          : code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request"
            ? "Google confirmation was closed. Nothing was deleted."
            : code === "auth/network-request-failed"
              ? "We couldn't connect. Nothing was deleted — check your connection and try again."
              : "We couldn't confirm it's you. Nothing was deleted. Please try again."
      );
      setDeleting(false);
      return;
    }
    // Data next. If this stops part-way, the sign-in is kept so the user
    // can sign back in and finish; we say exactly that.
    try {
      await unregisterPushToken(user).catch(() => {});
      await deleteAccountData(uid);
    } catch (cause) {
      console.error("Account data deletion did not finish:", cause);
      const partial =
        cause instanceof AccountDataDeletionError &&
        Object.values(cause.deletedSoFar).some((count) => count > 0);
      const denied =
        cause instanceof AccountDataDeletionError &&
        cause.causeCode.includes("permission-denied");
      setDeleteError(
        denied
          ? "We don't have permission to delete some of your data yet, so deletion stopped. Your account has not been deleted. Please try again later."
          : partial
            ? "Deletion stopped part-way. Some of your data is already gone, but your account has not been deleted. Please try again to finish."
            : "We couldn't delete your data, so your account has not been deleted. Check your connection and try again."
      );
      setDeleting(false);
      return;
    }
    // Only now remove the sign-in itself.
    try {
      await deleteUser(user);
    } catch (cause) {
      console.error("Data deleted but auth deletion failed:", cause);
      const code = (cause as { code?: string } | null)?.code || "";
      setDeleteError(
        code === "auth/requires-recent-login"
          ? "Your data is deleted, but removing your sign-in needs a fresh confirmation. Close this, sign out and back in, then delete again to finish."
          : "Your data is deleted, but we couldn't remove your sign-in. Please try deleting again to finish."
      );
      setDeleting(false);
      return;
    }
    clearUserCaches();
    setDeleting(false);
    setDeleteOpen(false);
    navigate("/login", { replace: true });
  };

  return (
    <Screen withNav className="examora-profile-page">
      <header className="examora-page-header">
        <div>
          <p className="examora-eyebrow">YOUR ACCOUNT</p>
          <h1>Your <strong>profile</strong></h1>
        </div>
      </header>

      <section className="examora-profile-identity-block" aria-label="Account details">
        <button
          className="examora-avatar-edit"
          type="button"
          onClick={openAvatarPicker}
          aria-label="Change your avatar"
        >
          <UserAvatar user={user} initials={initials} className="examora-avatar--xl" />
          <span className="examora-avatar-edit__badge" aria-hidden="true">
            <Pencil size={14} />
          </span>
        </button>
        <div className="examora-profile-card__copy">
          <h2>{displayName}</h2>
          <p>{user.email || "Email not available"}</p>
        </div>
      </section>

      {showVerificationBanner && (
        <section
          aria-label="Verify your email"
          style={{
            margin: "18px 0 4px",
            padding: "16px 18px",
            borderRadius: 18,
            background: "var(--examora-lavender, #e9e9fb)",
          }}
        >
          <p style={{ margin: 0, fontWeight: 700, display: "flex", alignItems: "center", gap: 8 }}>
            <MailCheck size={18} aria-hidden="true" /> Verify your email
          </p>
          <p style={{ margin: "6px 0 12px", fontSize: 14, lineHeight: 1.55, color: "var(--examora-ink-secondary, #55555c)" }}>
            We sent a verification link to {user.email}. Examora works either way — verifying
            just helps you recover your account if you ever lose access.
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
            <Button
              variant="primary"
              loading={resendingVerification}
              disabled={resendCooldown > 0}
              onClick={handleResendVerification}
            >
              {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : "Resend email"}
            </Button>
            <Button
              variant="secondary"
              loading={checkingVerification}
              onClick={handleCheckVerification}
            >
              I've verified — check again
            </Button>
          </div>
          {verificationMessage && (
            <p role="status" style={{ margin: "12px 0 0", fontSize: 14, lineHeight: 1.5 }}>
              {verificationMessage}
            </p>
          )}
        </section>
      )}
      {!showVerificationBanner && verificationMessage && (
        <p className="examora-inline-message" role="status" style={{ marginTop: 16 }}>
          {verificationMessage}
        </p>
      )}

      <section className="examora-profile-stats-flat" aria-label="Your exam numbers">
        <div>
          <strong>{statValue(exams.length)}</strong>
          <small>Exams organised</small>
        </div>
        <div>
          <strong>{statValue(upcomingCount)}</strong>
          <small>Upcoming</small>
        </div>
        <div>
          <strong>{statValue(completedCount)}</strong>
          <small>Completed</small>
        </div>
      </section>

      <h2 className="examora-profile-section-title">Reminders</h2>
      <section aria-labelledby="notifications-heading">
        <button
          className="examora-settings-card examora-settings-card--link"
          type="button"
          onClick={() => navigate("/settings/notifications")}
        >
          <span className="examora-settings-card__icon"><Bell size={20} aria-hidden="true" /></span>
          <span className="examora-settings-card__content">
            <span className="examora-settings-card__title" id="notifications-heading">Notifications</span>
            <span className="examora-settings-card__description">
              Departure nudges, document checklist, intensity and quiet hours.
            </span>
          </span>
          <ChevronRight className="examora-settings-card__chevron" size={18} aria-hidden="true" />
        </button>
      </section>


      {examsError && <p className="examora-profile-stat" role="status">Your exam count couldn't load. <button type="button" onClick={retry}>Retry</button></p>}

      <h2 className="examora-profile-section-title">Your data</h2>
      <section aria-label="Your data">
        <button
          className="examora-settings-card examora-settings-card--link"
          type="button"
          disabled={exporting}
          onClick={handleExport}
        >
          <span className="examora-settings-card__icon"><Download size={20} aria-hidden="true" /></span>
          <span className="examora-settings-card__content">
            <span className="examora-settings-card__title">
              {exporting ? "Preparing your export…" : "Export my data"}
            </span>
            <span className="examora-settings-card__description">
              Download your profile, exam plans and notifications as a JSON file.
            </span>
          </span>
          <ChevronRight className="examora-settings-card__chevron" size={18} aria-hidden="true" />
        </button>
        {exportMessage && <p className="examora-inline-message" role="status">{exportMessage}</p>}
        <p style={{ margin: "14px 2px 0", fontSize: 14, display: "flex", gap: 18 }}>
          <Link to="/privacy" style={{ color: "inherit", fontWeight: 600 }}>Privacy Policy</Link>
          <Link to="/terms" style={{ color: "inherit", fontWeight: 600 }}>Terms</Link>
        </p>
      </section>

      <h2 className="examora-profile-section-title">Account</h2>
      {preferenceMessage && <p className="examora-inline-message" role="status">{preferenceMessage}</p>}

      <div className="examora-profile-actions">
        <Button variant="primary" onClick={() => setSignOutOpen(true)}>Sign out</Button>
        <button
          className="examora-delete-account"
          type="button"
          onClick={openDelete}
        >
          Delete account
        </button>
      </div>

      {avatarPickerOpen && (
        <div
          className="examora-avatar-picker__backdrop"
          role="presentation"
          onClick={() => !savingAvatar && setAvatarPickerOpen(false)}
        >
          <div
            className="examora-avatar-picker"
            role="dialog"
            aria-modal="true"
            aria-labelledby="avatar-picker-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="examora-avatar-picker__header">
              <div>
                <h2 id="avatar-picker-title">Choose your <strong>avatar</strong></h2>
                <p>Pick whichever feels like you. You can change it any time.</p>
              </div>
              <button
                className="examora-avatar-picker__close"
                type="button"
                aria-label="Close avatar picker"
                disabled={savingAvatar}
                onClick={() => setAvatarPickerOpen(false)}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <div className="examora-avatar-picker__grid" role="radiogroup" aria-label="Avatar options">
              {AVATAR_OPTIONS.map((option) => {
                const selected = pendingAvatarId === option.id;
                return (
                  <button
                    key={option.id}
                    className={`examora-avatar-picker__option${selected ? " is-selected" : ""}`}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={option.label}
                    disabled={savingAvatar}
                    onClick={() => setPendingAvatarId(option.id)}
                  >
                    <img src={option.src} alt="" aria-hidden="true" />
                    <span>{option.label}</span>
                    {selected && (
                      <span className="examora-avatar-picker__check" aria-hidden="true">
                        <Check size={14} />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <Button
              variant="primary"
              loading={savingAvatar}
              disabled={pendingAvatarId === avatarId}
              onClick={handleSaveAvatar}
            >
              Save avatar
            </Button>
          </div>
        </div>
      )}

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
      {deleteOpen && (
        <div
          className="examora-avatar-picker__backdrop"
          role="presentation"
          onClick={() => !deleting && setDeleteOpen(false)}
        >
          <div
            className="examora-delete-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-account-title"
            onClick={(event) => event.stopPropagation()}
            style={{
              width: "min(440px, 100%)",
              boxSizing: "border-box",
              maxHeight: "calc(100dvh - 48px)",
              overflowY: "auto",
              background: "#ffffff",
              borderRadius: 24,
              padding: "24px 22px",
            }}
          >
            <h2 id="delete-account-title" style={{ margin: "0 0 10px", fontSize: 22, fontWeight: 400, letterSpacing: "-0.02em" }}>
              Delete your <strong>account</strong>?
            </h2>
            <p style={{ margin: "0 0 12px", fontSize: 14.5, lineHeight: 1.6, color: "var(--examora-ink-secondary, #55555c)" }}>
              This permanently deletes your exam plans, notifications, profile and
              sign-in. It cannot be undone. If you want a copy first, export your
              data above before continuing.
            </p>
            {hasGoogleProvider && !hasPasswordProvider && (
              <p style={{ margin: "0 0 12px", fontSize: 14.5, lineHeight: 1.6, color: "var(--examora-ink-secondary, #55555c)" }}>
                You'll be asked to confirm with Google before anything is deleted.
              </p>
            )}
            <div style={{ display: "grid", gap: 14 }}>
              <TextField
                label="Type DELETE to confirm"
                autoComplete="off"
                autoCapitalize="characters"
                placeholder="DELETE"
                value={deleteConfirmText}
                disabled={deleting}
                onChange={(event) => setDeleteConfirmText(event.target.value)}
              />
              {hasPasswordProvider && (
                <TextField
                  label="Your password"
                  type="password"
                  autoComplete="current-password"
                  placeholder="Confirm it's you"
                  value={deletePassword}
                  disabled={deleting}
                  onChange={(event) => setDeletePassword(event.target.value)}
                />
              )}
            </div>
            {deleteError && (
              <p role="alert" style={{ margin: "14px 0 0", fontSize: 14, lineHeight: 1.55 }}>
                {deleteError}
              </p>
            )}
            <div className="examora-sheet-actions">
              <Button
                variant="secondary"
                disabled={deleting}
                onClick={() => setDeleteOpen(false)}
                style={{ flex: "1 1 0", minWidth: 0 }}
              >
                Keep my account
              </Button>
              <Button
                variant="danger"
                loading={deleting}
                disabled={
                  deleteConfirmText !== "DELETE" ||
                  (hasPasswordProvider && !deletePassword)
                }
                onClick={handleDeleteAccount}
                style={{ flex: "1 1 0", minWidth: 0 }}
              >
                {deleting ? "Deleting…" : "Delete permanently"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </Screen>
  );
};

export default Profile;
