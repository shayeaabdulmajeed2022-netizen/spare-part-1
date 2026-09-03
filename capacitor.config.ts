import type { CapacitorConfig } from "@capacitor/cli";

/**
 * إعداد Capacitor لبناء تطبيق أندرويد (APK).
 * التطبيق يعمل بتقنية SSR + دوال خادم، لذلك يتم تحميل الواجهة
 * مباشرة من الموقع المنشور بدل تضمين ملفات ثابتة.
 */
const config: CapacitorConfig = {
  appId: "app.lovable.spareparts",
  appName: "إدارة قطع الغيار",
  webDir: "dist",
  server: {
    url: "https://spare-part-1.lovable.app",
    cleartext: false,
    androidScheme: "https",
  },
  android: {
    allowMixedContent: false,
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1200,
      backgroundColor: "#0f172a",
      showSpinner: false,
      androidSplashResourceName: "splash",
    },
    StatusBar: {
      style: "DARK",
      backgroundColor: "#1e3a8a",
    },
  },
};

export default config;
