import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { BrandMark } from "../components/EntryIllustration";
import "../styles/brand-screens.css";

const Splash = () => {
  const navigate = useNavigate();

  useEffect(() => {
    const timeout = window.setTimeout(() => navigate("/onboarding"), 1800);
    return () => window.clearTimeout(timeout);
  }, [navigate]);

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
