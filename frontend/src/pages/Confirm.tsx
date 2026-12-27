import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { doc, getDoc } from "firebase/firestore";
import { AlertCircle, ArrowLeft, Check, MapPin } from "lucide-react";
import Screen from "../components/Screen";
import clayBackpack from "../assets/brand/clay-backpack.webp";
import {
  Button,
  ErrorState,
  LoadingState,
  TextField,
} from "../components/design/DesignSystem";
import { auth, db } from "../services/firebase";
import { confirmExam } from "../services/exam";
import { normalizeDocuments } from "../utils/documents";

const STORED_ORIGIN_KEY = "examora_user_origin";
const STORED_LOCATION_PERMISSION_KEY = "examora_location_permission";

type FieldKey =
  | "exam_title"
  | "exam_date"
  | "exam_start_time"
  | "reporting_time"
  | "center_name"
  | "center_address"
  | "gate_details"
  | "required_documents"
  | "instructions";

interface FieldConfig {
  key: FieldKey;
  label: string;
  confidenceKey: string;
  hint?: string;
  multiline?: boolean;
}

const fieldConfig: FieldConfig[] = [
  { key: "exam_title", label: "Exam title", confidenceKey: "exam_title", multiline: true },
  { key: "exam_date", label: "Exam date", confidenceKey: "exam_date", hint: "DD-MM-YYYY" },
  { key: "exam_start_time", label: "Exam start time", confidenceKey: "exam_start_time" },
  { key: "reporting_time", label: "Reporting time", confidenceKey: "reporting_time" },
  { key: "center_name", label: "Centre name", confidenceKey: "center", multiline: true },
  { key: "center_address", label: "Centre address", confidenceKey: "center", multiline: true },
  { key: "gate_details", label: "Gate details", confidenceKey: "gate_details", multiline: true },
  { key: "required_documents", label: "Required documents", confidenceKey: "required_documents", hint: "Separate items with commas; write alternatives with or, e.g. Aadhaar Card or Driving License", multiline: true },
  { key: "instructions", label: "Exam-day instructions", confidenceKey: "extracted_instructions", hint: "Separate instructions with commas", multiline: true },
];

type FormValues = Record<FieldKey, string>;
type LocationStatus = "idle" | "requesting" | "shared" | "unavailable";

function asText(value: unknown): string {
  if (Array.isArray(value)) return value.map(asText).filter(Boolean).join(", ");
  return typeof value === "string" ? value : "";
}

function deriveFieldData(data: Record<string, unknown>): FormValues {
  const center = asText(data.center);
  const [centerName = "", ...addressParts] = center.split(",");
  return {
    exam_title: asText(data.exam_title),
    exam_date: asText(data.exam_date),
    exam_start_time: asText(data.exam_start_time),
    reporting_time: asText(data.reporting_time),
    center_name: asText(data.center_name) || centerName.trim(),
    center_address: asText(data.center_address) || addressParts.join(",").trim(),
    gate_details: asText(data.gate_details),
    required_documents: normalizeDocuments(data.required_documents).join(", "),
    instructions: asText(data.extracted_instructions || data.instructions),
  };
}

function getConfidenceMap(data: Record<string, unknown>): Record<string, unknown> {
  const confidence = data.confidence || data.confidence_scores;
  return confidence && typeof confidence === "object"
    ? confidence as Record<string, unknown>
    : {};
}

function getConfidenceValue(confidenceMap: Record<string, unknown>, key: string): number | null {
  const value = confidenceMap[key];
  if (typeof value === "number") return value <= 1 ? value * 100 : value;
  if (value === "high") return 95;
  if (value === "low") return 45;
  return null;
}

function toDisplayDate(iso: string): string {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : iso;
}

function toISODate(display: string): string {
  const match = display.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : display;
}

const Confirm: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [exam, setExam] = useState<Record<string, unknown> | null>(null);
  const [values, setValues] = useState<FormValues | null>(null);
  const [confidenceMap, setConfidenceMap] = useState<Record<string, unknown>>({});
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [locationStatus, setLocationStatus] = useState<LocationStatus>("idle");
  const [origin, setOrigin] = useState<string | null>(null);
  const [usingSavedLocation, setUsingSavedLocation] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const loadExam = useCallback(async () => {
    if (!id) {
      setLoadError("This exam link is incomplete.");
      setLoading(false);
      return;
    }

    setLoading(true);
    setLoadError("");
    try {
      const snapshot = await getDoc(doc(db, "exams", id));
      if (!snapshot.exists()) {
        setLoadError("This exam plan couldn't be found.");
        return;
      }

      const data = snapshot.data() as Record<string, unknown>;
      setExam(data);
      const derived = deriveFieldData(data);
      derived.exam_date = toDisplayDate(derived.exam_date);
      setValues(derived);
      setConfidenceMap(getConfidenceMap(data));
    } catch (cause) {
      console.error("Failed to load extracted exam details:", cause);
      setLoadError(cause instanceof Error
        ? cause.message
        : "We couldn't load the exam details. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void loadExam();
  }, [loadExam, reloadKey]);

  // Location granted at Permissions onboarding is reused silently —
  // never ask again on every Confirm screen.
  useEffect(() => {
    try {
      const savedOrigin = localStorage.getItem(STORED_ORIGIN_KEY);
      const savedPermission = localStorage.getItem(STORED_LOCATION_PERMISSION_KEY);
      if (savedOrigin && savedPermission === "granted") {
        setOrigin(savedOrigin);
        setLocationStatus("shared");
        setUsingSavedLocation(true);
      }
    } catch (cause) {
      console.warn("Saved location could not be read:", cause);
    }
  }, []);

  const handleFieldChange = (key: FieldKey, value: string) => {
    setValues((current) => current ? { ...current, [key]: value } : current);
  };

  const requestLocation = () => {
    if (!navigator.geolocation) {
      setLocationStatus("unavailable");
      setOrigin(null);
      return;
    }

    setLocationStatus("requesting");
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const coordinates = `${position.coords.latitude},${position.coords.longitude}`;
        setOrigin(coordinates);
        setLocationStatus("shared");
        setUsingSavedLocation(false);
        try {
          localStorage.setItem(STORED_ORIGIN_KEY, coordinates);
          localStorage.setItem(STORED_LOCATION_PERMISSION_KEY, "granted");
        } catch (cause) {
          console.warn("Saved location could not be stored:", cause);
        }
      },
      (positionError) => {
        setLocationStatus("unavailable");
        setOrigin(null);
        if (positionError.code === positionError.PERMISSION_DENIED) {
          try {
            localStorage.removeItem(STORED_ORIGIN_KEY);
            localStorage.setItem(STORED_LOCATION_PERMISSION_KEY, "denied");
          } catch (cause) {
            console.warn("Location preference could not be stored:", cause);
          }
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 300000 }
    );
  };

  const handleSubmit = async () => {
    if (!id || !values) return;
    const currentUser = auth.currentUser;
    if (!currentUser) {
      setError("Your session has ended. Sign in again to save this plan.");
      return;
    }
    setError("");
    setSubmitting(true);
    try {
      const toList = (value: string) =>
        value.split(",").map((item) => item.trim()).filter(Boolean);
      const {
        instructions,
        required_documents: requiredDocuments,
        ...scalarValues
      } = values;
      // No userId: the backend derives the owner from the ID token.
      const editedFields: Record<string, unknown> = {
        ...scalarValues,
        exam_title: values.exam_title.trim(),
        reporting_time: values.reporting_time.trim(),
        exam_start_time: values.exam_start_time.trim(),
        exam_date: toISODate(values.exam_date.trim()),
        required_documents: normalizeDocuments(toList(requiredDocuments)),
        extracted_instructions: toList(instructions),
        origin: locationStatus === "shared" ? origin : null,
        location_permission: locationStatus === "shared" && origin ? "granted" : "denied",
        location_shared: locationStatus === "shared" && Boolean(origin),
      };

      await confirmExam(id, editedFields);
      navigate(`/success/${id}`);
    } catch (cause) {
      console.error("Failed to save confirmed exam details:", cause);
      setError(cause instanceof Error
        ? cause.message
        : "We couldn't create your plan right now. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return <Screen><LoadingState message="Loading the exam details…" /></Screen>;
  }

  if (loadError || !exam || !values) {
    return (
      <Screen>
        <ErrorState
          title="Exam details aren't available"
          message={loadError || "We couldn't load this exam plan."}
          illustration={<img className="examora-clay examora-clay--empty" src={clayBackpack} alt="" aria-hidden="true" />}
          onRetry={() => setReloadKey((key) => key + 1)}
          retryLabel="Try again"
          secondaryAction={
            <Button variant="secondary" onClick={() => navigate("/home")}>
              Back to home
            </Button>
          }
        />
      </Screen>
    );
  }

  const lowConfidenceFields = fieldConfig.filter(({ confidenceKey }) => {
    const confidence = getConfidenceValue(confidenceMap, confidenceKey);
    return confidence !== null && confidence <= 90;
  });

  return (
    <Screen className="examora-confirm-page">
      <header className="examora-page-header">
        <Button
          variant="ghost"
          className="examora-back-button"
          onClick={() => navigate("/home")}
          aria-label="Back to home"
        >
          <ArrowLeft size={19} aria-hidden="true" />
          <span>Back</span>
        </Button>
        <span className="examora-upload-step">REVIEW DETAILS</span>
      </header>

      <section className="examora-confirm-intro">
        <p className="examora-eyebrow">CHECK BEFORE SAVING</p>
        <h1>Review your exam details</h1>
        <p>Correct anything that doesn't look right. Fields marked for a check had a lower reading confidence.</p>
      </section>

      {lowConfidenceFields.length > 0 && (
        <div className="examora-review-notice" role="status">
          <AlertCircle size={19} aria-hidden="true" />
          <p>{lowConfidenceFields.length} {lowConfidenceFields.length === 1 ? "field needs" : "fields need"} a closer look. You can edit any detail below.</p>
        </div>
      )}

      <section className="examora-confirm-fields" aria-label="Extracted exam details">
        {fieldConfig.map(({ key, label, confidenceKey, hint, multiline }) => {
          const confidence = getConfidenceValue(confidenceMap, confidenceKey);
          const needsReview = confidence !== null && confidence <= 90;
          return (
            <div
              className={`examora-confirm-field${needsReview ? " is-low-confidence" : ""}`}
              key={key}
            >
              {needsReview && (
                <span className="examora-confirm-field__flag">
                  <AlertCircle size={14} aria-hidden="true" />
                  Check this field
                </span>
              )}
              <TextField
                multiline={multiline}
                label={label}
                hint={needsReview
                  ? `${hint ? `${hint} · ` : ""}Please double-check this detail.`
                  : hint}
                value={values[key] || ""}
                onChange={(event) => handleFieldChange(key, event.target.value)}
                placeholder={key === "exam_date" ? "DD-MM-YYYY" : undefined}
              />
            </div>
          );
        })}
      </section>

      {usingSavedLocation && locationStatus === "shared" ? (
        <p className="examora-saved-location" role="status">
          <span className="examora-saved-location__check"><Check size={15} strokeWidth={3} aria-hidden="true" /></span>
          Using your saved location for the leaving-time plan
          <button type="button" className="examora-saved-location__change" onClick={requestLocation}>
            Change
          </button>
        </p>
      ) : (
      <section className="examora-location-option" aria-labelledby="location-heading">
        <span className="examora-location-option__icon"><MapPin size={20} aria-hidden="true" /></span>
        <div className="examora-location-option__copy">
          <h2 id="location-heading">Want a leaving-time plan?</h2>
          <p>Share your location once and we’ll estimate the journey to your exam centre. This is optional; you can still create your plan without it.</p>
          {locationStatus === "shared" && (
            <p className="examora-location-option__status">Location shared for this plan.</p>
          )}
          {locationStatus === "unavailable" && (
            <>
              <p className="examora-location-option__status">Location isn’t available. Your exam, checklist and reminders will still be set up.</p>
              {(values.reporting_time || values.gate_details) && (
                <p className="examora-location-option__status">
                  {values.reporting_time && `Reporting time: ${values.reporting_time}. `}
                  {values.gate_details && `Gate details: ${values.gate_details}`}
                </p>
              )}
              <button
                type="button"
                onClick={requestLocation}
                className="examora-location-option__button"
              >
                Try sharing again
              </button>
            </>
          )}
          {locationStatus !== "shared" && locationStatus !== "unavailable" && (
            <button
              type="button"
              onClick={requestLocation}
              disabled={locationStatus === "requesting"}
              className="examora-location-option__button"
            >
              {locationStatus === "requesting" ? "Requesting location…" : "Share my location"}
            </button>
          )}
        </div>
      </section>

      )}

      <div className="examora-confirm-action">
        <div className="examora-confirm-action__inner">
          {error && <p className="examora-inline-error" role="alert">{error}</p>}
          <Button onClick={handleSubmit} loading={submitting}>
            {submitting ? "Saving your plan…" : "Save exam plan"}
          </Button>
        </div>
      </div>
    </Screen>
  );
};

export default Confirm;
