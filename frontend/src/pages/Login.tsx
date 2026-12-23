import React, { useState } from "react";
import { ArrowRight } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import examoraLogo from "../assets/examora-logo.png";
import "../styles/brand-screens.css";

type Mode = "signin" | "signup";

const Login: React.FC = () => {
  const [mode, setMode] = useState<Mode>("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [shake, setShake] = useState(false);
  const { loginWithEmail, signupWithEmail, loginWithGoogle } = useAuth() as {
    loginWithEmail: (email: string, password: string) => Promise<void>;
    signupWithEmail: (name: string, email: string, password: string) => Promise<void>;
    loginWithGoogle: () => Promise<void>;
  };
  const navigate = useNavigate();

  const triggerError = (message: string) => {
    setError(message);
    setShake(true);
    setTimeout(() => setShake(false), 400);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!email || !password || (mode === "signup" && !name)) {
      triggerError("Please fill in all fields to continue.");
      return;
    }

    setLoading(true);
    try {
      if (mode === "signin") await loginWithEmail(email, password);
      else await signupWithEmail(name, email, password);
      navigate("/permissions");
    } catch (err: any) {
      triggerError(err?.message || "Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleGoogle = async () => {
    setError(null);
    setLoading(true);
    try {
      await loginWithGoogle();
      navigate("/permissions");
    } catch (err: any) {
      triggerError(err?.message || "Google sign-in failed.");
    } finally {
      setLoading(false);
    }
  };

  const changeMode = (nextMode: Mode) => {
    setMode(nextMode);
    setError(null);
  };

  return (
    <main className={`examora-auth${shake ? " is-shaking" : ""}`}>
      <div className="examora-auth__glow examora-auth__glow--one" aria-hidden="true" />
      <div className="examora-auth__glow examora-auth__glow--two" aria-hidden="true" />

      <section className="examora-auth__content" aria-labelledby="auth-title">
        <header className="examora-auth__intro">
          <img className="examora-brand-mark" src={examoraLogo} alt="Examora logo" />
          <p className="examora-auth__eyebrow">YOUR EXAM DAY, IN ORDER</p>
          <h1 id="auth-title" className="examora-auth__title">
            {mode === "signin" ? "Welcome back." : "Start with a clear plan."}
          </h1>
          <p className="examora-auth__subtitle">
            {mode === "signin"
              ? "Your exam logistics, simplified."
              : "Keep every exam detail in one calm place."}
          </p>
        </header>

        <div className="examora-auth__switch" role="tablist" aria-label="Account access">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "signin"}
            className={mode === "signin" ? "is-selected" : ""}
            onClick={() => changeMode("signin")}
          >
            Sign in
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "signup"}
            className={mode === "signup" ? "is-selected" : ""}
            onClick={() => changeMode("signup")}
          >
            Create account
          </button>
        </div>

        <form className="examora-auth__form" onSubmit={handleSubmit} noValidate>
          {mode === "signup" && (
            <label className="examora-auth__field">
              <span>Full name</span>
              <input
                type="text"
                autoComplete="name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Your name"
              />
            </label>
          )}

          <label className="examora-auth__field">
            <span>Email address</span>
            <input
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
            />
          </label>

          <label className="examora-auth__field examora-auth__field--password">
            <span>Password</span>
            <input
              type={showPassword ? "text" : "password"}
              autoComplete={mode === "signin" ? "current-password" : "new-password"}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="At least 6 characters"
            />
            <button type="button" onClick={() => setShowPassword((visible) => !visible)}>
              {showPassword ? "Hide" : "Show"}
            </button>
          </label>

          {error && <p className="examora-auth__error" role="alert">{error}</p>}

          <button className="examora-auth__submit" type="submit" disabled={loading}>
            <span>{loading ? "Please wait…" : mode === "signin" ? "Sign in" : "Create account"}</span>
            {!loading && <ArrowRight aria-hidden="true" />}
          </button>
        </form>

        <div className="examora-auth__divider"><span>or</span></div>

        <button className="examora-auth__google" type="button" onClick={handleGoogle} disabled={loading}>
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 18 18">
            <path fill="#EA4335" d="M9 3.6c1.3 0 2.5.45 3.4 1.34l2.55-2.55C13.44.9 11.37 0 9 0 5.48 0 2.44 2.02.96 4.96l2.98 2.31C4.6 5.1 6.62 3.6 9 3.6Z" />
            <path fill="#4285F4" d="M17.64 9.2c0-.63-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.9c1.7-1.57 2.7-3.88 2.7-6.62Z" />
            <path fill="#FBBC05" d="M3.94 10.73A5.4 5.4 0 0 1 3.66 9c0-.6.1-1.19.28-1.73V4.99H.96A9 9 0 0 0 0 9c0 1.45.35 2.83.96 4.02l2.98-2.29Z" />
            <path fill="#34A853" d="M9 18c2.37 0 4.36-.78 5.82-2.12l-2.9-2.26c-.8.55-1.84.87-2.92.87-2.38 0-4.4-1.5-5.06-3.67L.96 13.02C2.44 15.98 5.48 18 9 18Z" />
          </svg>
          <span>Continue with Google</span>
        </button>

        <p className="examora-auth__legal">By continuing, you agree to our Terms and Privacy Policy.</p>
      </section>
    </main>
  );
};

export default Login;
