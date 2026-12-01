// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - tanstackStart, viteReact, tailwindcss, tsConfigPaths, cloudflare (build-only),
//     componentTagger (dev-only), VITE_* env injection, @ path alias, React/TanStack dedupe,
//     error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... } }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import { VitePWA } from "vite-plugin-pwa";

// Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
// @cloudflare/vite-plugin builds from this — wrangler.jsonc main alone is insufficient.
export default defineConfig({
  tanstackStart: {
    server: { entry: "server" },
  },
  vite: {
    plugins: [
      VitePWA({
        strategies: "generateSW",
        outDir: "dist/client",
        filename: "sw.js",
        registerType: "autoUpdate",
        injectRegister: null,
        devOptions: { enabled: false },
        manifest: false,
        includeAssets: ["offline.html", "favicon.png", "app-icon-192.png", "app-icon-512.png", "manifest.webmanifest"],
        workbox: {
          navigateFallback: null,
          clientsClaim: true,
          skipWaiting: true,
          cleanupOutdatedCaches: true,
          globPatterns: ["**/*.{js,css,png,svg,webmanifest,html,woff2}"],
          maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
          runtimeCaching: [
            {
              urlPattern: ({ request, url }) => request.mode === "navigate" && !/^\/(?:api\/|_serverFn\/|_server\/|~oauth)/.test(url.pathname),
              handler: "NetworkFirst",
              options: { networkTimeoutSeconds: 6, cacheableResponse: { statuses: [200] } },
            },
            {
              urlPattern: ({ url, request }) => request.destination === "image" || url.pathname.includes("/storage/v1/object/public/") || url.pathname.includes("/storage/v1/render/image/public/"),
              handler: "CacheFirst",
              options: { cacheName: "material-images", cacheableResponse: { statuses: [0, 200] } },
            },
            {
              urlPattern: ({ url, sameOrigin }) => sameOrigin && /\/assets\/.*-[\w-]+\.(?:js|css|woff2)$/.test(url.pathname),
              handler: "CacheFirst",
              options: { cacheName: "static-assets", cacheableResponse: { statuses: [200] } },
            },
          ],
        },
      }),
    ],
  },
});
