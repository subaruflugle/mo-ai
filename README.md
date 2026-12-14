# Mo AI

تطبيق أندرويد (APK) + سيرفر. / Android app (APK) + server.

اسم التطبيق متغير واحد في `app.config.json`:

```json
{ "appName": "Mo AI", "appSlug": "mo-ai", "appId": "com.mo.ai", "version": "1.0.0" }
```

- `appName`: الاسم الظاهر في الواجهة وعلى الموبايل (أي لغة). Display name.
- `appSlug`: اسم لاتيني بدون مسافات يُستخدم في الـ headers. ASCII identifier.
- `appId`: معرّف الحزمة في أندرويد. Android package id (غيّره قبل أول بناء فقط).

يمكن تجاوز الاسم وقت التشغيل أو البناء بمتغير البيئة `APP_NAME`.

## بناء الـ APK / Build the APK

1. ارفع المشروع على GitHub.
2. من تبويب **Actions** شغّل **Build Android APK** (اختياري: اكتب اسمًا جديدًا في خانة `app_name`).
3. نزّل `app-apk` من الـ artifacts وثبّت `app-debug.apk`.

محليًا (يتطلب JDK 21 و Android SDK):

```bash
npm ci
npm run android:sync          # يبني الواجهة ويطبّق الاسم ويزامن مع مشروع أندرويد
cd client/android && ./gradlew assembleDebug
# الناتج: client/android/app/build/outputs/apk/debug/app-debug.apk
```

تغيير الاسم لاحقًا: عدّل `appName` ثم `npm run android:name`.

## الدردشة / Chat

التطبيق دردشة بدون تسجيل: تختار نموذجًا أو مجموعة نماذج وتصلك الإجابات جنبًا إلى جنب. النماذج تعمل على Cloudflare Workers AI عبر الـ Worker في `worker/` (الحصة المجانية تتجدد يوميًا 00:00 UTC، والتطبيق يخبرك متى يعود أي نموذج توقف). آخر محادثة تُحفظ على الجهاز ويمكن متابعتها.

عنوان الـ Worker في `.env.android` (`VITE_CHAT_API_URL`).

## الربط مع GitHub / GitHub integration

- **CI:** `.github/workflows/ci.yml` يفحص الأنواع والـ lint والاختبارات على كل push وpull request.
- **APK:** `android-apk.yml` يبني التطبيق ويرفعه في Releases (`apk-latest`) عند أي تغيير في الواجهة.
- **نشر الـ Worker تلقائيًا:** `deploy-worker.yml`. أضف سرًا باسم `CLOUDFLARE_API_TOKEN` في GitHub (Settings، Secrets and variables، Actions) من قالب "Edit Cloudflare Workers". بدونه لا يفعل شيئًا.
- **Dependabot:** تحديثات أسبوعية للحزم والـ Actions.

## السيرفر / Server (اختياري)

التطبيق واجهة تتصل بسيرفر تشغّله أنت (Node أو Docker). أول مرة يفتح التطبيق يطلب عنوان السيرفر.

```bash
cp .env.example .env     # ثم عدّل القيم
npm ci && npm run build && node server/dist/index.js
# أو
docker compose up -d
```

## الترخيص / License

MIT. مبني على مشروع مفتوح المصدر بنفس الترخيص؛ حقوق المؤلف الأصلي محفوظة في ملف `LICENSE`.
