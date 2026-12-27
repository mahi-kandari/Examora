import {
  CalendarDays,
  CircleAlert,
  Check,
  Circle,
  ClipboardList,
  Eye,
  EyeOff,
  Flag,
  Home,
  ScanLine,
  Trash2,
  UserRound,
} from "lucide-react";
import {
  NavLink,
  useLocation,
} from "react-router-dom";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type TextareaHTMLAttributes,
} from "react";

import examoraLogo from "../../assets/brand/examora-logo-black.webp";
import { QuoteLoader } from "../QuoteLoader";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  loading?: boolean;
}

export function Button({
  variant = "primary",
  loading = false,
  disabled,
  className = "",
  children,
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      {...props}
      className={`examora-button examora-button--${variant}${className ? ` ${className}` : ""}`}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
    >
      {loading && (
        <span className="examora-button__spinner" aria-hidden="true" />
      )}
      {children}
    </button>
  );
}

export interface TextFieldProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "id" | "size" | "type"> {
  id?: string;
  label: string;
  hint?: string;
  error?: string;
  type?: "text" | "email" | "password" | "tel" | "search";
  /** Render an auto-growing wrapping textarea so long values stay fully readable. */
  multiline?: boolean;
}

export function TextField({
  id,
  label,
  hint,
  error,
  type = "text",
  multiline = false,
  className = "",
  "aria-describedby": describedBy,
  ...inputProps
}: TextFieldProps) {
  const generatedId = useId();
  const inputId = id || generatedId;
  const hintId = `${inputId}-hint`;
  const errorId = `${inputId}-error`;
  const [passwordVisible, setPasswordVisible] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fieldValue = typeof inputProps.value === "string" ? inputProps.value : "";
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [fieldValue, multiline]);
  const isPassword = type === "password";
  const describedByIds = [
    describedBy,
    hint ? hintId : undefined,
    error ? errorId : undefined,
  ].filter(Boolean).join(" ");

  return (
    <div className={`examora-field${className ? ` ${className}` : ""}`}>
      <label className="examora-field__label" htmlFor={inputId}>
        {label}
      </label>
      <div className="examora-field__control">
        {multiline ? (
          <textarea
            {...(inputProps as TextareaHTMLAttributes<HTMLTextAreaElement>)}
            ref={textareaRef}
            id={inputId}
            rows={1}
            className="examora-field__input examora-field__input--multiline"
            aria-invalid={error ? true : inputProps["aria-invalid"]}
            aria-describedby={describedByIds || undefined}
          />
        ) : (
        <input
          {...inputProps}
          id={inputId}
          className={`examora-field__input${isPassword ? " examora-field__input--password" : ""}`}
          type={isPassword && passwordVisible ? "text" : type}
          aria-invalid={error ? true : inputProps["aria-invalid"]}
          aria-describedby={describedByIds || undefined}
        />
        )}
        {isPassword && (
          <button
            className="examora-field__visibility"
            type="button"
            aria-label={passwordVisible ? "Hide password" : "Show password"}
            aria-pressed={passwordVisible}
            onClick={() => setPasswordVisible((visible) => !visible)}
          >
            {passwordVisible
              ? <EyeOff size={20} aria-hidden="true" />
              : <Eye size={20} aria-hidden="true" />}
          </button>
        )}
      </div>
      {hint && <p className="examora-field__hint" id={hintId}>{hint}</p>}
      {error && (
        <p className="examora-field__error" id={errorId} role="alert">
          <CircleAlert size={15} aria-hidden="true" />
          {error}
        </p>
      )}
    </div>
  );
}

export interface SegmentedOption<Value extends string = string> {
  value: Value;
  label: string;
}

export interface SegmentedSwitchProps<Value extends string = string> {
  label: string;
  options: SegmentedOption<Value>[];
  value: Value;
  onChange: (value: Value) => void;
  className?: string;
}

export function SegmentedSwitch<Value extends string>({
  label,
  options,
  value,
  onChange,
  className = "",
}: SegmentedSwitchProps<Value>) {
  const selectByOffset = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = (index + 1) % options.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = (index - 1 + options.length) % options.length;
    }

    if (nextIndex !== null) {
      event.preventDefault();
      onChange(options[nextIndex].value);
    }
  };

  return (
    <div
      className={`examora-segmented${className ? ` ${className}` : ""}`}
      role="radiogroup"
      aria-label={label}
    >
      {options.map((option, index) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            className={`examora-segmented__option${selected ? " is-selected" : ""}`}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => selectByOffset(event, index)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export type ExamStatus = "upcoming" | "completed" | "safe" | "tight" | "late";

export interface StatusLabelProps {
  status: ExamStatus;
  children: ReactNode;
}

export function StatusLabel({ status, children }: StatusLabelProps) {
  return (
    <span className={`examora-status examora-status--${status}`}>
      {children}
    </span>
  );
}

export interface ExamCardProps {
  title: string;
  dateLabel: string;
  dateDay?: string;
  dateMonth?: string;
  centre: string;
  detail?: string;
  status: ExamStatus;
  statusLabel: string;
  tone?: "lavender" | "pink" | "blue" | "mint" | "peach";
  onOpen?: () => void;
  onDelete?: () => void;
}

export function ExamCard({
  title,
  dateLabel,
  dateDay,
  dateMonth,
  centre,
  detail,
  status,
  statusLabel,
  tone = "lavender",
  onOpen,
  onDelete,
}: ExamCardProps) {
  return (
    <article className={`examora-exam-card${onDelete ? " examora-exam-card--deletable" : ""}`}>
      <div className={`examora-exam-card__date examora-exam-card__date--${tone}`} aria-label={dateLabel}>
        {dateDay && dateMonth ? (
          <>
            <strong>{dateDay}</strong>
            <span>{dateMonth}</span>
          </>
        ) : (
          <CalendarDays size={20} aria-hidden="true" />
        )}
      </div>
      <div className="examora-exam-card__main">
        {onOpen ? (
          <button
            className="examora-exam-card__open"
            type="button"
            onClick={onOpen}
            aria-label={`${title}, ${dateLabel}, ${centre}`}
          >
            <span className="examora-exam-card__title">{title}</span>
            <span className="examora-exam-card__centre">{centre}</span>
            {detail && <span className="examora-exam-card__detail">{detail}</span>}
          </button>
        ) : (
          <>
            <span className="examora-exam-card__title">{title}</span>
            <p className="examora-exam-card__centre">{centre}</p>
            {detail && <p className="examora-exam-card__detail">{detail}</p>}
          </>
        )}
      </div>
      <StatusLabel status={status}>{statusLabel}</StatusLabel>
      {onDelete && (
        <button
          className="examora-exam-card__delete"
          type="button"
          aria-label={`Delete ${title}`}
          onClick={onDelete}
        >
          <Trash2 size={18} aria-hidden="true" />
        </button>
      )}
    </article>
  );
}

/* Five equal slots, identical treatment: Home, Exams, Scan, Calendar,
   Profile. Scan is a regular item — no highlight, no circle, no raise.
   Labels render for the desktop top nav only; mobile is icon-only. */
const navigationItems = [
  { to: "/home", label: "Home", ariaLabel: "Home", icon: Home, exact: true },
  { to: "/exams", label: "Exams", ariaLabel: "Exams", icon: ClipboardList, exact: false },
  { to: "/upload", label: "Scan", ariaLabel: "Scan admit card", icon: ScanLine, exact: true },
  { to: "/calendar", label: "Calendar", ariaLabel: "Calendar", icon: CalendarDays, exact: true },
  { to: "/profile", label: "Profile", ariaLabel: "Profile", icon: UserRound, exact: true },
];

/* The nav remounts with each Screen, so the gliding circle remembers where it
   last settled (module scope survives route changes) and slides from there
   to the newly active item instead of jumping. */
let lastPillRect: { x: number; width: number; viewportWidth: number } | null =
  null;

export function BottomNavigation() {
  const location = useLocation();
  const listRef = useRef<HTMLUListElement | null>(null);
  const linkRefs = useRef(new Map<string, HTMLAnchorElement>());
  const [pill, setPill] = useState<{ x: number; width: number } | null>(null);
  const [gliding, setGliding] = useState(false);

  const isActive = (to: string, exact: boolean) =>
    exact
      ? location.pathname === to
      : location.pathname === to || location.pathname.startsWith(`${to}/`);

  const activeTo = navigationItems.find((item) =>
    isActive(item.to, item.exact),
  )?.to;

  /* Mobile: a fixed 48px white circle centred in the active slot.
     Desktop: the pill spans the labelled link. */
  const measurePill = (list: HTMLUListElement, link: HTMLAnchorElement) => {
    const listRect = list.getBoundingClientRect();
    const linkRect = link.getBoundingClientRect();
    if (window.innerWidth < 1024) {
      const size = 48;
      return {
        x: linkRect.left - listRect.left + linkRect.width / 2 - size / 2,
        width: size,
      };
    }
    return { x: linkRect.left - listRect.left, width: linkRect.width };
  };

  useLayoutEffect(() => {
    const list = listRef.current;
    const link = activeTo ? linkRefs.current.get(activeTo) : undefined;
    if (!list || !link) {
      setPill(null);
      return;
    }
    const target = measurePill(list, link);
    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const previous =
      !reducedMotion &&
      lastPillRect &&
      Math.abs(lastPillRect.viewportWidth - window.innerWidth) < 40 &&
      Math.abs(lastPillRect.x - target.x) > 2
        ? { x: lastPillRect.x, width: lastPillRect.width }
        : null;

    if (previous) {
      setGliding(false);
      setPill(previous);
      const frame = requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          setGliding(true);
          setPill(target);
        });
      });
      lastPillRect = { ...target, viewportWidth: window.innerWidth };
      return () => cancelAnimationFrame(frame);
    }

    setGliding(false);
    setPill(target);
    lastPillRect = { ...target, viewportWidth: window.innerWidth };
  }, [activeTo]);

  useEffect(() => {
    const onResize = () => {
      const list = listRef.current;
      const link = activeTo ? linkRefs.current.get(activeTo) : undefined;
      if (!list || !link) return;
      const target = measurePill(list, link);
      setGliding(false);
      setPill(target);
      lastPillRect = { ...target, viewportWidth: window.innerWidth };
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [activeTo]);

  const renderItem = ({ to, label, ariaLabel, icon: Icon, exact }: (typeof navigationItems)[number]) => {
    const active = isActive(to, exact);
    return (
      <li className="examora-bottom-nav__item" key={to}>
        <NavLink
          ref={(node) => {
            if (node) linkRefs.current.set(to, node);
            else linkRefs.current.delete(to);
          }}
          className={`examora-bottom-nav__link${active ? " is-active" : ""}`}
          to={to}
          end={exact}
          aria-label={ariaLabel}
          aria-current={active ? "page" : undefined}
        >
          <span className="examora-bottom-nav__icon">
            <Icon size={22} aria-hidden="true" />
          </span>
          <span className="examora-bottom-nav__label">{label}</span>
        </NavLink>
      </li>
    );
  };

  return (
    <nav className="examora-bottom-nav" aria-label="Main navigation">
      <NavLink className="examora-bottom-nav__brand" to="/home" aria-label="Examora home">
        <img src={examoraLogo} alt="" />
        <span>Examora</span>
      </NavLink>
      <ul className="examora-bottom-nav__list" ref={listRef}>
        {pill && (
          <span
            aria-hidden="true"
            className={`examora-bottom-nav__pill${gliding ? " is-gliding" : ""}`}
            style={{
              width: `${pill.width}px`,
              transform: `translate(${pill.x}px, -50%)`,
            }}
          />
        )}
        {navigationItems.map(renderItem)}
      </ul>
    </nav>
  );
}

export interface ProgressIndicatorProps {
  currentStep: number;
  totalSteps: number;
  label?: string;
  valueText?: string;
  indeterminate?: boolean;
}

export function ProgressIndicator({
  currentStep,
  totalSteps,
  label,
  valueText,
  indeterminate = false,
}: ProgressIndicatorProps) {
  const safeTotal = Math.max(0, totalSteps);
  const safeCurrent = Math.min(Math.max(currentStep, 0), safeTotal);
  const percentage = safeTotal ? (safeCurrent / safeTotal) * 100 : 0;

  return (
    <div
      className={`examora-progress${indeterminate ? " examora-progress--indeterminate" : ""}`}
      role="progressbar"
      aria-label={label || "Progress"}
      aria-valuemin={indeterminate ? undefined : 0}
      aria-valuemax={indeterminate ? undefined : safeTotal}
      aria-valuenow={indeterminate ? undefined : safeCurrent}
    >
      <div className="examora-progress__track" aria-hidden="true">
        <div
          className="examora-progress__value"
          style={indeterminate ? undefined : { width: `${percentage}%` }}
        />
      </div>
      <span>{valueText || `${safeCurrent} of ${safeTotal}`}</span>
    </div>
  );
}

export interface PaginationProps {
  currentPage: number;
  totalPages: number;
  onChange: (page: number) => void;
  label?: string;
}

export function Pagination({
  currentPage,
  totalPages,
  onChange,
  label = "Pages",
}: PaginationProps) {
  return (
    <nav className="examora-pagination" aria-label={label}>
      {Array.from({ length: Math.max(0, totalPages) }, (_, index) => {
        const page = index + 1;
        return (
          <button
            key={page}
            className="examora-pagination__dot"
            type="button"
            aria-label={`Go to ${label.toLowerCase()} ${page}`}
            aria-current={page === currentPage ? "step" : undefined}
            onClick={() => onChange(page)}
          />
        );
      })}
    </nav>
  );
}

export interface ToggleProps {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  description?: string;
  disabled?: boolean;
}

export function Toggle({
  label,
  checked,
  onChange,
  description,
  disabled = false,
}: ToggleProps) {
  const id = useId();
  const labelId = `${id}-label`;
  const descriptionId = `${id}-description`;

  return (
    <div className="examora-toggle-row">
      <div className="examora-toggle-row__copy">
        <span className="examora-toggle-row__label" id={labelId}>{label}</span>
        {description && (
          <p className="examora-toggle-row__description" id={descriptionId}>
            {description}
          </p>
        )}
      </div>
      <button
        className="examora-toggle"
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={labelId}
        aria-describedby={description ? descriptionId : undefined}
        disabled={disabled}
        onClick={() => onChange(!checked)}
      />
    </div>
  );
}

export interface ChecklistRowProps {
  label: string;
  detail?: string;
  state?: "checked" | "pending" | "warning";
}

export function ChecklistRow({
  label,
  detail,
  state = "checked",
}: ChecklistRowProps) {
  return (
    <li className="examora-checklist__row">
      <span className={`examora-checklist__mark examora-checklist__mark--${state}`} aria-hidden="true">
        {state === "checked"
          ? <Check size={14} strokeWidth={2.6} />
          : state === "warning"
            ? <Flag size={13} strokeWidth={2} />
            : <Circle size={12} strokeWidth={2} />}
      </span>
      <span>
        {label}
        {detail && <small className="examora-checklist__detail">{detail}</small>}
      </span>
    </li>
  );
}

export interface EmptyStateProps {
  title: ReactNode;
  message: string;
  illustration?: ReactNode;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({
  title,
  message,
  illustration,
  action,
  className = "",
}: EmptyStateProps) {
  const id = useId();

  return (
    <section
      className={`examora-state${className ? ` ${className}` : ""}`}
      aria-labelledby={`${id}-title`}
    >
      {illustration && <div className="examora-state__illustration">{illustration}</div>}
      <h2 className="examora-state__title" id={`${id}-title`}>{title}</h2>
      <p className="examora-state__message">{message}</p>
      {action && <div className="examora-state__action">{action}</div>}
    </section>
  );
}

export interface ErrorStateProps extends EmptyStateProps {
  onRetry?: () => void;
  retryLabel?: string;
  secondaryAction?: ReactNode;
}

export function ErrorState({
  title,
  message,
  illustration,
  action,
  className = "",
  onRetry,
  retryLabel = "Try again",
  secondaryAction,
}: ErrorStateProps) {
  const id = useId();

  return (
    <section
      className={`examora-state${className ? ` ${className}` : ""}`}
      role="alert"
      aria-labelledby={`${id}-title`}
    >
      {illustration && <div className="examora-state__illustration">{illustration}</div>}
      <h2 className="examora-state__title" id={`${id}-title`}>{title}</h2>
      <p className="examora-state__message">{message}</p>
      {(onRetry || action || secondaryAction) && (
        <div className="examora-state__action">
          {onRetry && <Button onClick={onRetry}>{retryLabel}</Button>}
          {action}
          {secondaryAction}
        </div>
      )}
    </section>
  );
}

export interface LoadingStateProps {
  message?: string;
  showBrand?: boolean;
}

export function LoadingState({
  message = "Loading your exam plans…",
  showBrand = true,
}: LoadingStateProps) {
  return <QuoteLoader message={message} showBrand={showBrand} />;
}

export interface ConfirmationDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmationDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = "Cancel",
  destructive = false,
  busy = false,
  onCancel,
  onConfirm,
}: ConfirmationDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const id = useId();
  const titleId = `${id}-title`;
  const descriptionId = `${id}-description`;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className="examora-dialog"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
    >
      <h2 className="examora-dialog__title" id={titleId}>{title}</h2>
      <p className="examora-dialog__description" id={descriptionId}>{description}</p>
      <div className="examora-dialog__actions">
        <Button variant="secondary" onClick={onCancel} disabled={busy}>{cancelLabel}</Button>
        <Button variant={destructive ? "danger" : "primary"} onClick={onConfirm} loading={busy}>
          {confirmLabel}
        </Button>
      </div>
    </dialog>
  );
}
