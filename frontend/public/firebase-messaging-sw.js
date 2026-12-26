/* Firebase Cloud Messaging service worker.
 *
 * Handles push messages while the app is in the background / closed and shows
 * a system notification. Service workers can't read Vite env vars, so the
 * (public) Firebase web config is inlined here — these are the same values that
 * already ship in the client bundle, not secrets.
 *
 * If you upgrade the firebase JS SDK, bump the version in the two importScripts
 * URLs below to match.
 */
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: 'AIzaSyBAoJx7cbNMSEleCuh0g45JlZKtkUHNDR8',
  authDomain: 'examora-engine.firebaseapp.com',
  projectId: 'examora-engine',
  storageBucket: 'examora-engine.firebasestorage.app',
  messagingSenderId: '16064266330',
  appId: '1:16064266330:web:26fcb4e5e51a8a0617d863',
});

const messaging = firebase.messaging();

messaging.onBackgroundMessage((payload) => {
  const data = payload.data || {};
  const title = (payload.notification && payload.notification.title) || 'Examora';
  const actions = [];
  if (data.url || data.examId) {
    actions.push({ action: 'view-plan', title: 'View plan' });
  }
  if (data.mapUrl) {
    actions.push({ action: 'open-maps', title: 'Open in Maps' });
  }
  const options = {
    body: (payload.notification && payload.notification.body) || '',
    icon: '/favicon.svg',
    badge: '/favicon.svg',
    data,
    actions,
    // Gate-closing is the one time-sensitive nudge that should stay visible.
    requireInteraction: data.type === 'gate_closing',
  };
  self.registration.showNotification(title, options);
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};

  if (event.action === 'open-maps' && data.mapUrl) {
    event.waitUntil(
      self.clients.openWindow
        ? self.clients.openWindow(data.mapUrl)
        : Promise.resolve(undefined)
    );
    return;
  }

  const target = data.url || (data.examId ? `/exams/${data.examId}` : '/notifications');
  const url = new URL(target, self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (clientList) => {
      for (const client of clientList) {
        if (!('focus' in client)) continue;
        try {
          if ('navigate' in client) await client.navigate(url);
          return client.focus();
        } catch {
          // If navigating this tab is blocked, fall through to opening a new one.
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(url);
      return undefined;
    })
  );
});
