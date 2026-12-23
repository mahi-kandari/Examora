import { ArrowRight } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button, Pagination } from "../components/design/DesignSystem";
import {
  EntryIllustration,
  type EntryIllustrationName,
} from "../components/EntryIllustration";
import "./Onboarding.css";

const slides: {
  heading: string;
  body: string;
  image: EntryIllustrationName;
  imageAlt: string;
  tint: "amber" | "peach" | "orange";
  buttonLabel: string;
}[] = [
  {
    heading: "Find the details that matter.",
    body: "Reporting time, gate rules and required documents — organised straight from your admit card.",
    image: "ill-folder",
    imageAlt: "Smiling admit card in a folder with a clock, pin and checklist",
    tint: "amber",
    buttonLabel: "Continue",
  },
  {
    heading: "Your exam day, mapped out.",
    body: "One clear plan for when to leave, where to go and when to arrive.",
    image: "ill-bag",
    imageAlt: "Exam-day bag packed with pencils, a water bottle and a checklist",
    tint: "peach",
    buttonLabel: "Continue",
  },
  {
    heading: "Nothing important left behind.",
    body: "A simple checklist and timely reminders for the things you need.",
    image: "ill-checklist",
    imageAlt: "Checklist clipboard with a calendar and pencil cup",
    tint: "orange",
    buttonLabel: "Get started",
  },
];

export default function Onboarding() {
  const [index, setIndex] = useState(0);
  const navigate = useNavigate();
  const slide = slides[index];

  const continueFrom = () => {
    if (index === slides.length - 1) {
      navigate("/login");
      return;
    }
    setIndex((current) => current + 1);
  };

  return (
    <main className="examora-entry-page">
      <section
        className="examora-entry-screen examora-onboarding"
        aria-label="Examora onboarding"
      >
        <button
          className="examora-onboarding__skip"
          onClick={() => navigate("/login")}
          type="button"
        >
          Skip
        </button>

        <div className="examora-onboarding__copy" key={slide.heading}>
          <h1 className="examora-onboarding__heading">{slide.heading}</h1>
          <p className="examora-onboarding__description">{slide.body}</p>
        </div>

        <div
          className={`examora-onboarding__illustration-panel examora-onboarding__illustration-panel--${slide.tint}`}
        >
          <EntryIllustration
            className="examora-onboarding__illustration"
            name={slide.image}
            label={slide.imageAlt}
          />
        </div>

        <footer className="examora-onboarding__footer">
          <Pagination
            currentPage={index + 1}
            totalPages={slides.length}
            label="Onboarding slides"
            onChange={(page) => setIndex(page - 1)}
          />
          <Button className="examora-onboarding__continue" onClick={continueFrom}>
            <span>{slide.buttonLabel}</span>
            <ArrowRight size={18} aria-hidden="true" />
          </Button>
        </footer>
      </section>
    </main>
  );
}
