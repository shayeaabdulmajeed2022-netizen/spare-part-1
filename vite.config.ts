// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - tanstackStart, viteReact, tailwindcss, tsConfigPaths, cloudflare (build-only),
//     componentTagger (dev-only), VITE_* env injection, @ path alias, React/TanStack dedupe,
//     error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... } }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import { VitePWA } from "vite-plugin-pwa";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

/** ينسخ عامل الخدمة إلى مجلد الملفات العامة ويصحّح مسارات الملفات المخزّنة. */
const copyServiceWorker = {
  name: "copy-service-worker",
  apply: "build" as const,
  closeBundle() {
    const src = resolve(process.cwd(), "dist/sw.js");
    const outDir = resolve(process.cwd(), "dist/client");
    if (existsSync(src) && existsSync(outDir)) {
      mkdirSync(outDir, { recursive: true });
      const code = readFileSync(src, "utf8")
        .replace(/"url":"client\//g, '"url":"/')
        .replace(/url:"client\//g, 'url:"/');
      writeFileSync(resolve(outDir, "sw.js"), code);
    }
  },
};

// Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
// @cloudflare/vite-plugin builds from this — wrangler.jsonc main alone is insufficient.
export default defineConfig({
  tanstackStart: {
    server: { entry: "server" },
  },
  vite: {
    plugins: [
      VitePWA({
        strategies: "injectManifest",
        srcDir: "src",
        filename: "sw.ts",
        registerType: "autoUpdate",
        injectRegister: null,
        devOptions: { enabled: false },
        manifest: false,
        includeAssets: ["offline.html", "favicon.png", "app-icon-192.png", "app-icon-512.png", "manifest.webmanifest"],
        injectManifest: {
          globPatterns: ["**/*.{js,css,png,svg,webmanifest,html,woff2}"],
          maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        },
      }),
      copyServiceWorker,
    ],
  },
});
