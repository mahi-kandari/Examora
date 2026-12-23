import {
  CalendarDays,
  CircleAlert,
  Check,
  Circle,
  Eye,
  EyeOff,
  Flag,
  Home,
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
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import examoraLogo from "../../assets/examora-logo.png";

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
}

export function TextField({
  id,
  label,
  hint,
  error,
  type = "text",
  className = "",
  "aria-describedby": describedBy,
  ...inputProps
}: TextFieldProps) {
  const generatedId = useId();
  const inputId = id || generatedId;
  const hintId = `${inputId}-hint`;
  const errorId = `${inputId}-error`;
  const [passwordVisible, setPasswordVisible] = useState(false);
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
        <input
          {...inputProps}
          id={inputId}
          className={`examora-field__input${isPassword ? " examora-field__input--password" : ""}`}
          type={isPassword && passwordVisible ? "text" : type}
          aria-invalid={error ? true : inputProps["aria-invalid"]}
          aria-describedby={describedByIds || undefined}
        />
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
            className="examora-segmented__option"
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
  onOpen,
  onDelete,
}: ExamCardProps) {
  return (
    <article className={`examora-exam-card${onDelete ? " examora-exam-card--deletable" : ""}`}>
      <div className="examora-exam-card__date" aria-label={dateLabel}>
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

const navigationItems = [
  { to: "/home", label: "Home", icon: Home, exact: true },
  { to: "/exams", label: "Exams", icon: CalendarDays, exact: false },
  { to: "/profile", label: "Profile", icon: UserRound, exact: true },
];

export function BottomNavigation() {
  const location = useLocation();

  return (
    <nav className="examora-bottom-nav" aria-label="Main navigation">
      <NavLink className="examora-bottom-nav__brand" to="/home" aria-label="Examora home">
        <img src="/design-assets/illustrations/examora-logo.svg" alt="" />
        <span>Examora</span>
      </NavLink>
      <ul className="examora-bottom-nav__list">
        {navigationItems.map(({ to, label, icon: Icon, exact }) => {
          const active = exact
            ? location.pathname === to
            : location.pathname === to || location.pathname.startsWith(`${to}/`);
          return (
            <li className="examora-bottom-nav__item" key={to}>
              <NavLink
                className="examora-bottom-nav__link"
                to={to}
                end={exact}
                aria-current={active ? "page" : undefined}
              >
                <span className="examora-bottom-nav__icon">
                  <Icon size={20} aria-hidden="true" />
                </span>
                <span>{label}</span>
              </NavLink>
            </li>
          );
        })}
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
  title: string;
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
  return (
    <div className="examora-loading" role="status" aria-label={message}>
      {showBrand && <img className="examora-loading__mark" src={examoraLogo} alt="" />}
      <span className="examora-loading__spinner" aria-hidden="true" />
      <p className="examora-loading__message">{message}</p>
    </div>
  );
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
