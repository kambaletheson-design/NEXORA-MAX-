/* eslint-disable no-undef */
importScripts('https://www.gstatic.com/firebasejs/11.10.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/11.10.0/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: 'AIzaSyBys3ZDl3l4dYpzhF0bBLAtsNn3S2hsPTE',
  authDomain: 'nexora-max.firebaseapp.com',
  databaseURL: 'https://nexora-max-default-rtdb.firebaseio.com',
  projectId: 'nexora-max',
  storageBucket: 'nexora-max.firebasestorage.app',
  messagingSenderId: '1045498462124',
  appId: '1:1045498462124:web:191aa15af9da33cd7a0409',
});

const messaging = firebase.messaging();

messaging.onBackgroundMessage(function (payload) {
  // If FCM already includes a `notification` block, the browser displays it automatically.
  // Only manually show notifications for data-only payloads to prevent duplicates.
  if (payload && payload.notification) {
    return;
  }

  const data = (payload && payload.data) || {};
  const title = data.title || 'NEXORA MAX Business Update';
  const body = data.body || 'You have a new update in your NEXORA MAX workspace.';
  const targetRoute = data.route || (payload && payload.fcmOptions && payload.fcmOptions.link) || '/notifications';
  const tag = data.notificationId || data.category || 'nexora-push-update';
  const icon = data.icon || '/pwa-192x192.png';

  return clients
    .matchAll({ type: 'window', includeUncontrolled: true })
    .then(function (clientList) {
      const hasFocusedClient = clientList.some(function (client) {
        return client.focused === true || client.visibilityState === 'visible';
      });
      // Avoid duplicate notification if the app is actively focused in foreground
      if (hasFocusedClient) {
        return undefined;
      }
      return self.registration.showNotification(title, {
        body,
        icon,
        badge: icon,
        tag,
        data: { route: targetRoute, category: data.category || 'business' },
        requireInteraction: false,
      });
    });
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  const route =
    (event.notification && event.notification.data && event.notification.data.route) ||
    '/notifications';

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clientList) {
      for (let i = 0; i < clientList.length; i += 1) {
        const client = clientList[i];
        if ('focus' in client) {
          client.focus();
          if ('navigate' in client) {
            return client.navigate(route);
          }
          return client;
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(route);
      }
      return undefined;
    }),
  );
});
