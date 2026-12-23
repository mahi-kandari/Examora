import { useMemo, useState } from "react";
import { Clock3, MapPin, RotateCcw, SlidersHorizontal } from "lucide-react";
import {
  assessArrival,
  formatMinutesToTime,
  getGateClosingTime,
  getSavedTravelDuration,
  getTrafficPoints,
  parseTimeToMinutes,
  type ExamScheduleSource,
  type TrafficPoint,
} from "../utils/examSchedule";
import { getExamCentre } from "../utils/examPresentation";

interface ChronosVisualizationProps {
  exam: ExamScheduleSource & {
    exam_title?: string | null;
    center_name?: string | null;
    center?: string | null;
    center_address?: string | null;
    traffic_data_source?: "live" | "estimated" | null;
  };
  countdown?: string;
}

interface Scenario {
  departureMinutes: number;
  travelMinutes: number;
  trafficBacked: boolean;
}

function nearestScenarioIndex(scenarios: Scenario[], target: number | null): number {
  if (!scenarios.length) return 0;
  if (target === null) return 0;
  return scenarios.reduce((bestIndex, scenario, index) => {
    const bestDistance = Math.abs(scenarios[bestIndex].departureMinutes - target);
    const distance = Math.abs(scenario.departureMinutes - target);
    return distance < bestDistance ? index : bestIndex;
  }, 0);
}

function buildFixedDurationScenarios(
  departure: number | null,
  duration: number | null,
  latestDeparture: number | null
): Scenario[] {
  if (departure === null || duration === null || latestDeparture === null || latestDeparture < departure) {
    return [];
  }

  const scenarios: Scenario[] = [];
  for (let time = departure; time < latestDeparture; time += 5) {
    scenarios.push({ departureMinutes: time, travelMinutes: duration, trafficBacked: false });
  }
  scenarios.push({ departureMinutes: latestDeparture, travelMinutes: duration, trafficBacked: false });
  return scenarios;
}

export function ChronosVisualization({ exam, countdown }: ChronosVisualizationProps) {
  const safeDepartureMinutes = parseTimeToMinutes(exam.safe_departure_time);
  const reportingMinutes = parseTimeToMinutes(exam.reporting_time);
  const gateClosingTime = getGateClosingTime(exam);
  const gateClosingMinutes = parseTimeToMinutes(gateClosingTime);
  const trafficPoints = useMemo(
    () => getTrafficPoints(exam.traffic_data),
    [exam.traffic_data]
  );
  const laterTrafficPoints = useMemo(
    () => safeDepartureMinutes === null
      ? trafficPoints
      : trafficPoints.filter((point) => point.departureMinutes >= safeDepartureMinutes),
    [trafficPoints, safeDepartureMinutes]
  );
  const scenarios = useMemo(() => {
    if (laterTrafficPoints.length > 0) {
      return laterTrafficPoints.map((point: TrafficPoint) => ({
        departureMinutes: point.departureMinutes,
        travelMinutes: point.travelMinutes,
        trafficBacked: true,
      }));
    }

    return buildFixedDurationScenarios(
      safeDepartureMinutes,
      getSavedTravelDuration(exam),
      gateClosingMinutes ?? reportingMinutes
    );
  }, [exam, laterTrafficPoints, safeDepartureMinutes, gateClosingMinutes, reportingMinutes]);

  const defaultIndex = useMemo(
    () => nearestScenarioIndex(scenarios, safeDepartureMinutes),
    [scenarios, safeDepartureMinutes]
  );
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const activeIndex = selectedIndex !== null && selectedIndex < scenarios.length
    ? selectedIndex
    : defaultIndex;
  const selected = scenarios[activeIndex];
  const arrivalMinutes = selected
    ? selected.departureMinutes + selected.travelMinutes
    : null;
  const assessment = arrivalMinutes === null
    ? null
    : assessArrival(arrivalMinutes, exam.reporting_time, gateClosingTime);
  const centre = getExamCentre(exam);
  const savedDuration = getSavedTravelDuration(exam);
  const fixedDurationSimulation = scenarios.length > 1
    && scenarios.every((scenario) => !scenario.trafficBacked);

  return (
    <section className="examora-travel-plan" aria-labelledby="travel-plan-heading">
      <header className="examora-travel-plan__header">
        <div>
          <p className="examora-eyebrow">GETTING THERE</p>
          <h2 id="travel-plan-heading">Your travel plan</h2>
        </div>
        {countdown && countdown !== "--:--:--" && (
          <span className="examora-travel-countdown">
            <Clock3 size={14} aria-hidden="true" />
            {countdown}
          </span>
        )}
      </header>

      <div className="examora-travel-recommendation">
        <div>
          <p className="examora-eyebrow">SUGGESTED DEPARTURE</p>
          <strong>{exam.safe_departure_time || "Not available"}</strong>
        </div>
        {exam.traffic_data_source && (
          <span className={`examora-data-source examora-data-source--${exam.traffic_data_source}`}>
            {exam.traffic_data_source === "live" ? "Live route data" : "Estimated data"}
          </span>
        )}
        {exam.predicted_arrival_time && (
          <p>Expected arrival <strong>{exam.predicted_arrival_time}</strong></p>
        )}
      </div>

      <div className="examora-route-label">
        <span><MapPin size={16} aria-hidden="true" />{centre}</span>
        {savedDuration !== null && <strong>{savedDuration} min travel time</strong>}
      </div>

      <div className="examora-milestones" aria-label="Exam timing details">
        <div>
          <span>Leave</span>
          <strong>{exam.safe_departure_time || "Not provided"}</strong>
        </div>
        <div>
          <span>Arrive</span>
          <strong>{exam.predicted_arrival_time || "Not provided"}</strong>
        </div>
        <div>
          <span>Reporting</span>
          <strong>{exam.reporting_time || "Not provided"}</strong>
        </div>
        <div>
          <span>Gate closes</span>
          <strong>{gateClosingTime || "Not provided"}</strong>
        </div>
      </div>

      {scenarios.length > 1 && selected && arrivalMinutes !== null && assessment && (
        <div className="examora-departure-simulation">
          <div className="examora-departure-simulation__heading">
            <h3><SlidersHorizontal size={17} aria-hidden="true" /> What if you leave later?</h3>
            {selected.departureMinutes !== safeDepartureMinutes && (
              <button
                type="button"
                onClick={() => setSelectedIndex(defaultIndex)}
                className="examora-reset-simulation"
              >
                <RotateCcw size={14} aria-hidden="true" /> Reset
              </button>
            )}
          </div>
          <label className="examora-simulation-range">
            <span className="examora-visually-hidden">Choose a departure time</span>
            <input
              type="range"
              min={0}
              max={scenarios.length - 1}
              step={1}
              value={activeIndex}
              onChange={(event) => setSelectedIndex(Number(event.target.value))}
            />
            <span className="examora-simulation-range__labels">
              <span>{formatMinutesToTime(scenarios[0].departureMinutes)}</span>
              <span>{formatMinutesToTime(scenarios[scenarios.length - 1].departureMinutes)}</span>
            </span>
          </label>
          <div className="examora-simulation-result">
            <div>
              <span>Departure</span>
              <strong>{formatMinutesToTime(selected.departureMinutes)}</strong>
            </div>
            <div>
              <span>Estimated arrival</span>
              <strong>{formatMinutesToTime(arrivalMinutes)}</strong>
            </div>
            <span className={`examora-arrival-status examora-arrival-status--${assessment.level}`}>
              {assessment.level === "safe" && assessment.bufferMinutes !== null
                ? `${assessment.bufferMinutes} min before reporting`
                : assessment.level === "tight" && assessment.bufferMinutes !== null
                  ? `${assessment.bufferMinutes} min reporting buffer`
                  : assessment.label}
            </span>
          </div>
          {fixedDurationSimulation && (
            <p className="examora-simulation-note">
              This comparison holds the saved travel duration constant; current traffic data isn't available.
            </p>
          )}
        </div>
      )}

      {scenarios.length <= 1 && (
        <p className="examora-travel-unavailable">
          Departure comparisons need more saved travel-time data. The available departure and reporting times are shown above.
        </p>
      )}
    </section>
  );
}

export default ChronosVisualization;
