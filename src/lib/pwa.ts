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
  const h = window.location.hostname;
  if (h.startsWith("id-preview--") || h.startsWith("preview--")) return true;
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
  const go = () => { void navigator.serviceWorker.register(SW_URL, { scope: "/" }).catch(() => {}); };
  if (document.readyState === "complete") go();
  else window.addEventListener("load", go, { once: true });
}

/**
 * اطلب من عامل الخدمة تخزين صور الأصناف محلياً حتى تظهر بدون إنترنت.
 * يعمل فقط في النسخة المنشورة (حيث يعمل عامل الخدمة).
 */
export function warmImageCache(urls: string[]) {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  if (!urls.length || (typeof navigator.onLine === "boolean" && !navigator.onLine)) return;
  void navigator.serviceWorker.ready
    .then((reg) => reg.active?.postMessage({ type: "CACHE_IMAGES", urls: Array.from(new Set(urls)).slice(0, 5000) }))
    .catch(() => {});
}
