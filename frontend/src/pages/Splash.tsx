import { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { BrandMark } from "../components/EntryIllustration";
import { useAuth } from "../contexts/AuthContext";
import { hasSeenOnboarding, markOnboardingSeen } from "../utils/entryFlow";
import "../styles/brand-screens.css";

// Brief brand splash while auth state resolves, then route by session:
// signed in -> home directly; signed out -> onboarding once, then login.
const MIN_SPLASH_MS = 900;

const Splash = () => {
  const navigate = useNavigate();
  const { user, loading } = useAuth() as { user: unknown; loading: boolean };
  const startedAt = useRef(Date.now());

  useEffect(() => {
    if (loading) return undefined;
    const wait = Math.max(0, MIN_SPLASH_MS - (Date.now() - startedAt.current));
    const timeout = window.setTimeout(() => {
      if (user) {
        markOnboardingSeen();
        navigate("/home", { replace: true });
      } else if (hasSeenOnboarding()) {
        navigate("/login", { replace: true });
      } else {
        navigate("/onboarding", { replace: true });
      }
    }, wait);
    return () => window.clearTimeout(timeout);
  }, [loading, user, navigate]);

  return (
    <main className="examora-splash">
      <div className="examora-splash__center">
        <BrandMark className="examora-brand-mark examora-brand-mark--splash" />
        <h1>Examora</h1>
        <p className="examora-splash__tagline">Your calm, clear exam-day plan.</p>
      </div>
      <div
        className="examora-splash__progress"
        role="progressbar"
        aria-label="Loading Examora"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={62}
      >
        <span className="examora-splash__progress-fill" />
      </div>
    </main>
  );
};

export default Splash;
