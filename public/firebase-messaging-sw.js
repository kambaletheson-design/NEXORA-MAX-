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

self.addEventListener('install', function () {
  self.skipWaiting();
});

self.addEventListener('activate', function (event) {
  event.waitUntil(self.clients.claim());
});

function buildRouteWithBusiness(rawRoute, businessId) {
  const clean = (rawRoute || '/notifications').trim() || '/notifications';
  const safeBase =
    clean.startsWith('/') && !clean.startsWith('//') && !clean.includes('://')
      ? clean
      : '/notifications';
  if (!businessId) return safeBase;
  try {
    const u = new URL(safeBase, self.location.origin);
    if (u.origin !== self.location.origin) return '/notifications';
    // Driver consent deep-links use /driver?shipment=...&consent=1 directly without workspace switching
    if (u.pathname === '/driver') {
      return u.pathname + u.search + u.hash;
    }
    if (!u.searchParams.get('businessId')) {
      u.searchParams.set('businessId', businessId);
    }
    return u.pathname + u.search + u.hash;
  } catch {
    return '/notifications';
  }
}

messaging.onBackgroundMessage(function (payload) {
  // If FCM already includes a `notification` block, the browser displays it automatically.
  // Only manually show notifications for data-only payloads to prevent duplicates.
  if (payload && payload.notification) {
    return;
  }

  const data = (payload && payload.data) || {};
  const isDriverConsentReq = data.category === 'driver_gps_consent_request';
  const title = data.title || 'NEXORA MAX';
  const body = data.body || 'You have a new update in your NEXORA MAX workspace.';
  const businessId = data.businessId || '';
  const rawRoute = data.route || (payload && payload.fcmOptions && payload.fcmOptions.link) || '/notifications';
  const targetRoute = buildRouteWithBusiness(rawRoute, businessId);
  const tag =
    isDriverConsentReq && data.shipmentId
      ? 'nexora_consent_' + data.shipmentId
      : data.notificationId
        ? 'nexora_' + data.notificationId
        : data.category
          ? 'nexora_' + data.category
          : 'nexora-push-update';
  const icon = data.icon || '/pwa-192x192.png';

  return clients
    .matchAll({ type: 'window', includeUncontrolled: true })
    .then(function (clientList) {
      const hasFocusedClient = clientList.some(function (client) {
        return client.focused === true && client.visibilityState === 'visible';
      });
      // Avoid duplicate notification if the app is actively focused in foreground
      // (Always surface driver GPS consent requests if window isn't focused)
      if (hasFocusedClient && !isDriverConsentReq) {
        return undefined;
      }
      return self.registration.showNotification(title, {
        body,
        icon,
        badge: icon,
        tag,
        renotify: isDriverConsentReq,
        data: {
          route: targetRoute,
          businessId,
          shipmentId: data.shipmentId || '',
          notificationId: data.notificationId || '',
          category: data.category || 'business',
        },
        requireInteraction: isDriverConsentReq,
      });
    });
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  const notifData = (event.notification && event.notification.data) || {};
  const fcmData = (notifData.FCM_MSG && notifData.FCM_MSG.data) || {};
  const businessId = notifData.businessId || fcmData.businessId || '';
  const notificationId = notifData.notificationId || fcmData.notificationId || '';
  const rawRoute =
    notifData.route ||
    fcmData.route ||
    (notifData.FCM_MSG && notifData.FCM_MSG.fcmOptions && notifData.FCM_MSG.fcmOptions.link) ||
    '/notifications';
  const route = buildRouteWithBusiness(rawRoute, businessId);

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clientList) {
      for (let i = 0; i < clientList.length; i += 1) {
        const client = clientList[i];
        if ('focus' in client) {
          client.focus();
          if (typeof client.postMessage === 'function') {
            client.postMessage({
              type: 'NEXORA_PUSH_NAVIGATE',
              route,
              businessId,
              notificationId,
            });
          }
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

self.addEventListener('pushsubscriptionchange', function (event) {
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clientList) {
      for (let i = 0; i < clientList.length; i += 1) {
        const client = clientList[i];
        if (typeof client.postMessage === 'function') {
          client.postMessage({ type: 'NEXORA_PUSH_TOKEN_REFRESH' });
        }
      }
    }),
  );
});
