import { useEffect, useRef, useState } from "react";
import type { User } from "firebase/auth";
import { useLocation, useNavigate } from "react-router-dom";
import {
  locationGranted,
  markPermissionsFlow,
  notificationGranted,
  pendingPermissionSteps,
  returnPathFromState,
} from "../utils/entryFlow";
import { Button } from "../components/design/DesignSystem";
import clayBell from "../assets/brand/clay-bell.webp";
import clayMap from "../assets/brand/clay-map.webp";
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
    image: clayBell,
    imageClass: "examora-clay examora-clay--bell",
    heading: <>A nudge at the <strong>right moment</strong></>,
    body: "Allow notifications and Examora will remind you about deadlines, when it's time to leave, and your document checklist the night before.",
    allowLabel: "Allow notifications",
    note: "No pressure — your exam plan still works if you skip.",
  },
  {
    image: clayMap,
    imageClass: "examora-clay examora-clay--map",
    heading: <>Know when to <strong>leave</strong></>,
    body: "With your location, Examora estimates travel time to your exam centre and recommends a departure time with room to spare.",
    allowLabel: "Allow location",
    note: "Without it, plans still work — you'll just set your own leaving time.",
  },
];

export default function Permissions() {
  // Only steps not already granted/decided are asked, once. Landing here
  // with nothing pending (already completed or dismissed) goes straight on.
  const [pendingSteps] = useState(pendingPermissionSteps);
  const [position, setPosition] = useState(0);
  const [requesting, setRequesting] = useState(false);
  const requestId = useRef(0);
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth() as { user: User | null };
  const returnTo = returnPathFromState(location.state);
  const index = pendingSteps[Math.min(position, pendingSteps.length - 1)] ?? 0;
  const step = steps[index];

  useEffect(() => {
    if (pendingSteps.length === 0) {
      markPermissionsFlow(user?.uid, "completed");
      navigate(returnTo, { replace: true });
    }
    // Run once on mount; user/returnTo are read for the redirect only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const advance = () => {
    if (position >= pendingSteps.length - 1) {
      markPermissionsFlow(user?.uid, "completed");
      navigate(returnTo, { replace: true });
    } else {
      setPosition((current) => current + 1);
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
      } else if (!locationGranted()) {
        // Never downgrade an already-granted location on a later skip/deny.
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
    if (index === 1) {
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
      if (currentRequestId === requestId.current && (granted || !notificationGranted())) {
        saveNotificationConsent(granted);
      }
    } catch (error) {
      console.warn("Notification permission could not be requested:", error);
      if (currentRequestId === requestId.current && !notificationGranted()) {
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
    // Dismissing is persisted, so this flow is not shown again.
    markPermissionsFlow(user?.uid, "dismissed");
    if (index === 0) {
      if (!notificationGranted()) saveNotificationConsent(false);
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
        <p className="examora-permissions__step" aria-label={`Step ${position + 1} of ${pendingSteps.length}`}>
          {position + 1} of {pendingSteps.length}
        </p>

        <img className={step.imageClass} src={step.image} alt="" aria-hidden="true" />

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
