<div align="center">

# Mo AI

**دردشة ذكاء اصطناعي على أندرويد — بدون تسجيل، وبأكثر من نموذج في نفس الوقت.**

[![Build Android APK](https://github.com/subaruflugle/mo-ai/actions/workflows/android-apk.yml/badge.svg)](https://github.com/subaruflugle/mo-ai/actions/workflows/android-apk.yml)

[**⬇ تحميل آخر إصدار (APK)**](https://github.com/subaruflugle/mo-ai/releases/latest/download/mo-ai.apk) · [كل الإصدارات](https://github.com/subaruflugle/mo-ai/releases)

</div>

---

## المميزات

- **بدون حساب:** تفتح التطبيق وتكتب مباشرة.
- **7 نماذج مجانية** عبر Cloudflare Workers AI: Gemma 4 وLlama 3.3 70B وQwen 3.8 وMistral Small 3.1 وGPT-OSS 120B وGLM 4.7 Flash وLlama 4 Scout.
- **تفكير جماعي:** اختر أكثر من نموذج، كل واحد يكتب مسودة، وبعدها أفضل نموذج متاح يدمجهم في **رد واحد**. المسودات متاحة تحت «عرض ردود النماذج».
- **حد يومي:** 100 رسالة لكل نموذج لكل مستخدم. لما نموذج يخلص يتوقف، والتطبيق يوضّح وقت رجوعه. العدّاد يتصفّر 00:00 UTC (2:00 ص بتوقيت القاهرة).
- **دردشات محفوظة:** قائمة جانبية فيها بحث وتثبيت وحذف، وآخر دردشة تفتح تلقائيًا.
- **تحديث إجباري من داخل التطبيق:** لو فيه إصدار أحدث في Releases، يظهر زر «تحديث الآن» ينزّل ويثبّت التحديث.
- **موصل جيت هاب (لكل حساب):** كل واحد يربط حسابه في جيت هاب بموافقة OAuth، ومن الشات: يقرا الملفات ويعدّلها، يرفع كوميت فيه كذا ملف، يعمل فرع وطلب دمج، ينشئ مستودع جديد، يشغّل البيلد ويقرا نتيجة التشغيل والخطوة اللي وقعت وسطور اللوج، ويجيب روابط الإصدارات والـ APK — من غير ما يفتح جيت هاب.
- مظهر داكن وفاتح، وواجهة عربية بالكامل (RTL).

## كيف يشتغل

```
تطبيق أندرويد (Capacitor + React)  ──►  Cloudflare Worker (worker/)  ──►  Workers AI
                                              └─ D1: عدّاد الاستخدام اليومي
```

- `client/` — واجهة التطبيق (React + Vite) ومشروع أندرويد في `client/android/`.
- `worker/` — الـ API: `/api/models` و`/api/usage` و`/api/chat`، مع الحد اليومي في D1 (`worker/schema.sql`).
- `app.config.json` — **اسم التطبيق متغير واحد** (`appName`)، ومنه يتغير اسم الواجهة وأيقونة الهاتف.

## بناء التطبيق

كل push على `main` يبني APK تلقائيًا وينشره كإصدار رسمي `v1.0.<رقم البناء>` في Releases.

لتغيير الاسم: عدّل `appName` في `app.config.json` ثم ادفع التغيير (أو شغّل Workflow يدويًا وأدخل `app_name`).

محليًا (يتطلب Node 22 وJDK 21 وAndroid SDK):

```bash
npm ci
npm run android:sync
cd client/android && ./gradlew assembleRelease
```

### توقيع التطبيق (مهم للتحديث)

الأندرويد لا يقبل تحديثًا إلا لو وُقّع بنفس مفتاح النسخة المثبتة. أضف هذه الأسرار في
**Settings → Secrets and variables → Actions**:

| السر | القيمة |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | ملف الـ keystore بصيغة base64 |
| `ANDROID_KEYSTORE_PASSWORD` | كلمة سر الـ keystore |
| `ANDROID_KEY_ALIAS` | اسم المفتاح (الافتراضي `mo-ai`) |

بدونها يُوقّع البناء بمفتاح مؤقت ويظهر تحذير في الـ Workflow.

## موصل جيت هاب

كل حساب في التطبيق بيربط حسابه هو في جيت هاب بموافقة OAuth، والتوكن بيتخزن مشفّر (AES-256-GCM) مربوط بالحساب، مش بيرجع للتطبيق ولا بيتكتب في اللوج. الموصل بيشتغل على الريبوهات اللي التوكن بتاعه يقدر يشوفها بس.

1. في التطبيق: الإعدادات ← الموصلات ← «ربط جيت هاب».
2. جيت هاب بيسأل على الموافقة، وبعدها الصفحة بتقولك ارجع للتطبيق.
3. من الإعدادات اختار المستودع والفرع، وشغّل الموصل من أيقونة الكود جنب خانة الكتابة.

الصلاحيات المطلوبة: `repo` و`workflow` (التانية لتشغيل الـ workflows). لو الربط قديم، افصل الحساب وأعد الربط عشان تاخدها.

إعداد السيرفر (مرة واحدة): اعمل GitHub OAuth App (Homepage: ريبو التطبيق، Callback: `https://<worker>/api/github/callback`) وحط `GITHUB_CLIENT_ID` و`GITHUB_CLIENT_SECRET` كأسرار في الـ Worker. والأفضل كمان `CONNECTOR_KEY` (نص عشوائي طويل) لمفتاح التشفير؛ من غيره السيرفر بيولّد مفتاح ويحفظه في D1.

لو OAuth مش مضبوط، التطبيق بيرجع لخانة توكن Fine-grained بتتلصق مرة واحدة — نفس التخزين المشفّر.

## نشر الـ Worker

```bash
cd worker
npx wrangler d1 execute mo-ai-usage --remote --file=schema.sql   # مرة واحدة
npx wrangler deploy
```

أو أضف السر `CLOUDFLARE_API_TOKEN` (قالب *Edit Cloudflare Workers*) ليُنشر تلقائيًا عند تغيير `worker/`.
عنوان الـ Worker الذي يستخدمه التطبيق في `.env.android` (`VITE_CHAT_API_URL`).

## ملاحظات

- الحصة المجانية في Cloudflare مشتركة بين كل المستخدمين، فقد يتوقف نموذج قبل 100 رسالة.
- المعرّف مجهول ومحفوظ على الجهاز؛ مسح بيانات التطبيق يعيد العدّاد (يوجد سقف احتياطي لكل IP).

## الترخيص

MIT — انظر `LICENSE`.
