# بناء تطبيق أندرويد (APK) عبر Capacitor

التطبيق مُعدّ مسبقاً بـ Capacitor. البناء يتم على جهازك (ليس داخل Lovable).

## المتطلبات

- Node.js 20+
- Android Studio + Android SDK (وJava 21)

## الخطوات

1. صدّر المشروع إلى GitHub من Lovable، ثم انسخه محلياً:
   ```bash
   git clone <رابط-المستودع>
   cd <اسم-المجلد>
   npm install
   ```

2. أضف منصة أندرويد (مرة واحدة فقط):
   ```bash
   npx cap add android
   ```

3. جهّز ملفات الويب وزامنها:
   ```bash
   npm run build
   npx cap sync android
   ```

4. افتح المشروع في Android Studio وشغّله على جهاز/محاكي:
   ```bash
   npx cap open android
   ```

5. لبناء ملف APK جاهز للتثبيت:
   ```bash
   cd android
   ./gradlew assembleDebug
   ```
   الملف الناتج:
   `android/app/build/outputs/apk/debug/app-debug.apk`

   ولنسخة موقّعة للنشر:
   ```bash
   ./gradlew assembleRelease
   ```

## ملاحظات مهمة

- التطبيق يحمّل الواجهة من الموقع المنشور `https://spare-part-1.lovable.app`
  (المُعرّف في `capacitor.config.ts`)، لأن البرنامج يعتمد على دوال خادم
  وقاعدة بيانات مباشرة. لذلك أي تحديث تنشره في Lovable يظهر فوراً في التطبيق
  دون إعادة بناء APK.
- الكاميرا والبحث المرئي يعملان عبر واجهة المتصفح داخل التطبيق.
- العمل بدون إنترنت (قائمة العمليات المؤجلة) يعمل كما هو داخل التطبيق.
- عند تغيير اسم التطبيق أو الأيقونة، عدّل `capacitor.config.ts` ثم
  `npx cap sync android`.
