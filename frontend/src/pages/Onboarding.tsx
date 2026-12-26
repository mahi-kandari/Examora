import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import {
  hasSeenOnboarding,
  markOnboardingSeen,
  returnPathFromState,
} from "../utils/entryFlow";
import onboarding1 from "../assets/onboarding/onboarding-1.webp";
import onboarding2 from "../assets/onboarding/onboarding-2.webp";
import onboarding3 from "../assets/onboarding/onboarding-3.webp";
import "./Onboarding.css";

const slides: {
  headingLead: string;
  headingBold: string;
  headingTail?: string;
  body: string;
  image: string;
  imageAlt: string;
  buttonLabel: string;
}[] = [
  {
    headingLead: "Find the ",
    headingBold: "details",
    headingTail: " that matter.",
    body: "Reporting time, gate rules and required documents — organised straight from your admit card.",
    image: onboarding1,
    imageAlt: "A student reading their admit card at a desk",
    buttonLabel: "Next",
  },
  {
    headingLead: "Your ",
    headingBold: "exam day",
    headingTail: ", mapped out.",
    body: "One clear plan for when to leave, where to go and when to arrive.",
    image: onboarding2,
    imageAlt: "A student walking towards the exam centre at sunrise",
    buttonLabel: "Next",
  },
  {
    headingLead: "Nothing important ",
    headingBold: "left behind.",
    body: "A simple checklist and timely reminders for the things you need.",
    image: onboarding3,
    imageAlt: "A student packing their exam bag with a checklist",
    buttonLabel: "Get Started",
  },
];

export default function Onboarding() {
  const [index, setIndex] = useState(0);
  const navigate = useNavigate();
  const location = useLocation();
  const { user, loading } = useAuth() as { user: unknown; loading: boolean };
  const slide = slides[index];
  const returnTo = returnPathFromState(location.state);
  // Captured once on mount: finishing onboarding marks it seen, and that
  // must not trigger the already-seen redirect below mid-navigation.
  const [seenOnMount] = useState(hasSeenOnboarding);

  useEffect(() => {
    if (loading) return;
    if (user) {
      // Signed-in cold start goes straight home, never through here.
      markOnboardingSeen();
      navigate("/home", { replace: true });
    } else if (seenOnMount) {
      navigate("/login", { replace: true, state: { from: returnTo } });
    }
  }, [loading, user, seenOnMount, navigate, returnTo]);

  const finish = () => {
    markOnboardingSeen();
    navigate("/login", { replace: true, state: { from: returnTo } });
  };

  const continueFrom = () => {
    if (index === slides.length - 1) {
      finish();
      return;
    }
    setIndex((current) => current + 1);
  };

  if (loading || user || seenOnMount) return null;

  return (
    <main className="examora-onboarding-photo">
      <section
        className="examora-onboarding-photo__screen"
        aria-label="Examora onboarding"
      >
        <div className="examora-onboarding-photo__media" key={slide.image}>
          <img
            className="examora-onboarding-photo__image"
            src={slide.image}
            alt={slide.imageAlt}
          />
          <div className="examora-onboarding-photo__fade" aria-hidden="true" />
        </div>

        <div
          className="examora-onboarding-photo__progress"
          role="progressbar"
          aria-label={`Onboarding slide ${index + 1} of ${slides.length}`}
          aria-valuemin={1}
          aria-valuemax={slides.length}
          aria-valuenow={index + 1}
        >
          {slides.map((item, itemIndex) => (
            <button
              key={item.headingBold}
              type="button"
              className={
                itemIndex <= index
                  ? "examora-onboarding-photo__segment examora-onboarding-photo__segment--active"
                  : "examora-onboarding-photo__segment"
              }
              aria-label={`Go to slide ${itemIndex + 1}`}
              onClick={() => setIndex(itemIndex)}
            />
          ))}
        </div>

        <button
          className="examora-onboarding-photo__skip"
          onClick={finish}
          type="button"
        >
          Skip
        </button>

        <div className="examora-onboarding-photo__copy" key={slide.headingBold}>
          <h1 className="examora-onboarding-photo__heading">
            {slide.headingLead}
            <strong>{slide.headingBold}</strong>
            {slide.headingTail}
          </h1>
          <p className="examora-onboarding-photo__description">{slide.body}</p>
        </div>

        <footer className="examora-onboarding-photo__footer">
          <button
            className="examora-onboarding-photo__continue"
            onClick={continueFrom}
            type="button"
          >
            {slide.buttonLabel}
          </button>
        </footer>
      </section>
    </main>
  );
}
