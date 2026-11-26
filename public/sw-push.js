// Katarly Web Push & Notification Click Handler
// Imported automatically into the Workbox-generated PWA Service Worker.

self.addEventListener("push", (event) => {
  if (!event.data) return;

  let payload = {
    title: "Katarly Alert",
    body: "You have a new ministry update.",
    url: "/",
    tag: "katarly-alert",
    urgent: false,
  };

  try {
    const parsed = event.data.json();
    payload = { ...payload, ...parsed };
  } catch {
    payload.body = event.data.text() || payload.body;
  }

  const options = {
    body: payload.body,
    icon: "https://picsum.photos/seed/katarly/192/192",
    badge: "https://picsum.photos/seed/katarly/192/192",
    tag: payload.tag || "katarly-alert",
    renotify: Boolean(payload.urgent),
    requireInteraction: Boolean(payload.urgent),
    vibrate: payload.urgent ? [200, 100, 200, 100, 200] : [150, 80, 150],
    data: {
      url: payload.url || "/",
      urgent: Boolean(payload.urgent),
    },
  };

  event.waitUntil(self.registration.showNotification(payload.title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || "/";

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if ("focus" in client) {
            client.focus();
            if ("navigate" in client && targetUrl) {
              return client.navigate(targetUrl);
            }
            return client;
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      })
  );
});
