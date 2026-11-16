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
  const title =
    (payload && payload.notification && payload.notification.title) ||
    (payload && payload.data && payload.data.title) ||
    'NEXORA MAX Daily Business Update';
  const body =
    (payload && payload.notification && payload.notification.body) ||
    (payload && payload.data && payload.data.body) ||
    'Your daily business report is available.';
  const targetRoute =
    (payload && payload.data && payload.data.route) ||
    (payload && payload.fcmOptions && payload.fcmOptions.link) ||
    '/notifications';

  self.registration.showNotification(title, {
    body,
    tag: (payload && payload.data && payload.data.notificationId) || 'nexora-daily-report',
    data: { route: targetRoute },
    requireInteraction: false,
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
