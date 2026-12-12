# Semyad API — Cloudflare Worker (`lms-tvu-api`)

این پوشه شامل نسخه **Cloudflare Workers** از API سامانه سمیاد دانشگاه ملی مهارت آذربایجان شرقی است.

## ساختار فایل‌ها

- `src/worker.js` — روتر اصلی v3.0 (احراز هویت دوحالته: Public Bearer + Legacy Access Key، کش اختصاصی کاربر، Rate Limiting)
- `src/lms.js` — کلاینت HTTP برای سامانه سمیاد (`lms*.tvu.ac.ir`) با timeout، محدودیت همزمانی، ورود به کلاس (`joinSession`) و چت درس
- `src/parse.js` — پارسر HTML ماژولار و اسنپ‌شات کامل، تولید `calendar.ics` و `report.md`
- `src/crypto.js` — رمزنگاری بی‌حالت AES-256-GCM (`smyd1...`) و اعتبارسنجی دامنه (ضد SSRF)
- `src/openapi.js` — مشخصات OpenAPI 3.1.0 (`/openapi.json`) و رابط تعاملی Scalar (`/docs`)
- `src/html.js` و `src/jalali.js` — پارسر HTML سبک بدون وابستگی و تبدیل تاریخ شمسی به میلادی
- `app.html` — داشبورد وب و صفحه تست زنده (سرو شده روی `/`)

---

## راه‌اندازی سلف‌هاست (حالت عمومی / Stateless)

در این حالت هیچ دیتابیس یا KV لازم نیست و رمز عبور کاربران روی سرور ذخیره نمی‌شود:

```bash
cd cf/lms
npx wrangler login
npx wrangler secret put TOKEN_SECRET   # یک رشته تصادفی بلند (مثلاً خروجی openssl rand -hex 32)
npx wrangler deploy
```

> نکته: اگر نمی‌خواهید از KV استفاده کنید، بخش `[[kv_namespaces]]` و `[triggers]` را از `wrangler.toml` حذف یا کامنت کنید.

---

## راه‌اندازی سلف‌هاست (حالت تک‌کاربره + KV + Cron)

اگر می‌خواهید یک اسنپ‌شات دائمی از حساب خودتان در KV داشته باشید (مثلاً برای لینک مستقیم `calendar.ics?key=...`):

```bash
cd cf/lms
npx wrangler kv namespace create LMS
# شناسه تولیدشده را در wrangler.toml قرار دهید

npx wrangler secret put TOKEN_SECRET
npx wrangler secret put ACCESS_KEY
npx wrangler secret put LMS_USER
npx wrangler secret put LMS_PASS
npx wrangler deploy
```

---

## تست محلی

```bash
# تست پارسر Worker در برابر فیکسچرهای محلی
node cf/lms/test-fixtures.mjs

# بررسی باندل Worker بدون دیپلوی
cd cf/lms && npx wrangler deploy --dry-run
```
