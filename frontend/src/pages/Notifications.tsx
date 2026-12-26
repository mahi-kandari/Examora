import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  CalendarDays,
  Check,
  ChevronRight,
  Clock3,
  FileText,
} from "lucide-react";
import type { User } from "firebase/auth";
import Screen from "../components/Screen";
import clayBell from "../assets/brand/clay-bell.webp";
import {
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
} from "../components/design/DesignSystem";
import { useAuth } from "../contexts/AuthContext";
import {
  useUserNotifications,
  type AppNotification,
} from "../hooks/useUserNotifications";
import {
  markAllNotificationsRead,
  markNotificationRead,
} from "../services/notifications";

const TYPE_META: Record<string, { label: string; tone: string; icon: typeof Clock3 }> = {
  plan_ready: { label: "Plan ready", tone: "exams", icon: Check },
  heads_up: { label: "Heads-up", tone: "exams", icon: CalendarDays },
  night_before: { label: "Documents", tone: "documents", icon: FileText },
  morning_glance: { label: "Today's plan", tone: "departure", icon: Clock3 },
  departure: { label: "Departure", tone: "departure", icon: Clock3 },
  leave_now: { label: "Leave now", tone: "departure", icon: Clock3 },
  running_late: { label: "Travel delay", tone: "departure", icon: Clock3 },
  reporting_soon: { label: "Reporting soon", tone: "departure", icon: Clock3 },
  gate_closing: { label: "Gate closing", tone: "gate", icon: Clock3 },
  completed: { label: "Exam completed", tone: "exams", icon: Check },
  deadline: { label: "Deadline", tone: "deadlines", icon: CalendarDays },
  test: { label: "Test", tone: "exams", icon: Check },
};

const CATEGORY_FALLBACK: Record<string, { label: string; tone: string; icon: typeof Clock3 }> = {
  departure: { label: "Departure", tone: "departure", icon: Clock3 },
  documents: { label: "Documents", tone: "documents", icon: FileText },
  deadlines: { label: "Deadlines", tone: "deadlines", icon: CalendarDays },
  exams: { label: "Exam update", tone: "exams", icon: Check },
};

function metaFor(notification: AppNotification) {
  return TYPE_META[notification.type]
    || CATEGORY_FALLBACK[notification.category]
    || CATEGORY_FALLBACK.exams;
}

function isSameDay(first: Date, second: Date) {
  return first.getFullYear() === second.getFullYear()
    && first.getMonth() === second.getMonth()
    && first.getDate() === second.getDate();
}

function formatTime(date: Date) {
  const hour = date.getHours() % 12 || 12;
  const minute = String(date.getMinutes()).padStart(2, "0");
  return `${hour}:${minute} ${date.getHours() >= 12 ? "PM" : "AM"}`;
}

function formatShortDate(date: Date) {
  return date.toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

function formatWhen(notification: AppNotification, today: boolean) {
  if (!notification.createdAtMs) return "";
  const date = new Date(notification.createdAtMs);
  if (today) return formatTime(date);
  return `${formatShortDate(date)} · ${formatTime(date)}`;
}

function NotificationsHeader({
  unreadCount,
  onBack,
}: {
  unreadCount: number | null;
  onBack: () => void;
}) {
  return (
    <header className="examora-appbar">
      <button
        className="examora-icon-btn"
        type="button"
        aria-label="Back"
        onClick={onBack}
      >
        <ArrowLeft size={19} aria-hidden="true" />
      </button>
      <h1>Notifications</h1>
      {unreadCount !== null && (
        unreadCount > 0 ? (
          <span className="examora-pill examora-pill--upcoming">{unreadCount} new</span>
        ) : (
          <span className="examora-pill examora-pill--done">All read</span>
        )
      )}
    </header>
  );
}

export default function Notifications() {
  const { user } = useAuth() as { user: User | null };
  const navigate = useNavigate();
  const { notifications, setNotifications, loading, error, retry } =
    useUserNotifications(user?.uid);
  const [actionError, setActionError] = useState<string | null>(null);

  const todayLabel = useMemo(() => {
    const now = new Date();
    return `Today · ${now.toLocaleDateString("en-IN", {
      weekday: "short",
      day: "numeric",
      month: "short",
    })}`;
  }, []);

  const { today, earlier, unreadCount } = useMemo(() => {
    const now = new Date();
    const todayItems: AppNotification[] = [];
    const earlierItems: AppNotification[] = [];
    for (const item of notifications) {
      const created = item.createdAtMs ? new Date(item.createdAtMs) : null;
      if (created && isSameDay(created, now)) todayItems.push(item);
      else earlierItems.push(item);
    }
    return {
      today: todayItems,
      earlier: earlierItems,
      unreadCount: notifications.filter((item) => !item.read).length,
    };
  }, [notifications]);

  const goBack = () => {
    if (window.history.length > 1) navigate(-1);
    else navigate("/home");
  };

  const handleOpen = async (notification: AppNotification) => {
    setActionError(null);
    if (!notification.read && user?.uid) {
      setNotifications((current) =>
        current.map((item) =>
          item.id === notification.id ? { ...item, read: true } : item
        )
      );
      try {
        await markNotificationRead(user.uid, notification.id);
      } catch (cause) {
        console.error("Failed to mark notification read:", cause);
      }
    }
    if (notification.examId) {
      navigate(`/exams/${notification.examId}`);
    }
  };

  const handleMarkAllRead = async () => {
    if (!user?.uid || unreadCount === 0) return;
    setActionError(null);
    const previous = notifications;
    setNotifications((current) =>
      current.map((item) => ({ ...item, read: true }))
    );
    try {
      await markAllNotificationsRead(user.uid, previous);
    } catch (cause) {
      console.error("Failed to mark all notifications read:", cause);
      setNotifications(previous);
      setActionError("We couldn't mark those as read. Please try again.");
    }
  };

  if (loading) {
    return (
      <Screen withNav>
        <NotificationsHeader unreadCount={null} onBack={goBack} />
        <LoadingState message="Loading your notifications…" showBrand={false} />
      </Screen>
    );
  }

  if (error) {
    return (
      <Screen withNav>
        <NotificationsHeader unreadCount={null} onBack={goBack} />
        <ErrorState
          title="Your notifications haven't loaded"
          message={error}
          onRetry={retry}
          retryLabel="Try again"
          illustration={<img className="examora-clay examora-clay--notifications" src={clayBell} alt="" aria-hidden="true" />}
        />
      </Screen>
    );
  }

  if (notifications.length === 0) {
    return (
      <Screen withNav>
        <NotificationsHeader unreadCount={null} onBack={goBack} />
        <EmptyState
          className="examora-notifications-empty"
          title={<>All <strong>quiet</strong> here</>}
          message="When Examora nudges you about documents, departure or a deadline, it'll show up here — with the exam, place and time named."
          illustration={<img className="examora-clay examora-clay--notifications" src={clayBell} alt="" aria-hidden="true" />}
          action={<Button onClick={() => navigate("/exams")}>View your exams</Button>}
        />
      </Screen>
    );
  }

  const renderRows = (items: AppNotification[], showDate: boolean) => (
    <div className="examora-notifications-list">
      {items.map((notification) => {
        const meta = metaFor(notification);
        const Icon = meta.icon;
        const when = formatWhen(notification, !showDate);
        return (
          <button
            key={notification.id}
            className={`examora-centre-row${notification.read ? "" : " examora-centre-row--unread"}`}
            type="button"
            onClick={() => handleOpen(notification)}
          >
            <span className={`examora-cat-ic examora-cat-ic--${meta.tone}`} aria-hidden="true">
              <Icon size={20} />
            </span>
            <span className="examora-centre-row__grow">
              <span className="examora-centre-row__title">{notification.title}</span>
              <span className="examora-centre-row__body">{notification.body}</span>
              <span className="examora-centre-row__when">
                {when ? `${when} · ` : ""}{meta.label}
              </span>
            </span>
            <span className="examora-centre-row__dot" aria-label={notification.read ? undefined : "Unread"} />
            <ChevronRight className="examora-centre-row__chev" size={17} aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );

  return (
    <Screen withNav className="examora-notifications-page">
      <NotificationsHeader unreadCount={unreadCount} onBack={goBack} />

      <div className="examora-notifications-toolbar">
        <button
          className="examora-notifications-mark-all"
          type="button"
          onClick={handleMarkAllRead}
          disabled={unreadCount === 0}
        >
          Mark all read
        </button>
      </div>

      {actionError && <p className="examora-inline-message" role="status">{actionError}</p>}

      {today.length > 0 && (
        <>
          <h2 className="examora-notifications-group">{todayLabel}</h2>
          {renderRows(today, false)}
        </>
      )}
      {earlier.length > 0 && (
        <>
          <h2 className="examora-notifications-group">Earlier</h2>
          {renderRows(earlier, true)}
        </>
      )}

      <p className="examora-notifications-note">
        Tapping a notification opens the exam plan it belongs to — and marks it read.
      </p>
    </Screen>
  );
}
