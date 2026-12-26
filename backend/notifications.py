"""Firebase Cloud Messaging (FCM) helper.

Sends web push notifications via the Firebase Admin SDK to the user's
single device token (``users/{uid}.notificationToken``).

The Admin app is initialised in main.py; importing it here reuses that same
credential, so this module has no side effects on import.
"""

import logging

from firebase_admin import messaging

logger = logging.getLogger(__name__)

# FCM error codes that mean "this token will never work again" (as opposed
# to a transient network/quota failure, where the token must be kept).
_DEAD_TOKEN_CODES = {
    "messaging/registration-token-not-registered",
    "messaging/invalid-registration-token",
    "messaging/sender-id-mismatch",
}


def _is_dead_token_error(exc: Exception) -> bool:
    """True when FCM says the token itself is gone/invalid, not a retryable error."""
    if isinstance(exc, messaging.UnregisteredError):
        return True
    sender_mismatch = getattr(messaging, "SenderIdMismatchError", None)
    if sender_mismatch is not None and isinstance(exc, sender_mismatch):
        return True
    code = str(getattr(exc, "code", "") or "")
    if code in _DEAD_TOKEN_CODES:
        return True
    # Some SDK paths surface the code only inside the message text. Only
    # treat it as dead when it names the registration token specifically;
    # a generic invalid-argument (bad payload) must not prune a live token.
    text = f"{code} {exc}".lower()
    return (
        "registration-token-not-registered" in text
        or "invalid-registration-token" in text
        or "not a valid fcm registration token" in text
    )


def _send_one(token: str, title: str, body: str, data: dict | None) -> str:
    """Send to one token. Returns 'sent', 'dead' (prune it) or 'failed' (keep it)."""
    # FCM data payload values must all be strings.
    string_data = {str(k): str(v) for k, v in (data or {}).items()}

    # Present the two actions from the design pack where the platform supports
    # notification actions. Tapping the notification itself opens the plan.
    actions = []
    if string_data.get("url") or string_data.get("examId"):
        actions.append(
            messaging.WebpushNotificationAction(
                action="view-plan",
                title="View plan",
            )
        )
    if string_data.get("mapUrl"):
        actions.append(
            messaging.WebpushNotificationAction(
                action="open-maps",
                title="Open in Maps",
            )
        )

    message = messaging.Message(
        token=token,
        notification=messaging.Notification(title=title, body=body),
        data=string_data,
        webpush=messaging.WebpushConfig(
            notification=messaging.WebpushNotification(
                title=title,
                body=body,
                icon="/favicon.svg",
                badge="/favicon.svg",
                actions=actions or None,
                require_interaction=string_data.get("type") == "gate_closing",
            ),
        ),
    )

    try:
        message_id = messaging.send(message)
        logger.info("Sent push to %s… (message %s)", token[:12], message_id)
        return "sent"
    except Exception as exc:  # noqa: BLE001 - notifications must never crash the job
        if _is_dead_token_error(exc):
            logger.warning("FCM token dead, will prune: %s… (%s)", token[:12], exc)
            return "dead"
        logger.exception("Failed to send push to %s…: %s", token[:12], exc)
        return "failed"


def send_push(token: str, title: str, body: str, data: dict | None = None) -> bool:
    """Send a push notification to one device token.

    Returns True on success, False on any failure. Never raises, so callers
    in the notification loop can keep going.
    """
    if not token:
        logger.warning("send_push called with empty token; skipping")
        return False
    return _send_one(token, title, body, data) == "sent"

