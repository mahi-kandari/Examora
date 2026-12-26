import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { BedDouble, Bus, Check, ClipboardCheck, Clock3, DoorClosed, Home, MapPin, RotateCcw, SlidersHorizontal, TrainFront, TriangleAlert, X } from "lucide-react";
import clayJourney from "../assets/brand/clay-journey.webp";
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
import {
  formatDistanceKm,
  longDistanceMessage,
  useTravelAssessment,
} from "../utils/travelDistance";
import { computeRouteDeparture, useRoutePlan } from "../utils/routePlan";

interface ChronosVisualizationProps {
  exam: ExamScheduleSource & {
    id?: string;
    exam_title?: string | null;
    center_lat?: number | null;
    center_lng?: number | null;
    lat?: number | null;
    lng?: number | null;
    origin?: string | null;
    long_distance?: boolean | null;
    distance_km?: number | null;
    center_name?: string | null;
    center?: string | null;
    center_address?: string | null;
    traffic_data_source?: "live" | "estimated" | null;
  };
  countdown?: string;
  completed?: boolean;
  examDate?: Date | null;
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

  // Step scales with range so a long-travel slider stays usable
  // (~25 stops max) without truncating away the suggested departure,
  // which must always be the first stop so Reset can return to it.
  const range = latestDeparture - departure;
  const step = range > 180 ? 15 : range > 120 ? 10 : 5;
  const scenarios: Scenario[] = [];
  for (let time = departure; time < latestDeparture; time += step) {
    scenarios.push({ departureMinutes: time, travelMinutes: duration, trafficBacked: false });
  }
  scenarios.push({ departureMinutes: latestDeparture, travelMinutes: duration, trafficBacked: false });
  return scenarios;
}

function splitTime(value?: string | null): { main: string; meridiem: string } {
  const clean = (value || "Not available").trim();
  const match = clean.match(/^(.*?)(\s*[AP]M)$/i);
  return match ? { main: match[1].trim(), meridiem: match[2].trim().toUpperCase() } : { main: clean, meridiem: "" };
}

export function ChronosVisualization({ exam, countdown, completed = false, examDate = null }: ChronosVisualizationProps) {
  const safeDepartureMinutes = parseTimeToMinutes(exam.safe_departure_time);
  const reportingMinutes = parseTimeToMinutes(exam.reporting_time);
  const gateClosingTime = getGateClosingTime(exam);
  const gateClosingMinutes = parseTimeToMinutes(gateClosingTime);
  const travel = useTravelAssessment(exam);
  const cachedRoute = useRoutePlan(exam.id, travel.origin, travel.destination);
  // Real route beats the saved estimate: a 9-minute drive must not be
  // planned as 35 minutes because an old estimate said so.
  const routePlan = travel.status === "long-distance"
    ? null
    : computeRouteDeparture(reportingMinutes, cachedRoute?.minutes);
  // REGRESSION GUARD (states matrix, upcoming exams):
  //   verified local | long-distance | checking | unverified/unknown |
  //   no-origin  -> departure hero + milestones + slider ALWAYS render
  //   (estimated values labelled as such); only long-distance swaps in
  //   the day-before plan and only completed swaps in the record view.
  // A slow/failed geocode must never hide the whole plan again.
  const fallbackTravelMinutes = getSavedTravelDuration(exam) ?? 30;
  const fallbackDepartureMinutes = safeDepartureMinutes
    ?? (reportingMinutes !== null
      ? reportingMinutes - fallbackTravelMinutes - 25
      : null);
  const effectiveDepartureMinutes = routePlan?.departureMinutes ?? fallbackDepartureMinutes;
  const trafficPoints = useMemo(
    () => getTrafficPoints(exam.traffic_data),
    [exam.traffic_data]
  );
  const laterTrafficPoints = useMemo(
    () => effectiveDepartureMinutes === null
      ? trafficPoints
      : trafficPoints.filter((point) => point.departureMinutes >= effectiveDepartureMinutes),
    [trafficPoints, effectiveDepartureMinutes]
  );
  const trafficAtDeparture = effectiveDepartureMinutes === null || !laterTrafficPoints.length
    ? null
    : laterTrafficPoints.reduce((best, point) =>
        Math.abs(point.departureMinutes - effectiveDepartureMinutes)
          < Math.abs(best.departureMinutes - effectiveDepartureMinutes) ? point : best,
      laterTrafficPoints[0]).travelMinutes;
  const scenarios = useMemo(() => {
    // Slider range is suggested departure -> reporting time, never gate
    // closing: leaving at reporting already arrives late, so extending
    // to gate closing wastes most of the track on impossible times and
    // the suitable zone ends in the first quarter. Capped at reporting,
    // comfortable/close/risky span the track (Ivy's case: 10:21-11:00,
    // zero buffer at 10:46, ~64% across). Gate closing is only a
    // fallback end when reporting time itself is unknown.
    const latestDeparture = reportingMinutes ?? gateClosingMinutes;
    if (routePlan) {
      // Slider base travel is the allowance-adjusted route time, so
      // every scenario agrees with the map and the hero.
      return buildFixedDurationScenarios(
        routePlan.departureMinutes,
        routePlan.travelMinutes,
        latestDeparture
      );
    }
    if (laterTrafficPoints.length > 0 && latestDeparture !== null) {
      const inRange = laterTrafficPoints.filter(
        (point: TrafficPoint) => point.departureMinutes <= latestDeparture
      );
      if (inRange.length > 0) {
        const trafficScenarios: Scenario[] = inRange.map((point: TrafficPoint) => ({
          departureMinutes: point.departureMinutes,
          travelMinutes: point.travelMinutes,
          trafficBacked: true,
        }));
        // Suggested departure is always an exact first stop (traffic
        // samples may start later), so Reset returns to it precisely.
        if (
          effectiveDepartureMinutes !== null
          && trafficScenarios[0].departureMinutes > effectiveDepartureMinutes
        ) {
          trafficScenarios.unshift({
            departureMinutes: effectiveDepartureMinutes,
            travelMinutes: trafficAtDeparture ?? trafficScenarios[0].travelMinutes,
            trafficBacked: true,
          });
        }
        // Reporting time is always the final stop, even when the last
        // traffic sample falls before it.
        const last = trafficScenarios[trafficScenarios.length - 1];
        if (last.departureMinutes < latestDeparture) {
          trafficScenarios.push({
            departureMinutes: latestDeparture,
            travelMinutes: last.travelMinutes,
            trafficBacked: true,
          });
        }
        if (trafficScenarios.length > 1) return trafficScenarios;
      }
    }

    return buildFixedDurationScenarios(
      effectiveDepartureMinutes,
      getSavedTravelDuration(exam) ?? fallbackTravelMinutes,
      latestDeparture
    );
  }, [exam, routePlan, laterTrafficPoints, effectiveDepartureMinutes, fallbackTravelMinutes, gateClosingMinutes, reportingMinutes, trafficAtDeparture]);

  const defaultIndex = useMemo(
    () => nearestScenarioIndex(scenarios, effectiveDepartureMinutes),
    [scenarios, effectiveDepartureMinutes]
  );
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  // When the real route lands (map below computes it), the slider
  // resets to the new suggested departure instead of a stale index.
  const routeDepartureKey = routePlan
    ? `${routePlan.departureMinutes}:${routePlan.travelMinutes}`
    : "";
  useEffect(() => {
    setSelectedIndex(null);
  }, [routeDepartureKey]);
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
  // ONE travel-minutes source for hero arrival, route label,
  // milestones and the slider's first stop. Before this, the label
  // read travel_minutes (30), the hero read predicted_arrival
  // (departure+30) and the slider read traffic_data (24) — three
  // numbers for one trip. Traffic sample nearest the suggested
  // departure wins over the stale saved duration.
  const canonicalTravelMinutes = routePlan?.travelMinutes
    ?? trafficAtDeparture
    ?? fallbackTravelMinutes;
  const effectiveArrivalMinutes = routePlan?.arrivalMinutes
    ?? (effectiveDepartureMinutes !== null && canonicalTravelMinutes !== null
      ? effectiveDepartureMinutes + canonicalTravelMinutes
      : parseTimeToMinutes(exam.predicted_arrival_time));
  const savedDuration = canonicalTravelMinutes;
  const fixedDurationSimulation = scenarios.length > 1
    && scenarios.every((scenario) => !scenario.trafficBacked);

  const departureTime = splitTime(
    effectiveDepartureMinutes === null
      ? exam.safe_departure_time
      : formatMinutesToTime(effectiveDepartureMinutes)
  );
  const now = new Date();
  const isExamToday = Boolean(examDate
    && examDate.getFullYear() === now.getFullYear()
    && examDate.getMonth() === now.getMonth()
    && examDate.getDate() === now.getDate());
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const milestoneDefs = [
    { key: "leave", label: "Leave home", detail: "Start your journey", time: effectiveDepartureMinutes === null ? exam.safe_departure_time : formatMinutesToTime(effectiveDepartureMinutes), minutes: effectiveDepartureMinutes, icon: Home, tone: "lavender" },
    { key: "arrive", label: "Arrive at centre", detail: centre, time: effectiveArrivalMinutes === null ? exam.predicted_arrival_time : formatMinutesToTime(effectiveArrivalMinutes), minutes: effectiveArrivalMinutes, icon: MapPin, tone: "pink" },
    { key: "reporting", label: "Reporting", detail: "Check in and settle", time: exam.reporting_time, minutes: reportingMinutes, icon: ClipboardCheck, tone: "blue" },
    { key: "gate", label: "Gate closes", detail: "Be inside before this", time: gateClosingTime, minutes: gateClosingMinutes, icon: DoorClosed, tone: "peach" },
  ];
  const nextMilestoneIndex = completed
    ? -1
    : milestoneDefs.findIndex((item) => !isExamToday || item.minutes === null || item.minutes > nowMinutes);
  const sliderPercent = scenarios.length > 1 ? (activeIndex / (scenarios.length - 1)) * 100 : 0;
  const buffer = assessment?.bufferMinutes ?? null;
  const bufferZone = buffer === null || buffer < 10 ? "risky" : buffer < 20 ? "close" : "comfortable";
  const bufferSegments = 12;
  // Zones match reporting reality: >=20 min spare is comfortable,
  // 10-19 close, under 10 risky. Full meter = 30 min buffer, so
  // 20 fills 8/12, 25 fills 10/12 and 30+ fills all 12; negative none.
  const filledSegments = buffer === null ? 0 : Math.max(0, Math.min(bufferSegments, Math.round((buffer / 30) * bufferSegments)));
  const verdict = bufferZone === "comfortable"
    ? "Comfortable. You've got room to breathe."
    : bufferZone === "close"
      ? "Cutting it close. One delay and it's tight."
      : "Too risky — the gate won't wait.";
  const VerdictIcon = bufferZone === "comfortable" ? Check : bufferZone === "close" ? TriangleAlert : X;
  // Tick marks every 15 minutes of elapsed range (not clock quarters, so
  // a 10:21 start ticks 10:36, 10:51...), endpoints always marked, but
  // labels only where they cannot collide: a label needs >=24% of the
  // track width from its neighbours (~76px at 390px viewport, wider
  // than an 11px "10:15 AM" label), for any range.
  const tickCandidates = scenarios.filter((scenario, index) =>
    index === 0
    || index === scenarios.length - 1
    || (scenario.departureMinutes - scenarios[0].departureMinutes) % 15 === 0);
  const labelledTickMinutes = new Set<number>();
  let lastLabelledPercent = -Infinity;
  tickCandidates.forEach((scenario, candidateIndex) => {
    const index = scenarios.indexOf(scenario);
    const percent = scenarios.length > 1 ? (index / (scenarios.length - 1)) * 100 : 0;
    const isEndpoint = candidateIndex === 0 || candidateIndex === tickCandidates.length - 1;
    if (isEndpoint || (percent - lastLabelledPercent >= 24 && 100 - percent >= 24)) {
      labelledTickMinutes.add(scenario.departureMinutes);
      lastLabelledPercent = percent;
    }
  });

  if (completed) {
    // Past exam: a calm record, never urgency. No "Time to leave!",
    // no suggested departure, no leave-later slider, no countdown.
    const recordMilestones = [
      ...(travel.status === "long-distance"
        ? [{ key: "travel", label: "Travel the day before", detail: travel.city ? `Flight or train to ${travel.city}` : "Flight or train to the centre city", time: "Day before", icon: TrainFront, tone: "lavender" }]
        : []),
      { key: "reporting", label: "Reporting", detail: centre, time: exam.reporting_time || "Not provided", icon: ClipboardCheck, tone: "blue" },
      { key: "gate", label: "Gate closes", detail: "Be inside before this", time: gateClosingTime || "Not provided", icon: DoorClosed, tone: "peach" },
    ];
    return (
      <section className="examora-travel-plan" aria-labelledby="travel-plan-heading">
        <header className="examora-travel-plan__header">
          <div>
            <p className="examora-eyebrow">EXAM RECORD</p>
            <h2 id="travel-plan-heading">Exam completed</h2>
          </div>
        </header>
        <img className="examora-journey-art" src={clayJourney} alt="" aria-hidden="true" />
        <p className="examora-simulation-note">
          {examDate
            ? `This exam was on ${examDate.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}`
            : "This exam is complete"}
          {exam.reporting_time ? `, reporting at ${exam.reporting_time}` : ""}.
          {travel.status === "long-distance" && travel.distanceKm !== null
            ? ` The centre was about ${formatDistanceKm(travel.distanceKm)} km away${travel.city ? ` in ${travel.city}` : ""}.`
            : ""}
        </p>
        <ol className="examora-journey-path" aria-label="Exam record">
          {recordMilestones.map((item) => {
            const Icon = item.icon;
            return (
              <li key={item.key} className={`examora-journey-step examora-journey-step--${item.tone} is-done`}>
                <span className="examora-journey-step__node" aria-hidden="true">
                  <Check size={20} strokeWidth={2.8} />
                </span>
                <span className="examora-journey-step__copy">
                  <strong>{item.label}</strong>
                  <small>{item.detail}</small>
                </span>
                <time className="examora-journey-step__time">{item.time}</time>
              </li>
            );
          })}
        </ol>
      </section>
    );
  }

  if (travel.status === "long-distance") {
    const longMilestones = [
      { key: "travel", label: "Travel the day before", detail: travel.city ? `Flight or train to ${travel.city}` : "Flight or train to the centre city", time: "Day before", icon: TrainFront, tone: "lavender" },
      { key: "stay", label: "Stay near the centre", detail: centre, time: "Night before", icon: BedDouble, tone: "pink" },
      { key: "reporting", label: "Reporting", detail: "Check in and settle", time: exam.reporting_time || "Not provided", icon: ClipboardCheck, tone: "blue" },
      { key: "gate", label: "Gate closes", detail: "Be inside before this", time: gateClosingTime || "Not provided", icon: DoorClosed, tone: "peach" },
    ];
    return (
      <section className="examora-travel-plan" aria-labelledby="travel-plan-heading">
        <header className="examora-travel-plan__header">
          <div>
            <p className="examora-eyebrow">GETTING THERE</p>
            <h2 id="travel-plan-heading">Your travel plan</h2>
          </div>
        </header>
        <img className="examora-journey-art" src={clayJourney} alt="" aria-hidden="true" />
        <div className="examora-travel-recommendation">
          <div>
            <p className="examora-eyebrow">LONG-DISTANCE CENTRE</p>
            <strong className="examora-departure-time" style={{ fontSize: "30px", lineHeight: 1.15 }}>
              <span>Travel the day before</span>
            </strong>
          </div>
          {travel.distanceKm !== null && (
            <span className="examora-data-source examora-data-source--estimated">
              {formatDistanceKm(travel.distanceKm)} km away
            </span>
          )}
          <p>{longDistanceMessage(travel)}</p>
          {exam.reporting_time && (
            <p>Reporting time <strong>{exam.reporting_time}</strong> on exam day.</p>
          )}
        </div>
        <div className="examora-route-label">
          <span><MapPin size={16} aria-hidden="true" />{centre}</span>
          {travel.distanceKm !== null && <strong>{formatDistanceKm(travel.distanceKm)} km away</strong>}
        </div>
        <ol className="examora-journey-path" aria-label="Long-distance exam journey">
          {longMilestones.map((item) => {
            const Icon = item.icon;
            return (
              <li key={item.key} className={`examora-journey-step examora-journey-step--${item.tone}`}>
                <span className="examora-journey-step__node" aria-hidden="true">
                  <Icon size={20} strokeWidth={2.2} />
                </span>
                <span className="examora-journey-step__copy">
                  <strong>{item.label}</strong>
                  <small>{item.detail}</small>
                </span>
                <time className="examora-journey-step__time">{item.time}</time>
              </li>
            );
          })}
        </ol>
      </section>
    );
  }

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

      <img
        className="examora-journey-art"
        src={clayJourney}
        alt=""
        aria-hidden="true"
      />

      <div className="examora-travel-recommendation">
        <div>
          <p className="examora-eyebrow">SUGGESTED DEPARTURE</p>
          <strong className="examora-departure-time">
            <span>{departureTime.main}</span>
            {departureTime.meridiem && <small>{departureTime.meridiem}</small>}
          </strong>
        </div>
        {routePlan ? (
          <span className="examora-data-source examora-data-source--live">
            Route-based
          </span>
        ) : travel.status !== "local" || travel.approxDestination ? (
          <span className="examora-data-source examora-data-source--estimated">
            Estimated data
          </span>
        ) : exam.traffic_data_source && (
          <span className={`examora-data-source examora-data-source--${exam.traffic_data_source}`}>
            {exam.traffic_data_source === "live" ? "Live route data" : "Estimated data"}
          </span>
        )}
        {effectiveArrivalMinutes !== null && (
          <p>Expected arrival <strong>{formatMinutesToTime(effectiveArrivalMinutes)}</strong></p>
        )}
        {routePlan && (
          <p>
            {routePlan.driveMinutes} min drive · plan allows {routePlan.travelMinutes} min
            travel + {routePlan.comfortBufferMinutes} min buffer before reporting.
          </p>
        )}
      </div>

      <div className="examora-route-label">
        <span><MapPin size={16} aria-hidden="true" />{centre}</span>
        {savedDuration !== null && <strong>{savedDuration} min travel time</strong>}
      </div>

      {travel.status === "checking" && (
        <p className="examora-simulation-note" role="status">
          Checking the distance to your centre — showing the estimated plan meanwhile. It updates automatically if the real route differs.
        </p>
      )}
      {travel.status === "unknown" && travel.origin && (
        <p className="examora-simulation-note">
          We couldn't verify the centre's exact location, so this leaving time is an estimate — open the address in Google Maps below to check the journey.
        </p>
      )}
      {travel.status === "unknown" && !travel.origin && (
        <p className="examora-simulation-note">
          Travel time is an unverified estimate — share your location from the centre section below so Examora can check the real distance.
        </p>
      )}
      {travel.status === "local" && travel.approxDestination && (
        <p className="examora-simulation-note">
          Centre located approximately (area pin, about {travel.distanceKm} km away) — leaving time includes buffer, but check the exact address in Google Maps below.
        </p>
      )}

      <ol className="examora-journey-path" aria-label="Exam journey milestones">
        {milestoneDefs.map((item, index) => {
          const Icon = item.icon;
          const isDone = completed || (isExamToday && item.minutes !== null && item.minutes <= nowMinutes);
          const isNext = index === nextMilestoneIndex;
          return (
            <li
              key={item.key}
              className={`examora-journey-step examora-journey-step--${item.tone}${isDone ? " is-done" : ""}${isNext ? " is-next" : ""}`}
              aria-current={isNext ? "step" : undefined}
            >
              <span className="examora-journey-step__node" aria-hidden="true">
                {isDone ? <Check size={20} strokeWidth={2.8} /> : <Icon size={20} strokeWidth={2.2} />}
              </span>
              <span className="examora-journey-step__copy">
                <strong>{item.label}</strong>
                <small>{item.detail}</small>
              </span>
              <time className="examora-journey-step__time">{item.time || "Not provided"}</time>
            </li>
          );
        })}
      </ol>

      {scenarios.length > 1 && selected && arrivalMinutes !== null && assessment && (
        <div className="examora-departure-simulation">
          <div className="examora-departure-simulation__heading">
            <h3><span className="examora-simulation-icon"><SlidersHorizontal size={18} aria-hidden="true" /></span> What if you leave later?</h3>
            {selected.departureMinutes !== effectiveDepartureMinutes && (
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
              style={{ "--examora-slider-fill": `${sliderPercent}%` } as CSSProperties}
              onChange={(event) => setSelectedIndex(Number(event.target.value))}
            />
            <span className="examora-simulation-ticks" aria-hidden="true">
              {tickCandidates.map((scenario) => {
                const index = scenarios.indexOf(scenario);
                const left = scenarios.length > 1 ? (index / (scenarios.length - 1)) * 100 : 0;
                const labelled = labelledTickMinutes.has(scenario.departureMinutes);
                return (
                  <span
                    key={scenario.departureMinutes}
                    className={labelled ? "is-labelled" : "is-mark"}
                    style={{ left: `${left}%` }}
                  >
                    {labelled ? formatMinutesToTime(scenario.departureMinutes) : null}
                  </span>
                );
              })}
            </span>
          </label>

          <div className="examora-mini-journey" aria-label={`Leave ${formatMinutesToTime(selected.departureMinutes)}, arrive ${formatMinutesToTime(arrivalMinutes)}`}>
            <div className="examora-mini-journey__stop">
              <strong>{formatMinutesToTime(selected.departureMinutes)}</strong>
              <span>Leave home</span>
            </div>
            <span className="examora-mini-journey__line" aria-hidden="true" />
            <span className="examora-mini-journey__node" aria-hidden="true"><Bus size={18} /></span>
            <span className="examora-mini-journey__line" aria-hidden="true" />
            <div className="examora-mini-journey__stop examora-mini-journey__stop--end">
              <strong>{formatMinutesToTime(arrivalMinutes)}</strong>
              <span>At the centre</span>
            </div>
          </div>

          <div className={`examora-buffer examora-buffer--${bufferZone}`}>
            <div className="examora-buffer__top">
              <p className="examora-buffer__number">
                <strong>{buffer === null ? "—" : Math.abs(buffer)}</strong>
                <span>min {buffer !== null && buffer < 0 ? "after reporting" : "before reporting"}</span>
              </p>
              <p key={bufferZone} className="examora-buffer__verdict">
                <span className="examora-buffer__icon" aria-hidden="true"><VerdictIcon size={16} strokeWidth={2.6} /></span>
                {buffer === null ? assessment.label : verdict}
              </p>
            </div>
            <div className="examora-buffer__meter" role="img" aria-label={buffer === null ? assessment.label : `${Math.abs(buffer)} minutes ${buffer < 0 ? "after" : "before"} reporting`}>
              {Array.from({ length: bufferSegments }, (_, index) => (
                <span key={index} className={index < filledSegments ? "is-filled" : ""} />
              ))}
            </div>
            <div className="examora-buffer__scale" aria-hidden="true">
              <span>Risky</span><span>Close</span><span>Comfortable</span>
            </div>
          </div>
          {fixedDurationSimulation && (
            <p className="examora-simulation-note">
              {routePlan
                ? `This comparison budgets ${routePlan.travelMinutes} min travel (${routePlan.driveMinutes} min drive + allowance) at every departure time.`
                : "This comparison holds the saved travel duration constant; current traffic data isn't available."}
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
