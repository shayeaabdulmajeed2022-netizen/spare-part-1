/// <reference lib="webworker" />
/**
 * App-shell Service Worker (Offline-First).
 * - يخزّن ملفات التطبيق (JS/CSS/الأيقونات) مسبقاً.
 * - صفحات التنقل: الشبكة أولاً ثم النسخة المحفوظة ثم غلاف التطبيق "/" ثم صفحة الطوارئ.
 * - صور الأصناف من التخزين السحابي: من الذاكرة أولاً (تبقى متاحة بدون إنترنت).
 * - لا يخزّن أبداً طلبات البيانات/المصادقة/الدوال الخادمية.
 */
import { precacheAndRoute, cleanupOutdatedCaches, matchPrecache } from "workbox-precaching";
import { registerRoute, setCatchHandler } from "workbox-routing";
import { NetworkFirst, CacheFirst, StaleWhileRevalidate } from "workbox-strategies";
import { ExpirationPlugin } from "workbox-expiration";
import { CacheableResponsePlugin } from "workbox-cacheable-response";
import { clientsClaim } from "workbox-core";

declare let self: ServiceWorkerGlobalScope & { __WB_MANIFEST: Array<{ url: string; revision: string | null }> };

self.skipWaiting();
clientsClaim();
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

const NAV_CACHE = "html-navigations";
const IMG_CACHE = "material-images";

const isApiPath = (p: string) =>
  p.startsWith("/api/") || p.startsWith("/_serverFn/") || p.startsWith("/~oauth") || p.startsWith("/_server/");

const navStrategy = new NetworkFirst({
  cacheName: NAV_CACHE,
  networkTimeoutSeconds: 6,
  plugins: [new CacheableResponsePlugin({ statuses: [200] }), new ExpirationPlugin({ maxEntries: 40 })],
});

// صفحات التنقل
registerRoute(
  ({ request, url }) => request.mode === "navigate" && url.origin === self.location.origin && !isApiPath(url.pathname),
  async (params) => {
    try {
      return await navStrategy.handle(params);
    } catch {
      const cache = await caches.open(NAV_CACHE);
      const same = await cache.match(params.request.url, { ignoreSearch: true });
      if (same) return same;
      // غلاف التطبيق: أي صفحة محفوظة تعمل لأن التوجيه يتم في المتصفح
      const shell = (await cache.match(new URL("/", self.location.origin).toString(), { ignoreSearch: true })) ??
        (await cache.keys().then(async (ks) => (ks[0] ? cache.match(ks[0]) : undefined)));
      if (shell) return shell;
      const fallback = await matchPrecache("/offline.html");
      return fallback ?? Response.error();
    }
  },
);

// ملفات التطبيق الثابتة
registerRoute(
  ({ url, request }) =>
    url.origin === self.location.origin &&
    !isApiPath(url.pathname) &&
    (request.destination === "script" ||
      request.destination === "style" ||
      request.destination === "font" ||
      request.destination === "image" ||
      request.destination === "manifest"),
  new StaleWhileRevalidate({
    cacheName: "static-assets",
    plugins: [new CacheableResponsePlugin({ statuses: [0, 200] }), new ExpirationPlugin({ maxEntries: 400, maxAgeSeconds: 60 * 60 * 24 * 60 })],
  }),
);

// صور الأصناف (التخزين السحابي العام)
registerRoute(
  ({ url }) => url.pathname.includes("/storage/v1/object/public/") || url.pathname.includes("/storage/v1/render/image/public/"),
  new CacheFirst({
    cacheName: IMG_CACHE,
    plugins: [
      new CacheableResponsePlugin({ statuses: [0, 200] }),
      new ExpirationPlugin({ maxEntries: 3000, maxAgeSeconds: 60 * 60 * 24 * 180, purgeOnQuotaError: true }),
    ],
  }),
);

setCatchHandler(async ({ request }) => {
  if (request.mode === "navigate") {
    const fallback = await matchPrecache("/offline.html");
    if (fallback) return fallback;
  }
  return Response.error();
});

// تخزين مسبق لصور الأصناف بناءً على طلب من التطبيق
self.addEventListener("message", (event) => {
  const data = event.data as { type?: string; urls?: string[] } | undefined;
  if (data?.type === "CACHE_IMAGES" && Array.isArray(data.urls)) {
    event.waitUntil(
      (async () => {
        const cache = await caches.open(IMG_CACHE);
        const urls = data.urls!.slice(0, 5000);
        const worker = async () => {
          while (urls.length) {
            const u = urls.shift()!;
            try {
              if (await cache.match(u)) continue;
              const res = await fetch(u, { mode: "cors" });
              if (res.ok) await cache.put(u, res);
            } catch {}
          }
        };
        await Promise.all([worker(), worker(), worker(), worker()]);
      })(),
    );
  }
});
