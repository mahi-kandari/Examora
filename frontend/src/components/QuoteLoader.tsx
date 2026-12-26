import { useEffect, useState, type ReactNode } from "react";
import examoraLogo from "../assets/brand/examora-logo-black.webp";

/* Personalised exam-day quote loader (Zomato-style): logo pulse,
   one rotating mixed-weight quote, progress dots beneath. */
const QUOTES: ReactNode[] = [
  <>Your admit card holds the plan. <strong>We just read it.</strong></>,
  <>Leave on time, <strong>arrive calm.</strong></>,
  <>Documents checked tonight, <strong>no panic tomorrow.</strong></>,
  <>The gate closes on time. <strong>So will you — inside.</strong></>,
  <>Reporting time, centre, documents — <strong>sorted.</strong></>,
];

interface QuoteLoaderProps {
  message?: string;
  showBrand?: boolean;
  fullScreen?: boolean;
}

export function QuoteLoader({
  message = "Loading Examora",
  showBrand = true,
  fullScreen = false,
}: QuoteLoaderProps) {
  const [quoteIndex, setQuoteIndex] = useState(
    () => Math.floor(Math.random() * QUOTES.length),
  );

  useEffect(() => {
    const interval = window.setInterval(
      () => setQuoteIndex((index) => (index + 1) % QUOTES.length),
      2500,
    );
    return () => window.clearInterval(interval);
  }, []);

  return (
    <div
      className={`examora-quote-loader${fullScreen ? " examora-quote-loader--fullscreen" : ""}`}
      role="status"
      aria-label={message}
    >
      {showBrand && (
        <img className="examora-quote-loader__mark" src={examoraLogo} alt="" />
      )}
      <p className="examora-quote-loader__quote" key={quoteIndex} aria-hidden="true">
        {QUOTES[quoteIndex]}
      </p>
      <span className="examora-quote-loader__dots" aria-hidden="true">
        <i /><i /><i />
      </span>
      <p className="examora-quote-loader__brand" aria-hidden="true">Examora</p>
    </div>
  );
}
