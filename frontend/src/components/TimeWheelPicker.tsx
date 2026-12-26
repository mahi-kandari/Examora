import { useCallback, useEffect, useRef } from "react";

/**
 * Apple alarm-style scroll-wheel time picker.
 * Three snap-scrolling columns: hour (1–12), minute (00–59), AM/PM.
 * Touch, mouse wheel, click-to-select and arrow keys all work.
 */

export interface WheelTime {
  hour: number; // 1–12
  minute: number; // 0–59
  meridiem: "AM" | "PM";
}

export function formatWheelTime(value: WheelTime): string {
  return `${value.hour}:${String(value.minute).padStart(2, "0")} ${value.meridiem}`;
}

export function wheelTimeToMinutes(value: WheelTime): number {
  const hour24 = (value.hour % 12) + (value.meridiem === "PM" ? 12 : 0);
  return hour24 * 60 + value.minute;
}

export function minutesToWheelTime(totalMinutes: number): WheelTime {
  const wrapped = ((totalMinutes % 1440) + 1440) % 1440;
  const hour24 = Math.floor(wrapped / 60);
  return {
    hour: hour24 % 12 === 0 ? 12 : hour24 % 12,
    minute: wrapped % 60,
    meridiem: hour24 >= 12 ? "PM" : "AM",
  };
}

const ITEM_HEIGHT = 32;
const HOURS = Array.from({ length: 12 }, (_, index) => index + 1);
const MINUTES = Array.from({ length: 60 }, (_, index) => index);
const MERIDIEMS: Array<"AM" | "PM"> = ["AM", "PM"];

interface WheelColumnProps<T extends string | number> {
  label: string;
  options: T[];
  selectedIndex: number;
  format: (option: T) => string;
  onSelect: (index: number) => void;
}

function WheelColumn<T extends string | number>({
  label,
  options,
  selectedIndex,
  format,
  onSelect,
}: WheelColumnProps<T>) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const settleTimer = useRef<number | undefined>(undefined);
  const lastEmitted = useRef(selectedIndex);

  // Keep the wheel centred on the selected value when it changes from
  // outside (initial default, reset) without fighting the user's scroll.
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    if (lastEmitted.current === selectedIndex) return;
    lastEmitted.current = selectedIndex;
    scroller.scrollTo({ top: selectedIndex * ITEM_HEIGHT, behavior: "auto" });
  }, [selectedIndex]);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (scroller) scroller.scrollTop = selectedIndex * ITEM_HEIGHT;
    // Mount only: position the wheel on the initial value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleScroll = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    window.clearTimeout(settleTimer.current);
    settleTimer.current = window.setTimeout(() => {
      const index = Math.max(
        0,
        Math.min(options.length - 1, Math.round(scroller.scrollTop / ITEM_HEIGHT)),
      );
      if (index !== lastEmitted.current) {
        lastEmitted.current = index;
        onSelect(index);
      }
    }, 60);
  }, [onSelect, options.length]);

  const selectAndScroll = useCallback(
    (index: number) => {
      const clamped = Math.max(0, Math.min(options.length - 1, index));
      lastEmitted.current = clamped;
      scrollerRef.current?.scrollTo({
        top: clamped * ITEM_HEIGHT,
        behavior: "smooth",
      });
      onSelect(clamped);
    },
    [onSelect, options.length],
  );

  return (
    <div
      ref={scrollerRef}
      className="examora-wheel__column"
      role="listbox"
      aria-label={label}
      aria-activedescendant={`${label}-${selectedIndex}`}
      tabIndex={0}
      onScroll={handleScroll}
      onKeyDown={(event) => {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          selectAndScroll(selectedIndex + 1);
        } else if (event.key === "ArrowUp") {
          event.preventDefault();
          selectAndScroll(selectedIndex - 1);
        }
      }}
    >
      <div className="examora-wheel__spacer" aria-hidden="true" />
      {options.map((option, index) => (
        <button
          key={String(option)}
          id={`${label}-${index}`}
          type="button"
          role="option"
          aria-selected={index === selectedIndex}
          tabIndex={-1}
          className={`examora-wheel__item${index === selectedIndex ? " is-selected" : ""}`}
          onClick={() => selectAndScroll(index)}
        >
          {format(option)}
        </button>
      ))}
      <div className="examora-wheel__spacer" aria-hidden="true" />
    </div>
  );
}

interface TimeWheelPickerProps {
  value: WheelTime;
  onChange: (value: WheelTime) => void;
}

export default function TimeWheelPicker({ value, onChange }: TimeWheelPickerProps) {
  return (
    <div className="examora-wheel" aria-label={`Reminder time, ${formatWheelTime(value)}`}>
      <div className="examora-wheel__band" aria-hidden="true" />
      <WheelColumn
        label="Hour"
        options={HOURS}
        selectedIndex={value.hour - 1}
        format={(hour) => String(hour)}
        onSelect={(index) => onChange({ ...value, hour: HOURS[index] })}
      />
      <span className="examora-wheel__colon" aria-hidden="true">:</span>
      <WheelColumn
        label="Minute"
        options={MINUTES}
        selectedIndex={value.minute}
        format={(minute) => String(minute).padStart(2, "0")}
        onSelect={(index) => onChange({ ...value, minute: MINUTES[index] })}
      />
      <WheelColumn
        label="AM or PM"
        options={MERIDIEMS}
        selectedIndex={value.meridiem === "PM" ? 1 : 0}
        format={(meridiem) => meridiem}
        onSelect={(index) => onChange({ ...value, meridiem: MERIDIEMS[index] })}
      />
    </div>
  );
}
