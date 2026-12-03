const STATIC_CACHE = "huimaomao-agent-shell-20260731-v1";
const STATIC_ASSETS = Object.freeze([
  "/",
  "/agent-workspace.css?v=20260731-hm-agent-v1",
  "/agent-workspace-tokens.css?v=20260731-hm-agent-v1",
  "/favicon.svg",
  "/favicon.png"
]);

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(STATIC_CACHE).then((cache) => cache.addAll(STATIC_ASSETS)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        .filter((key) => key.startsWith("huimaomao-agent-shell-") && key !== STATIC_CACHE)
        .map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(() => caches.match("/")));
    return;
  }
  event.respondWith(caches.match(request).then((cached) => cached || fetch(request)));
});

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data?.json?.() || {};
  } catch {
    payload = { body: event.data?.text?.() || "绘猫猫有新的任务进展。" };
  }
  const title = String(payload.title || "绘猫猫");
  event.waitUntil(self.registration.showNotification(title, {
    body: String(payload.body || "任务状态已更新。"),
    icon: "/favicon.png",
    badge: "/favicon.png",
    tag: String(payload.tag || "huimaomao-agent"),
    renotify: false,
    data: { url: String(payload.url || "/#agent") }
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = new URL(event.notification.data?.url || "/#agent", self.location.origin).href;
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (clients) => {
    for (const client of clients) {
      if (new URL(client.url).origin === self.location.origin) {
        await client.focus();
        client.navigate(targetUrl);
        return;
      }
    }
    await self.clients.openWindow(targetUrl);
  }));
});
