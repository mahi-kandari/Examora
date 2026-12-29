import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  markOnboardingSeen,
  needsPermissions,
  returnPathFromState,
} from "../utils/entryFlow";
import { Button, SegmentedSwitch, TextField } from "../components/design/DesignSystem";
import { BrandMark } from "../components/EntryIllustration";
import { useAuth } from "../contexts/AuthContext";
import "../styles/brand-screens.css";

type Mode = "signin" | "create";
type FieldName = "name" | "email" | "password";
type LoadingAction = "submit" | "google" | "reset" | null;

interface AuthActions {
  loginWithEmail: (email: string, password: string) => Promise<unknown>;
  signupWithEmail: (name: string, email: string, password: string) => Promise<unknown>;
  loginWithGoogle: () => Promise<unknown>;
  resetPassword: (email: string) => Promise<unknown>;
}

interface FieldError {
  field: FieldName;
  message: string;
}

function isValidEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

function getErrorCode(error: unknown): string {
  if (
    error
    && typeof error === "object"
    && "code" in error
    && typeof error.code === "string"
  ) {
    return error.code;
  }
  return "";
}

const Login = () => {
  const [mode, setMode] = useState<Mode>("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [fieldError, setFieldError] = useState<FieldError | null>(null);
  const [formError, setFormError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [loadingAction, setLoadingAction] = useState<LoadingAction>(null);
  const { user, loading: authLoading, loginWithEmail, signupWithEmail, loginWithGoogle, resetPassword } =
    useAuth() as AuthActions & {
      user: { uid: string } | null;
      loading: boolean;
    };
  const navigate = useNavigate();
  const location = useLocation();
  const returnTo = returnPathFromState(location.state);
  const signingInRef = useRef(false);

  // Already signed in (e.g. cold start landing here): go straight to the
  // return-to page or home. The ref stops this racing the post-login
  // permissions step below.
  useEffect(() => {
    if (!authLoading && user && !signingInRef.current) {
      markOnboardingSeen();
      navigate(returnTo, { replace: true });
    }
  }, [authLoading, user, navigate, returnTo]);

  const continueAfterLogin = (credential: unknown) => {
    markOnboardingSeen();
    const uid = credential && typeof credential === "object" && "user" in credential
      ? (credential as { user?: { uid?: string } }).user?.uid
      : undefined;
    if (needsPermissions(uid ?? user?.uid)) {
      navigate("/permissions", { replace: true, state: { from: returnTo } });
    } else {
      navigate(returnTo, { replace: true });
    }
  };

  const nameError = fieldError?.field === "name"
    ? fieldError.message
    : submitAttempted && mode === "create" && !name.trim()
      ? "Enter your full name."
      : undefined;
  const emailError = fieldError?.field === "email"
    ? fieldError.message
    : submitAttempted && !isValidEmail(email)
      ? email.trim()
        ? "That email looks incomplete — check for a missing “.edu” or “.com”."
        : "Enter your email address."
      : undefined;
  const passwordError = fieldError?.field === "password"
    ? fieldError.message
    : submitAttempted && !password
      ? "Enter your password."
      : submitAttempted && mode === "create" && password.length < 8
        ? "Use at least 8 characters."
        : undefined;
  const loading = loadingAction !== null;

  const clearFeedback = () => {
    setFieldError(null);
    setFormError("");
    setSuccessMessage("");
  };

  const changeMode = (nextMode: Mode) => {
    setMode(nextMode);
    setSubmitAttempted(false);
    clearFeedback();
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitAttempted(true);
    clearFeedback();

    if (
      !isValidEmail(email)
      || !password
      || (mode === "create" && (!name.trim() || password.length < 8))
    ) {
      return;
    }

    setLoadingAction("submit");
    signingInRef.current = true;
    try {
      const credential = mode === "signin"
        ? await loginWithEmail(email.trim(), password)
        : await signupWithEmail(name.trim(), email.trim(), password);
      continueAfterLogin(credential);
    } catch (error) {
      signingInRef.current = false;
      const code = getErrorCode(error);
      if (code === "auth/invalid-email") {
        setFieldError({ field: "email", message: "That email looks incomplete — check for a missing “.edu” or “.com”." });
      } else if (code === "auth/email-already-in-use") {
        setFieldError({ field: "email", message: "An account already uses this email. Try signing in instead." });
      } else if (code === "auth/weak-password") {
        setFieldError({ field: "password", message: "Choose a stronger password with at least 8 characters." });
      } else if (
        code === "auth/invalid-credential"
        || code === "auth/wrong-password"
        || code === "auth/user-not-found"
      ) {
        setFieldError({ field: "password", message: "Incorrect password. Try again, or reset it below." });
        setFormError("We couldn't sign you in. Nothing is lost — your plans are saved to your account.");
      } else if (code === "auth/network-request-failed") {
        setFormError("We couldn't connect. Check your connection and try again.");
      } else {
        setFormError(mode === "signin"
          ? "We couldn't sign you in. Please check your details and try again."
          : "We couldn't create your account. Please try again.");
      }
    } finally {
      setLoadingAction(null);
    }
  };

  const handleGoogle = async () => {
    clearFeedback();
    setLoadingAction("google");
    signingInRef.current = true;

    // On iOS Safari / home-screen apps, cancelling the Google page can
    // leave signInWithPopup pending forever, so the button spun
    // infinitely. If the user leaves for Google and comes back while
    // the promise is still pending, stop the spinner and say so.
    let settled = false;
    let abandoned = false;
    let leftApp = false;
    let returnTimer: number | undefined;
    const cancelMessage =
      "Google sign-in was cancelled, so we couldn't sign you in. Tap Continue with Google to try again, or sign in with email below.";

    const stopWaiting = () => {
      if (settled || abandoned) return;
      abandoned = true;
      signingInRef.current = false;
      setLoadingAction(null);
      setFormError(cancelMessage);
    };
    const onHidden = () => { leftApp = true; };
    const onReturn = () => {
      if (!leftApp || settled || abandoned) return;
      window.clearTimeout(returnTimer);
      // Give Firebase a moment to deliver a real result first.
      returnTimer = window.setTimeout(stopWaiting, 1500);
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") onHidden();
      else onReturn();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", onHidden);
    window.addEventListener("focus", onReturn);
    window.addEventListener("pageshow", onReturn);
    const timeoutTimer = window.setTimeout(stopWaiting, 90000);

    try {
      const credential = await loginWithGoogle();
      settled = true;
      setFormError("");
      continueAfterLogin(credential);
    } catch (error) {
      settled = true;
      signingInRef.current = false;
      if (!abandoned) {
        const code = getErrorCode(error);
        if (
          code === "auth/popup-closed-by-user"
          || code === "auth/cancelled-popup-request"
          || code === "auth/user-cancelled"
        ) {
          setFormError(cancelMessage);
        } else if (code === "auth/popup-blocked") {
          setFormError("Your browser blocked the Google sign-in window. Allow pop-ups for Examora, or sign in with email below.");
        } else if (code === "auth/network-request-failed") {
          setFormError("We couldn't connect to Google. Check your connection and try again.");
        } else {
          setFormError("Google sign-in didn't finish. Please try again, or sign in with email below.");
        }
      }
    } finally {
      window.clearTimeout(returnTimer);
      window.clearTimeout(timeoutTimer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", onHidden);
      window.removeEventListener("focus", onReturn);
      window.removeEventListener("pageshow", onReturn);
      if (!abandoned) setLoadingAction(null);
    }
  };

  const handlePasswordReset = async () => {
    clearFeedback();
    if (!isValidEmail(email)) {
      setSubmitAttempted(true);
      setFieldError({
        field: "email",
        message: email.trim()
          ? "That email looks incomplete — check for a missing “.edu” or “.com”."
          : "Enter your email address first.",
      });
      return;
    }

    setLoadingAction("reset");
    try {
      await resetPassword(email.trim());
      setSuccessMessage("If an account exists for this email, you'll receive a reset link.");
    } catch (error) {
      if (getErrorCode(error) === "auth/user-not-found") {
        setSuccessMessage("If an account exists for this email, you'll receive a reset link.");
      } else {
        setFormError("We couldn't send a reset link. Please try again.");
      }
    } finally {
      setLoadingAction(null);
    }
  };

  return (
    <main className="examora-auth">
      <section className="examora-auth__content" aria-labelledby="auth-title">
        <header className="examora-auth__brand">
          <BrandMark className="examora-brand-mark" />
          <div>
            <p className="examora-auth__eyebrow">Examora</p>
            <p className="examora-auth__brand-line">Your calm, clear exam-day plan</p>
          </div>
        </header>

        <div className="examora-auth__intro">
          <h1 id="auth-title" className="examora-auth__title">
            {mode === "signin" ? <>Welcome <strong>back</strong></> : <>Create your <strong>account</strong></>}
          </h1>
          <p className="examora-auth__subtitle">
            {mode === "signin"
              ? "Sign in to see your exam plans and reminders."
              : "A minute now, a calmer exam morning later."}
          </p>
        </div>

        <SegmentedSwitch
          className="examora-auth__switch"
          label="Account mode"
          options={[
            { value: "signin", label: "Sign in" },
            { value: "create", label: "Create account" },
          ]}
          value={mode}
          onChange={changeMode}
        />

        <form className="examora-auth__form" onSubmit={handleSubmit} noValidate>
          {mode === "create" && (
            <TextField
              autoComplete="name"
              error={nameError}
              label="Full name"
              onChange={(event) => {
                setName(event.target.value);
                clearFeedback();
              }}
              placeholder="e.g. Mood Sharma"
              value={name}
            />
          )}

          <TextField
            autoComplete="email"
            error={emailError}
            label="Email"
            onChange={(event) => {
              setEmail(event.target.value);
              clearFeedback();
            }}
            placeholder="you@university.edu"
            type="email"
            value={email}
          />

          <TextField
            autoComplete={mode === "signin" ? "current-password" : "new-password"}
            error={passwordError}
            hint={mode === "create"
              ? "At least 8 characters. Something you'll remember on exam morning."
              : undefined}
            label="Password"
            onChange={(event) => {
              setPassword(event.target.value);
              clearFeedback();
            }}
            placeholder={mode === "create" ? "Choose a password" : "Your password"}
            type="password"
            value={password}
          />

          {mode === "signin" && (
            <Button
              className="examora-auth__forgot"
              disabled={loading}
              onClick={handlePasswordReset}
              variant="ghost"
            >
              Forgot password?
            </Button>
          )}

          {formError && (
            <div className="examora-auth__notice" role="alert">
              <strong>{formError}</strong>
            </div>
          )}
          {successMessage && (
            <p className="examora-auth__message" role="status">{successMessage}</p>
          )}

          <Button
            className="examora-auth__submit"
            disabled={loading && loadingAction !== "submit"}
            loading={loadingAction === "submit"}
            type="submit"
          >
            {loadingAction === "submit"
              ? mode === "signin" ? "Signing you in…" : "Creating your account…"
              : mode === "signin" ? "Sign in" : "Create account"}
          </Button>
        </form>

        <div className="examora-auth__divider"><span>or</span></div>

        <Button
          className="examora-auth__google"
          disabled={loading}
          loading={loadingAction === "google"}
          onClick={handleGoogle}
          variant="secondary"
        >
          <span className="examora-auth__google-mark" aria-hidden="true">G</span>
          Continue with Google
        </Button>

        <p className="examora-auth__legal">
          By continuing you agree to Examora&apos;s{" "}
          <Link to="/terms" style={{ color: "inherit", fontWeight: 600 }}>Terms</Link>{" "}
          and{" "}
          <Link to="/privacy" style={{ color: "inherit", fontWeight: 600 }}>Privacy Policy</Link>.
          Your admit cards stay yours — we only read what you upload.
        </p>
      </section>
    </main>
  );
};

export default Login;
