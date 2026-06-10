/* ═══════════════════════════════════════════════════════════════
   RAPI SERVICE WORKER — Offline & Cache Support
   Version: 1.0
════════════════════════════════════════════════════════════════ */

const CACHE_NAME   = "rapi-v1";
const OFFLINE_PAGE = "/";

// File yang di-cache saat install
const PRECACHE = [
  "/",
  "/index.html",
  "/manifest.json",
  "/logo_rapi_ig-removebg-preview.png",
];

/* ── INSTALL: cache semua asset utama ─────────────────────────── */
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(PRECACHE).catch((err) => {
        console.warn("[SW] Precache partial fail:", err);
      });
    })
  );
  self.skipWaiting();
});

/* ── ACTIVATE: hapus cache lama ───────────────────────────────── */
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

/* ── FETCH: cache-first untuk asset, network-first untuk API ───── */
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  // Jangan intercept API calls ke AI providers
  if (
    url.pathname.startsWith("/api/") ||
    url.hostname.includes("anthropic.com") ||
    url.hostname.includes("groq.com") ||
    url.hostname.includes("googleapis.com") ||
    url.hostname.includes("openai.com")
  ) {
    return; // langsung ke network
  }

  // Untuk file lokal: cache-first, fallback ke network
  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;

      return fetch(event.request)
        .then((response) => {
          // Cache response baru yang valid
          if (response && response.status === 200) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(event.request, clone);
            });
          }
          return response;
        })
        .catch(() => {
          // Offline fallback: kembalikan halaman utama
          if (event.request.destination === "document") {
            return caches.match(OFFLINE_PAGE);
          }
        });
    })
  );
});

/* ── PUSH NOTIFICATION (placeholder) ─────────────────────────── */
self.addEventListener("push", (event) => {
  if (!event.data) return;
  const data = event.data.json();
  self.registration.showNotification(data.title || "rapi", {
    body: data.body || "Ada update baru di rapi!",
    icon: "/logo_rapi_ig-removebg-preview.png",
    badge: "/logo_rapi_ig-removebg-preview.png",
    tag: "rapi-notification",
  });
});
