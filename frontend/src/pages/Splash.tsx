import React, { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import examoraLogo from "../assets/examora-logo.png";
import "../styles/brand-screens.css";

const Splash: React.FC = () => {
  const navigate = useNavigate();

  useEffect(() => {
    const timeout = window.setTimeout(() => navigate("/onboarding"), 1800);
    return () => window.clearTimeout(timeout);
  }, [navigate]);

  return (
    <main className="examora-splash">
      <div className="examora-splash__glow" aria-hidden="true" />
      <div className="examora-splash__center">
        <img className="examora-brand-mark examora-brand-mark--splash" src={examoraLogo} alt="Examora logo" />
        <p className="examora-splash__eyebrow">YOUR EXAM DAY, IN ORDER</p>
        <h1>Examora</h1>
        <p className="examora-splash__tagline">Your calm, clear exam-day plan.</p>
      </div>
      <div className="examora-splash__progress" role="status" aria-label="Loading Examora">
        <span />
      </div>
    </main>
  );
};

export default Splash;
