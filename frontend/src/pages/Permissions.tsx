import { useRef, useState } from "react";
import type { User } from "firebase/auth";
import { useNavigate } from "react-router-dom";
import { Button, ProgressIndicator } from "../components/design/DesignSystem";
import { EntryIllustration } from "../components/EntryIllustration";
import { useAuth } from "../contexts/AuthContext";
import {
  registerPushToken,
  saveNotificationConsent,
} from "../services/messaging";
import "../styles/brand-screens.css";

const STORED_ORIGIN_KEY = "examora_user_origin";
const STORED_LOCATION_PERMISSION_KEY = "examora_location_permission";

const steps = [
  {
    image: "ill-bell" as const,
    imageAlt: "Friendly reminder bell",
    heading: "A nudge at the right moment",
    body: "Allow notifications and Examora will remind you about deadlines, when it's time to leave, and your document checklist the night before.",
    allowLabel: "Allow notifications",
    note: "No pressure — your exam plan still works if you skip.",
    tint: "amber",
  },
  {
    image: "ill-pin" as const,
    imageAlt: "Location pin marking the exam centre on a dotted route",
    heading: "Know when to leave",
    body: "With your location, Examora estimates travel time to your exam centre and recommends a departure time with room to spare.",
    allowLabel: "Allow location",
    note: "Without it, plans still work — you'll just set your own leaving time.",
    tint: "peach",
  },
];

export default function Permissions() {
  const [index, setIndex] = useState(0);
  const [requesting, setRequesting] = useState(false);
  const requestId = useRef(0);
  const navigate = useNavigate();
  const { user } = useAuth() as { user: User | null };
  const step = steps[index];

  const advance = () => {
    if (index === steps.length - 1) {
      navigate("/home");
    } else {
      setIndex((current) => current + 1);
    }
  };

  const saveLocationResult = (position?: GeolocationPosition) => {
    try {
      if (position) {
        localStorage.setItem(
          STORED_ORIGIN_KEY,
          `${position.coords.latitude},${position.coords.longitude}`,
        );
        localStorage.setItem(STORED_LOCATION_PERMISSION_KEY, "granted");
      } else {
        localStorage.removeItem(STORED_ORIGIN_KEY);
        localStorage.setItem(STORED_LOCATION_PERMISSION_KEY, "denied");
      }
    } catch (error) {
      console.warn("Location permission choice could not be saved:", error);
    }
  };

  const finishLocationRequest = (
    currentRequestId: number,
    position?: GeolocationPosition,
  ) => {
    if (currentRequestId !== requestId.current) return;
    saveLocationResult(position);
    setRequesting(false);
    advance();
  };

  const requestLocation = () => {
    const currentRequestId = ++requestId.current;
    setRequesting(true);

    if (!navigator.geolocation) {
      finishLocationRequest(currentRequestId);
      return;
    }

    try {
      navigator.geolocation.getCurrentPosition(
        (position) => finishLocationRequest(currentRequestId, position),
        () => finishLocationRequest(currentRequestId),
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 300000 },
      );
    } catch (error) {
      console.warn("Location permission could not be requested:", error);
      finishLocationRequest(currentRequestId);
    }
  };

  const handleAllow = async () => {
    if (index === steps.length - 1) {
      requestLocation();
      return;
    }

    const currentRequestId = ++requestId.current;
    setRequesting(true);
    try {
      let granted = false;
      if (typeof Notification !== "undefined") {
        granted = await Notification.requestPermission() === "granted";
      }
      if (granted && user) await registerPushToken(user);
      if (currentRequestId === requestId.current) {
        saveNotificationConsent(granted);
      }
    } catch (error) {
      console.warn("Notification permission could not be requested:", error);
      if (currentRequestId === requestId.current) {
        saveNotificationConsent(false);
      }
    } finally {
      if (currentRequestId === requestId.current) {
        setRequesting(false);
        advance();
      }
    }
  };

  const handleMaybeLater = () => {
    requestId.current += 1;
    setRequesting(false);
    if (index === 0) {
      saveNotificationConsent(false);
    } else {
      saveLocationResult();
    }
    advance();
  };

  return (
    <main className="examora-entry-page">
      <section
        className="examora-entry-screen examora-permissions"
        aria-label="Permission preferences"
      >
        <ProgressIndicator
          currentStep={index + 1}
          totalSteps={steps.length}
          label="Permission setup"
        />

        <div
          className={`examora-permissions__illustration-panel examora-permissions__illustration-panel--${step.tint}`}
        >
          <EntryIllustration
            className="examora-permissions__illustration"
            name={step.image}
            label={step.imageAlt}
          />
        </div>

        <div className="examora-permissions__copy">
          <h1 className="examora-permissions__heading">{step.heading}</h1>
          <p className="examora-permissions__description">{step.body}</p>
        </div>

        <div className="examora-permissions__actions">
          <Button loading={requesting} onClick={handleAllow}>
            {requesting ? "One moment…" : step.allowLabel}
          </Button>
          <Button onClick={handleMaybeLater} variant="secondary">
            Maybe later
          </Button>
          <p className="examora-permissions__note">{step.note}</p>
        </div>
      </section>
    </main>
  );
}
