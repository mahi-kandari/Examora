import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import "./Onboarding.css";

import admitSparkles from "../assets/onboarding-illustrations/admit-sparkles.svg";
import admitFolderBack from "../assets/onboarding-illustrations/admit-folder-back.svg";
import admitCard from "../assets/onboarding-illustrations/admit-card.svg";
import admitReportingClock from "../assets/onboarding-illustrations/admit-reporting-clock.svg";
import admitVenuePin from "../assets/onboarding-illustrations/admit-venue-pin.svg";
import admitFolderFront from "../assets/onboarding-illustrations/admit-folder-front.svg";
import admitDocumentChecklist from "../assets/onboarding-illustrations/admit-document-checklist.svg";
import paginationDot from "../assets/onboarding-illustrations/pagination-dot.svg";
import studentLegs from "../assets/onboarding-illustrations/student-legs.svg";
import studentBody from "../assets/onboarding-illustrations/student-body.svg";
import studentHead from "../assets/onboarding-illustrations/student-head.svg";
import studentToteBack from "../assets/onboarding-illustrations/student-tote-back.svg";
import studentTwoPencils from "../assets/onboarding-illustrations/student-two-pencils.svg";
import studentWaterBottle from "../assets/onboarding-illustrations/student-water-bottle.svg";
import studentAdmitCard from "../assets/onboarding-illustrations/student-admit-card.svg";
import studentEraser from "../assets/onboarding-illustrations/student-eraser.svg";
import studentToteFront from "../assets/onboarding-illustrations/student-tote-front.svg";
import studentChecklist from "../assets/onboarding-illustrations/student-checklist.svg";
import studentWristwatch from "../assets/onboarding-illustrations/student-wristwatch.svg";
import studentCalmSparkles from "../assets/onboarding-illustrations/student-calm-sparkles.svg";
import kitLittleDecorations from "../assets/onboarding-illustrations/kit-little-decorations.svg";
import kitMascot from "../assets/onboarding-illustrations/kit-mascot.svg";
import kitClosedNotebook from "../assets/onboarding-illustrations/kit-closed-notebook.svg";
import kitFlashcards from "../assets/onboarding-illustrations/kit-flashcards.svg";
import kitAdmitCardFolder from "../assets/onboarding-illustrations/kit-admit-card-folder.svg";
import kitPencilCup from "../assets/onboarding-illustrations/kit-pencil-cup.svg";
import kitSmallCalendar from "../assets/onboarding-illustrations/kit-small-calendar.svg";

type ArtLayer = {
  src: string;
  name: string;
  bounds: React.CSSProperties;
  bleed: string;
};

const artBySlide: ArtLayer[][] = [
  [
    { src: admitSparkles, name: "Admit card sparkles", bounds: { top: "11.47%", right: "8.57%", bottom: "10.59%", left: "9.46%" }, bleed: "-0.55% -0.64% -0.55% 0" },
    { src: admitFolderBack, name: "Folder back", bounds: { top: "45.59%", right: "13.93%", bottom: "25.59%", left: "14.25%" }, bleed: "-2.09% -1.02% -2.09% -1.01%" },
    { src: admitCard, name: "Admit card", bounds: { top: "21.47%", right: "23.21%", bottom: "31.15%", left: "23.93%" }, bleed: "-1.27% -0.99%" },
    { src: admitReportingClock, name: "Reporting time clock", bounds: { top: "27%", right: "68.85%", bottom: "54.94%", left: "9.57%" }, bleed: "-3.33% -3.38%" },
    { src: admitVenuePin, name: "Exam venue pin", bounds: { top: "22.56%", right: "14.63%", bottom: "61.76%", left: "70.36%" }, bleed: "-3.84% -4.86%" },
    { src: admitFolderFront, name: "Folder front", bounds: { top: "57.9%", right: "14.88%", bottom: "15.88%", left: "16.67%" }, bleed: "-2.3% -1.06% -2.29%" },
    { src: admitDocumentChecklist, name: "Document checklist", bounds: { top: "50.85%", right: "12.5%", bottom: "22.35%", left: "62.14%" }, bleed: "-1.6% -2.47% -1.92% -2.46%" },
  ],
  [
    { src: studentLegs, name: "Student legs", bounds: { top: "60.29%", right: "57.86%", bottom: "10.29%", left: "13.53%" }, bleed: "-2.04% -2.55%" },
    { src: studentBody, name: "Student body", bounds: { top: "32.06%", right: "49.29%", bottom: "36.98%", left: "10.36%" }, bleed: "-1.67% -1.81% -1.94%" },
    { src: studentHead, name: "Student head", bounds: { top: "9.31%", right: "56.26%", bottom: "64.81%", left: "12.97%" }, bleed: "-2.32% -2.37%" },
    { src: studentToteBack, name: "Bag back", bounds: { top: "42.63%", right: "10.71%", bottom: "23.82%", left: "45%" }, bleed: "-5.12% -1.65% -1.79%" },
    { src: studentTwoPencils, name: "Pencils", bounds: { top: "36.76%", right: "42.14%", bottom: "41.47%", left: "44.29%" }, bleed: "-1.97% -3.84%" },
    { src: studentWaterBottle, name: "Water bottle", bounds: { top: "40%", right: "14.64%", bottom: "38.09%", left: "75%" }, bleed: "-2.2% -6.03% -2.35%" },
    { src: studentAdmitCard, name: "Personified admit card", bounds: { top: "46.47%", right: "23.21%", bottom: "37.35%", left: "53.93%" }, bleed: "-3.19% -2.28%" },
    { src: studentEraser, name: "Eraser", bounds: { top: "54.07%", right: "43.21%", bottom: "37.94%", left: "47.77%" }, bleed: "-5.37% -5.78% -5.38%" },
    { src: studentToteFront, name: "Bag front", bounds: { top: "59.41%", right: "11.07%", bottom: "13.75%", left: "45.36%" }, bleed: "-2.24% -1.67%" },
    { src: studentChecklist, name: "Completed checklist", bounds: { top: "67.06%", right: "17.14%", bottom: "20%", left: "70.71%" }, bleed: "-2.66% -4.29% -3.32%" },
    { src: studentWristwatch, name: "Wristwatch", bounds: { top: "67.65%", right: "45.36%", bottom: "20.39%", left: "46.07%" }, bleed: "-3.59% -6.81% -3.58%" },
    { src: studentCalmSparkles, name: "Calm sparkles", bounds: { top: "16.29%", right: "13.21%", bottom: "62.79%", left: "8.57%" }, bleed: "-1.81% -0.67% 0" },
  ],
  [
    { src: kitLittleDecorations, name: "Small decorations", bounds: { top: "14.41%", right: "11.79%", bottom: "17.35%", left: "10.71%" }, bleed: "-0.63% -0.67%" },
    { src: kitMascot, name: "Examora mascot", bounds: { top: "21.87%", right: "18.93%", bottom: "35.88%", left: "21.74%" }, bleed: "-1.3% -1.12%" },
    { src: kitClosedNotebook, name: "Notebook", bounds: { top: "75.59%", right: "16.07%", bottom: "10%", left: "15.71%" }, bleed: "-3.58% -0.92%" },
    { src: kitFlashcards, name: "Flashcards", bounds: { top: "55.25%", right: "53.93%", bottom: "26.47%", left: "22.44%" }, bleed: "-2.63% -2.47%" },
    { src: kitAdmitCardFolder, name: "Admit card folder", bounds: { top: "52.35%", right: "14.6%", bottom: "20.88%", left: "50.66%" }, bleed: "-1.93% -1.8%" },
    { src: kitPencilCup, name: "Pencil cup", bounds: { top: "46.18%", right: "67.86%", bottom: "24.41%", left: "14.29%" }, bleed: "-1.64% -3.27%" },
    { src: kitSmallCalendar, name: "Calendar", bounds: { top: "62.65%", right: "42.5%", bottom: "20.29%", left: "33.93%" }, bleed: "-2.82% -2.47%" },
  ],
];

const slides = [
  {
    heading: "Find the details\nthat matter.",
    body: "Reporting time, gate rules, required documents — pulled straight from your admit card.",
    imageAlt: "A smiling admit card with a clock, venue pin and document checklist",
    button: "Continue",
    background: "sunshine",
  },
  {
    heading: "Your exam day,\nmapped out.",
    body: "One clear plan for when to leave, where to go and when to arrive.",
    imageAlt: "A prepared student with an exam bag and supplies",
    button: "Continue",
    background: "peach",
  },
  {
    heading: "Nothing important\nleft behind.",
    body: "A simple checklist and timely reminders for the things you need.",
    imageAlt: "A cheerful mascot with an exam folder, notebook, flashcards and pencils",
    button: "Get started",
    background: "orange",
  },
];

const Onboarding: React.FC = () => {
  const [index, setIndex] = useState(0);
  const navigate = useNavigate();

  const skip = () => navigate("/login");
  const slide = slides[index];
  const continueFrom = (screenIndex: number) => {
    if (screenIndex === slides.length - 1) {
      navigate("/login");
    } else {
      setIndex(screenIndex + 1);
    }
  };

  return (
    <main className="examora-onboarding">
      <section className="examora-onboarding__layout" aria-label="Examora onboarding">
        <article
            key={slide.heading}
            className={`examora-onboarding__phone examora-onboarding__phone--${slide.background}`}
            aria-label={`Screen ${index + 1} of ${slides.length}: ${slide.heading.replace("\n", " ")}`}
            aria-current="step"
          >
            <div className="examora-onboarding__brand-row">
              <button className="examora-onboarding__skip" onClick={skip} type="button">
                Skip
              </button>
            </div>

            <h1 className="examora-onboarding__heading">{slide.heading}</h1>
            <p className="examora-onboarding__description">{slide.body}</p>

            <div className="examora-onboarding__art" role="img" aria-label={slide.imageAlt}>
              {artBySlide[index].map((layer) => (
                <span
                  className="examora-onboarding__art-layer"
                  key={layer.name}
                  style={layer.bounds}
                  aria-hidden="true"
                >
                  <span className="examora-onboarding__art-bleed" style={{ inset: layer.bleed }}>
                    <img src={layer.src} alt="" />
                  </span>
                </span>
              ))}
            </div>

            <div className="examora-onboarding__pagination" aria-label={`Screen ${index + 1} of ${slides.length}`}>
              {slides.map((dotSlide, dotIndex) => (
                <button
                  aria-label={`Go to screen ${dotIndex + 1}`}
                  aria-current={dotIndex === index ? "step" : undefined}
                  className={`examora-onboarding__dot${dotIndex === index ? " is-active" : ""}`}
                  key={dotSlide.heading}
                  onClick={() => setIndex(dotIndex)}
                  type="button"
                >
                  {dotIndex !== index && <img src={paginationDot} alt="" />}
                </button>
              ))}
            </div>

            <button
              className="examora-onboarding__cta"
              onClick={() => continueFrom(index)}
              type="button"
            >
              <span>{slide.button}</span>
              <ArrowRight aria-hidden="true" />
            </button>

        </article>
      </section>
    </main>
  );
};

export default Onboarding;
