/**
 * Single guarded registration wrapper for the app-shell service worker.
 * Never registers in dev, inside an iframe, or in Lovable preview hosts.
 */
const SW_URL = "/sw.js";

function isRefusedContext(): boolean {
  if (typeof window === "undefined") return true;
  if (!import.meta.env.PROD) return true;
  try {
    if (window.self !== window.top) return true;
  } catch {
    return true;
  }
  const h = window.location.hostname.toLowerCase();
  const label = h.split(".")[0] ?? "";
  if (/(?:\.lovable\.app|\.gpt-eng\.com|\.gptengineer\.run)$/.test(h) &&
      (/^(?:id-preview|preview)(?:-[a-z0-9]+)?--.+$/.test(label) || /^project--.+-dev$/.test(label))) return true;
  if (h === "lovableproject.com" || h.endsWith(".lovableproject.com")) return true;
  if (h === "lovableproject-dev.com" || h.endsWith(".lovableproject-dev.com")) return true;
  if (h === "beta.lovable.dev" || h.endsWith(".beta.lovable.dev")) return true;
  if (new URLSearchParams(window.location.search).get("sw") === "off") return true;
  return false;
}

async function unregisterAppSw() {
  if (!("serviceWorker" in navigator)) return;
  const regs = await navigator.serviceWorker.getRegistrations();
  await Promise.allSettled(
    regs
      .filter((r) => (r.active?.scriptURL ?? r.installing?.scriptURL ?? "").endsWith(SW_URL))
      .map((r) => r.unregister()),
  );
}

export function registerAppServiceWorker() {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  if (isRefusedContext()) {
    void unregisterAppSw();
    return;
  }
  const go = () => {
    void requireOfflineWorker().then(async (registration) => {
      if (window.location.pathname.startsWith("/~oauth")) return;
      const cache = await caches.open(`workbox-runtime-${registration.scope}`);
      if (!(await cache.match(window.location.pathname, { ignoreSearch: true }))) {
        const response = await fetch(window.location.pathname, { headers: { Accept: "text/html" }, credentials: "same-origin" });
        if (response.ok && response.headers.get("content-type")?.includes("text/html") && new URL(response.url).pathname === window.location.pathname) {
          await cache.put(window.location.pathname, response);
        }
      }
    }).catch(() => {});
  };
  if (document.readyState === "complete") go();
  else window.addEventListener("load", go, { once: true });
}

export async function requireOfflineWorker(): Promise<ServiceWorkerRegistration> {
  if (isRefusedContext()) throw new Error("التحميل الشامل بدون إنترنت متاح في النسخة المنشورة فقط، وليس المعاينة");
  if (!("serviceWorker" in navigator) || !("caches" in window)) throw new Error("هذا المتصفح لا يدعم حفظ التطبيق بدون إنترنت");
  await navigator.serviceWorker.register(SW_URL, { scope: "/" });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("تعذر تجهيز التطبيق؛ تأكد من نشر آخر نسخة ثم أعد المحاولة")), 30000); }),
    ]);
  } finally { if (timer) clearTimeout(timer); }
}

/**
 * اطلب من عامل الخدمة تخزين صور الأصناف محلياً حتى تظهر بدون إنترنت.
 * يعمل فقط في النسخة المنشورة (حيث يعمل عامل الخدمة).
 */
export function warmImageCache(urls: string[]) {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  if (!urls.length || (typeof navigator.onLine === "boolean" && !navigator.onLine)) return;
  if (isRefusedContext()) return;
  void (async () => {
    const cache = await caches.open("material-images");
    const pending = [...new Set(urls)];
    const worker = async () => {
      while (pending.length) {
        const url = pending.shift();
        if (!url) continue;
        try {
          if (await cache.match(url)) continue;
          const response = await fetch(url, { mode: "cors" });
          if (response.ok && response.headers.get("content-type")?.startsWith("image/")) await cache.put(url, response);
        } catch { /* Explicit bulk preparation reports image failures. */ }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
  })().catch(() => {});
}
