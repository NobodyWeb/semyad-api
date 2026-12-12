# Semyad API — سامانه سمیاد دانشگاه ملی مهارت آذربایجان شرقی

یک **REST API غیررسمی، عمومی و متن‌باز** برای سامانه آموزش مجازی **سمیاد** دانشگاه ملی مهارت آذربایجان شرقی (`https://lms17.tvu.ac.ir`) و سایر واحدهای دانشگاه ملی مهارت (`lms*.tvu.ac.ir`).

سامانه سمیاد به صورت رسمی API عمومی ندارد؛ این پروژه صفحات وب سمیاد را روی **Cloudflare Workers** به اندپوینت‌های تمیز JSON، فایل تقویم استاندارد iCalendar (`.ics`)، گزارش Markdown و لینک مستقیم ورود به کلاس آنلاین تبدیل می‌کند تا بتوانید در اپلیکیشن‌های موبایل، ربات‌های تلگرام، وب‌اپ‌ها و دستیارهای هوش مصنوعی (MCP) از آن استفاده کنید.

- **داشبورد و تست زنده:** `https://lms-tvu-api.master-armin-yt.workers.dev/`
- **مستندات تعاملی (Scalar / OpenAPI 3.1):** `https://lms-tvu-api.master-armin-yt.workers.dev/docs`
- **مخزن سلف‌هاست:** `https://github.com/NobodyWEB/semyad-api`

---

## ویژگی‌های کلیدی

- **معماری بی‌حالت (Stateless Multi-Tenant):** هیچ رمز عبور یا کوکی کاربری روی سرور ذخیره نمی‌شود. پس از ورود (`POST /api/v1/auth/login` یا `/api/v1/auth/cookie`)، نشست شما با **AES-256-GCM** رمزنگاری شده و به صورت توکن `Bearer` (`smyd1...`) به خودتان برگردانده می‌شود.
- **سریع و کم‌درخواست:** هر اندپوینت فقط ۱ تا ۳ درخواست به سمیاد می‌زند (به جای خزیدن کل سایت) و با Cloudflare Cache API برای ۲ دقیقه به صورت اختصاصی برای هر کاربر کش می‌شود.
- **پشتیبانی از چند واحد دانشگاهی:** پیش‌فرض `lms17.tvu.ac.ir` (آذربایجان شرقی)، با امکان ارسال هر دامنه مجاز مطابق الگوی `lms*.tvu.ac.ir` (دارای allowlist برای جلوگیری از SSRF).
- **لینک زنده ورود به کلاس:** دریافت مستقیم آدرس اتاق کلاس آنلاین از طریق `GET /api/v1/sessions/:id/join` و لیست فایل‌های ضبط‌شده جلسه در `GET /api/v1/sessions/:id`.
- **تقویم iCalendar استاندارد:** خروجی `calendar.ics` (RFC 5545 با منطقه زمانی `Asia/Tehran` و یادآور ۱۵ دقیقه قبل) قابل اشتراک‌گذاری در Google Calendar، Apple Calendar و Outlook.
- **دو حالت کاری:** حالت **عمومی (Bearer Token)** برای همه دانشجویان و حالت **سلف‌هاست تک‌کاربره (`x-access-key` + KV Snapshot + Cron)** برای استفاده شخصی.
- **SDK آماده بدون وابستگی:** فایل‌های آماده برای JavaScript/TypeScript (`sdk/js/`) و Python (`sdk/python/`).

---

## شروع سریع (Quickstart)

### ۱. دریافت توکن (cURL)

```bash
# ورود با نام کاربری و رمز عبور سمیاد (یا از /api/v1/auth/cookie برای جلوگیری از خروج نشست مرورگر استفاده کنید)
curl -X POST https://lms-tvu-api.master-armin-yt.workers.dev/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"username":"YOUR_STUDENT_ID","password":"YOUR_PASSWORD","host":"lms17.tvu.ac.ir"}'
```

### ۲. دریافت کلاس‌های پیش‌رو و درس‌ها

```bash
curl https://lms-tvu-api.master-armin-yt.workers.dev/api/v1/next?limit=5 \
  -H "Authorization: Bearer smyd1...."

curl https://lms-tvu-api.master-armin-yt.workers.dev/api/v1/courses \
  -H "Authorization: Bearer smyd1...."
```

### ۳. استفاده با JavaScript / TypeScript SDK

فایل [sdk/js/semyad.js](sdk/js/semyad.js) (و تایپ‌های [sdk/js/semyad.d.ts](sdk/js/semyad.d.ts)) را در پروژه خود کپی کنید:

```js
import { SemyadClient } from "./sdk/js/semyad.js";

const client = new SemyadClient();
await client.login("YOUR_STUDENT_ID", "YOUR_PASSWORD", "lms17.tvu.ac.ir");

const { courses } = await client.courses();
const { sessions } = await client.next(5);
console.log(courses, sessions);
```

### ۴. استفاده با Python SDK

فایل [sdk/python/semyad.py](sdk/python/semyad.py) هیچ وابستگی خارجی ندارد:

```python
from sdk.python.semyad import SemyadClient

client = SemyadClient()
client.login("YOUR_STUDENT_ID", "YOUR_PASSWORD", host="lms17.tvu.ac.ir")

print(client.profile())
print(client.next(limit=3))
```

---

## لیست اندپوینت‌ها

| متد | مسیر | توضیح |
|---|---|---|
| `GET` | `/health` | وضعیت سلامت سرویس |
| `GET` | `/docs` | مستندات تعاملی Scalar |
| `GET` | `/openapi.json` | فایل OpenAPI 3.1.0 |
| `POST` | `/api/v1/auth/login` | ورود با یوزر/پسورد سمیاد و دریافت توکن `Bearer` |
| `POST` | `/api/v1/auth/cookie` | ورود با کوکی `session` مرورگر (بدون خروج نشست مرورگر) |
| `GET` | `/api/v1/auth/me` | بررسی اعتبار توکن |
| `GET` | `/api/v1/profile` | اطلاعات پروفایل دانشجو |
| `GET` | `/api/v1/courses` | لیست درس‌ها و ترم‌ها (پشتیبانی از `?term=<id>`) |
| `GET` | `/api/v1/courses/:id` | جزئیات و جلسات یک درس خاص |
| `GET` | `/api/v1/courses/:id/chats` | پیام‌ها و چت‌های درس |
| `GET` | `/api/v1/sessions` | لیست جلسات (فیلترها: `upcoming=1`, `course_id`, `course`, `from`, `to`) |
| `GET` | `/api/v1/sessions/:id` | جزئیات جلسه + لیست فایل‌های ضبط‌شده (`recording_list`) |
| `GET` | `/api/v1/sessions/:id/join` | دریافت لینک زنده ورود به اتاق کلاس آنلاین |
| `GET` | `/api/v1/next` | جلسات پیش‌رو بر اساس ساعت رسمی تهران (`?limit=5`) |
| `GET` | `/api/v1/homeworks` | تکالیف |
| `GET` | `/api/v1/exams` | آزمون‌ها |
| `GET` | `/api/v1/certificates` | گواهینامه‌ها |
| `GET` | `/api/v1/tickets` | تیکت‌های پشتیبانی |
| `GET` | `/api/v1/calendar.ics` | تقویم iCalendar (`.ics`) |
| `GET` | `/api/v1/report.md` | گزارش کامل Markdown |
| `GET` | `/api/v1/all` | تمام داده‌ها در یک درخواست |

---

## سلف‌هاست روی Cloudflare Workers (رایگان)

می‌توانید این API را در کمتر از ۲ دقیقه روی اکانت کلودفلر خودتان دیپلوی کنید:

```bash
git clone https://github.com/NobodyWEB/semyad-api.git
cd semyad-api/cf/lms

# ۱. ورود به کلودفلر
npx wrangler login

# ۲. ساخت کلید رمزنگاری توکن‌های Bearer (الزامی)
npx wrangler secret put TOKEN_SECRET

# ۳. دیپلوی Worker
npx wrangler deploy
```

برای فعال‌سازی حالت اختیاری **تک‌کاربره با کش KV و Cron**، راهنمای کامل [cf/lms/README.md](cf/lms/README.md) را ببینید.

---

## اجرای محلی با Python و MCP Server

برای اجرای محلی یا اتصال به دستیارهای هوش مصنوعی (مثل Claude Desktop / Cursor / Antigravity):

```bash
pip install -r requirements.txt

# خزیدن و تولید فایل‌های data/
SEMYAD_USER="YOUR_ID" SEMYAD_PASS="YOUR_PASS" python scrape/crawl.py
python scrape/parse.py

# اجرای API محلی روی پورت 8765
python scrape/api.py

# یا اجرای MCP Server
python scrape/mcp_server.py
```

---

## مجوز

منتشرشده تحت مجوز [MIT](LICENSE). این پروژه یک ابزار غیررسمی و متن‌باز است و هیچ وابستگی رسمی به دانشگاه ملی مهارت ندارد.
