// Frontend FCM helper: request permission, obtain this device's token, and
// store it as the single `notificationToken` on users/{uid} so the backend
// notification engine can reach this device. Best-effort throughout — it
// never throws — and a no-op without notification/messaging support.
import { getApp } from 'firebase/app';
import { getMessaging, getToken, deleteToken, isSupported } from 'firebase/messaging';
import { doc, setDoc, updateDoc, deleteField } from 'firebase/firestore';
import { db } from './firebase';

const VAPID_KEY = import.meta.env.VITE_VAPID_KEY;
const NOTIFICATION_CONSENT_KEY = 'examora_notification_consent';

let messagingInstance = null;

export function hasNotificationConsent() {
  try {
    return typeof window !== 'undefined'
      && window.localStorage.getItem(NOTIFICATION_CONSENT_KEY) === 'granted';
  } catch (err) {
    console.warn('Notification consent could not be read:', err);
    return false;
  }
}

export function saveNotificationConsent(granted) {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(NOTIFICATION_CONSENT_KEY, granted ? 'granted' : 'skipped');
    }
  } catch (err) {
    console.warn('Notification consent could not be saved:', err);
  }
}

async function getMessagingInstance() {
  if (messagingInstance) return messagingInstance;
  const supported = await isSupported().catch(() => false);
  if (!supported) return null;
  try {
    messagingInstance = getMessaging(getApp());
  } catch {
    return null;
  }
  return messagingInstance;
}

/**
 * Ask for notification permission, fetch an FCM token, and persist it as
 * the single notificationToken on users/{uid}.
 * Returns the token, or null if unavailable / denied.
 */
export async function registerPushToken(user) {
  if (!user || typeof window === 'undefined' || !('Notification' in window)) return null;
  if (!VAPID_KEY) {
    console.warn('VITE_VAPID_KEY is not set — skipping push registration.');
    return null;
  }

  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') return null;

    const messaging = await getMessagingInstance();
    if (!messaging) return null;

    const token = await getToken(messaging, { vapidKey: VAPID_KEY });
    if (!token) return null;

    await setDoc(
      doc(db, 'users', user.uid),
      {
        notificationToken: token,
        notificationsEnabled: true,
        firstName: (user.displayName || user.email || 'there').split(' ')[0],
      },
      { merge: true }
    );
    return token;
  } catch (err) {
    console.warn('Push registration failed:', err);
    return null;
  }
}

/**
 * Clear this device's single token (logout / notifications off): remove
 * notificationToken from users/{uid} and invalidate the local FCM token.
 * Best-effort throughout.
 */
export async function unregisterPushToken(user) {
  try {
    if (user?.uid) {
      await updateDoc(doc(db, 'users', user.uid), {
        notificationToken: deleteField(),
        notificationsEnabled: false,
      }).catch(() => {});
    }
    const messaging = await getMessagingInstance();
    if (messaging) await deleteToken(messaging).catch(() => {});
  } catch (err) {
    console.warn('Push unregistration failed:', err);
  }
}
