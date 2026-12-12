// OpenAPI 3.1.0 specification & Scalar interactive docs for Semyad API.

export function buildOpenApiSpec(origin = "https://lms-tvu-api.master-armin-yt.workers.dev") {
  const bearerSec = [{ BearerAuth: [] }, { AccessKeyHeader: [] }, { AccessKeyQuery: [] }];
  const errResp = {
    description: "Error response",
    content: {
      "application/json": {
        schema: { $ref: "#/components/schemas/ErrorResponse" },
      },
    },
  };

  return {
    openapi: "3.1.0",
    info: {
      title: "Semyad Unofficial Public API — سامانه سمیاد دانشگاه ملی مهارت آذربایجان شرقی",
      version: "3.0.0",
      description:
        "API غیررسمی و عمومی برای سامانه آموزش مجازی سمیاد (دانشگاه ملی مهارت آذربایجان شرقی و سایر واحدهای `lms*.tvu.ac.ir`).\n\n"
        + "### احراز هویت (Stateless Multi-Tenant)\n"
        + "1. با `POST /api/v1/auth/login` (نام کاربری و رمز عبور سمیاد) یا `POST /api/v1/auth/cookie` (کوکی `session`) یک توکن رمزنگاری‌شده (`smyd1...`) دریافت کنید.\n"
        + "2. توکن را در هدر `Authorization: Bearer <token>` بفرستید.\n"
        + "3. هیچ رمز عبور یا کوکی کاربری در سرور ذخیره نمی‌شود؛ توکن فقط با AES-256-GCM در سمت Worker رمزگشایی می‌شود.\n\n"
        + "### حالت سلف‌هاست تک‌کاربره (Legacy)\n"
        + "در صورت تنظیم `ACCESS_KEY` در Cloudflare Worker، ارسال `x-access-key` یا `?key=` روی اسنپ‌شات KV همچنان پشتیبانی می‌شود.",
      license: { name: "MIT" },
    },
    servers: [
      { url: origin, description: "Current Worker" },
    ],
    tags: [
      { name: "System", description: "سلامت سرویس و مستندات" },
      { name: "Auth", description: "ورود و مدیریت توکن بی‌حالت سمیاد" },
      { name: "Student", description: "پروفایل، درس‌ها، جلسات و لینک کلاس آنلاین" },
      { name: "Academic", description: "تکالیف، آزمون‌ها، گواهینامه‌ها و تیکت‌ها" },
      { name: "Export", description: "خروجی تقویم iCalendar و گزارش Markdown" },
      { name: "Self-Host Admin", description: "عملیات اسنپ‌شات KV در حالت تک‌کاربره" },
    ],
    components: {
      securitySchemes: {
        BearerAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "smyd1",
          description: "Stateless AES-256-GCM encrypted Semyad session token from /api/v1/auth/login or /api/v1/auth/cookie",
        },
        AccessKeyHeader: {
          type: "apiKey",
          in: "header",
          name: "x-access-key",
          description: "Legacy single-user access key (self-hosted KV snapshot mode)",
        },
        AccessKeyQuery: {
          type: "apiKey",
          in: "query",
          name: "key",
          description: "Legacy single-user access key via query param (handy for calendar.ics subscriptions)",
        },
      },
      schemas: {
        ErrorResponse: {
          type: "object",
          required: ["ok", "error", "code"],
          properties: {
            ok: { type: "boolean", example: false },
            error: { type: "string", example: "Authentication required" },
            code: {
              type: "string",
              enum: [
                "INVALID_CREDENTIALS",
                "SESSION_EXPIRED",
                "INVALID_HOST",
                "UNAUTHORIZED",
                "FORBIDDEN",
                "RATE_LIMITED",
                "UPSTREAM_ERROR",
                "UPSTREAM_TIMEOUT",
                "NOT_FOUND",
                "SESSION_NOT_STARTED",
                "BAD_REQUEST",
                "SERVER_MISCONFIGURED",
              ],
            },
          },
        },
        LoginRequest: {
          type: "object",
          required: ["username", "password"],
          properties: {
            username: { type: "string", description: "کد دانشجویی یا کد ملی در سامانه سمیاد" },
            password: { type: "string", format: "password" },
            host: {
              type: "string",
              default: "lms17.tvu.ac.ir",
              description: "دامنه واحد دانشگاهی (مطابق الگوی lms*.tvu.ac.ir)",
            },
          },
        },
        CookieRequest: {
          type: "object",
          required: ["cookie"],
          properties: {
            cookie: { type: "string", description: "مقدار کوکی session (یا کل هدر Cookie)" },
            host: { type: "string", default: "lms17.tvu.ac.ir" },
          },
        },
        AuthResponse: {
          type: "object",
          properties: {
            ok: { type: "boolean", example: true },
            token: { type: "string", example: "smyd1...." },
            token_type: { type: "string", example: "Bearer" },
            host: { type: "string", example: "lms17.tvu.ac.ir" },
            expires_in: { type: "integer", example: 21600 },
            expires_at: { type: "string", format: "date-time" },
          },
        },
        Course: {
          type: "object",
          properties: {
            id: { type: "string" },
            name: { type: "string" },
            lms_code: { type: "string" },
            type: { type: "string" },
            teacher: { type: "string" },
            url: { type: "string", format: "uri" },
          },
        },
        Session: {
          type: "object",
          properties: {
            course_id: { type: "string" },
            session_id: { type: "string" },
            course_name: { type: "string" },
            teacher: { type: "string" },
            title: { type: "string" },
            date_fa: { type: "string" },
            date_fa_short: { type: "string" },
            gregorian: { type: "string", example: "2026-12-13" },
            time: { type: "string", example: "11:00" },
            end_time: { type: "string", example: "12:30" },
            duration: { type: "string", example: "01:30" },
            status: { type: "string" },
            recordings: { type: "integer" },
            recording_list: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  title: { type: "string" },
                  url: { type: "string" },
                  duration: { type: "string" },
                },
              },
            },
            url: { type: "string", format: "uri" },
          },
        },
      },
    },
    paths: {
      "/health": {
        get: {
          tags: ["System"],
          summary: "بررسی سلامت سرویس",
          responses: { "200": { description: "OK" } },
        },
      },
      "/api/v1/auth/login": {
        post: {
          tags: ["Auth"],
          summary: "ورود با نام کاربری و رمز عبور سمیاد",
          description: "ورود مستقیم به سامانه سمیاد و صدور توکن رمزنگاری‌شده بی‌حالت (بدون ذخیره رمز عبور در سرور).",
          requestBody: {
            required: true,
            content: { "application/json": { schema: { $ref: "#/components/schemas/LoginRequest" } } },
          },
          responses: {
            "200": {
              description: "توکن با موفقیت صادر شد",
              content: { "application/json": { schema: { $ref: "#/components/schemas/AuthResponse" } } },
            },
            "401": errResp,
            "429": errResp,
          },
        },
      },
      "/api/v1/auth/cookie": {
        post: {
          tags: ["Auth"],
          summary: "دریافت توکن با کوکی session مرورگر",
          description: "مناسب برای جلوگیری از خروج نشست مرورگر (چون سمیاد تک‌نشستی است).",
          requestBody: {
            required: true,
            content: { "application/json": { schema: { $ref: "#/components/schemas/CookieRequest" } } },
          },
          responses: {
            "200": {
              description: "توکن با موفقیت صادر شد",
              content: { "application/json": { schema: { $ref: "#/components/schemas/AuthResponse" } } },
            },
            "401": errResp,
          },
        },
      },
      "/api/v1/auth/me": {
        get: {
          tags: ["Auth"],
          summary: "بررسی اعتبار توکن و مشخصات نشست",
          security: bearerSec,
          responses: { "200": { description: "اطلاعات نشست معتبر" }, "401": errResp },
        },
      },
      "/api/v1/profile": {
        get: {
          tags: ["Student"],
          summary: "پروفایل دانشجو",
          security: bearerSec,
          responses: { "200": { description: "اطلاعات دانشجو" }, "401": errResp },
        },
      },
      "/api/v1/courses": {
        get: {
          tags: ["Student"],
          summary: "لیست درس‌ها و ترم‌ها",
          security: bearerSec,
          parameters: [
            {
              name: "term",
              in: "query",
              required: false,
              schema: { type: "string" },
              description: "شناسه ترم گذشته (پارامتر selected_passed_term در سمیاد، مثلاً 3 یا 2)",
            },
            {
              name: "nocache",
              in: "query",
              required: false,
              schema: { type: "string", enum: ["1"] },
              description: "عبور از کش موقت Worker",
            },
          ],
          responses: { "200": { description: "لیست درس‌ها" }, "401": errResp },
        },
      },
      "/api/v1/courses/{id}": {
        get: {
          tags: ["Student"],
          summary: "جزئیات و جلسات یک درس خاص",
          security: bearerSec,
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "string" } },
          ],
          responses: { "200": { description: "اطلاعات درس و جلسات آن" }, "401": errResp },
        },
      },
      "/api/v1/courses/{id}/chats": {
        get: {
          tags: ["Student"],
          summary: "پیام‌ها و چت‌های درس",
          security: bearerSec,
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "string" } },
          ],
          responses: { "200": { description: "لیست پیام‌های درس" }, "401": errResp },
        },
      },
      "/api/v1/sessions": {
        get: {
          tags: ["Student"],
          summary: "لیست جلسات کلاس آنلاین",
          security: bearerSec,
          parameters: [
            { name: "upcoming", in: "query", schema: { type: "string", enum: ["1"] } },
            { name: "course_id", in: "query", schema: { type: "string" } },
            { name: "course", in: "query", schema: { type: "string" }, description: "فیلتر بخشی از نام درس" },
            { name: "from", in: "query", schema: { type: "string", example: "2026-12-01" } },
            { name: "to", in: "query", schema: { type: "string", example: "2026-12-31" } },
          ],
          responses: { "200": { description: "لیست جلسات" }, "401": errResp },
        },
      },
      "/api/v1/sessions/{id}": {
        get: {
          tags: ["Student"],
          summary: "جزئیات یک جلسه و فایل‌های ضبط‌شده",
          security: bearerSec,
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "string" } },
            {
              name: "course_id",
              in: "query",
              required: false,
              schema: { type: "string" },
              description: "در صورت ارسال، یک درخواست کمتر به سمیاد زده می‌شود",
            },
          ],
          responses: { "200": { description: "جزئیات جلسه + لیست فایل‌های ضبط‌شده" }, "404": errResp },
        },
      },
      "/api/v1/sessions/{id}/join": {
        get: {
          tags: ["Student"],
          summary: "دریافت لینک زنده ورود به اتاق کلاس آنلاین",
          security: bearerSec,
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "string" } },
            { name: "course_id", in: "query", required: false, schema: { type: "string" } },
          ],
          responses: {
            "200": { description: "آدرس اتاق کلاس آنلاین (وقتی جلسه در حال برگزاری است)" },
            "409": errResp,
            "404": errResp,
          },
        },
      },
      "/api/v1/next": {
        get: {
          tags: ["Student"],
          summary: "جلسات پیش‌رو (بر اساس ساعت رسمی تهران)",
          security: bearerSec,
          parameters: [
            { name: "limit", in: "query", schema: { type: "integer", default: 5, minimum: 1, maximum: 50 } },
          ],
          responses: { "200": { description: "جلسات بعدی" }, "401": errResp },
        },
      },
      "/api/v1/homeworks": {
        get: { tags: ["Academic"], summary: "تکالیف", security: bearerSec, responses: { "200": { description: "لیست تکالیف" } } },
      },
      "/api/v1/exams": {
        get: { tags: ["Academic"], summary: "آزمون‌ها", security: bearerSec, responses: { "200": { description: "لیست آزمون‌ها" } } },
      },
      "/api/v1/certificates": {
        get: { tags: ["Academic"], summary: "گواهینامه‌ها", security: bearerSec, responses: { "200": { description: "لیست گواهینامه‌ها" } } },
      },
      "/api/v1/tickets": {
        get: { tags: ["Academic"], summary: "تیکت‌های پشتیبانی", security: bearerSec, responses: { "200": { description: "لیست تیکت‌ها" } } },
      },
      "/api/v1/calendar.ics": {
        get: {
          tags: ["Export"],
          summary: "فایل تقویم iCalendar (RFC 5545)",
          security: bearerSec,
          responses: {
            "200": { description: "text/calendar", content: { "text/calendar": { schema: { type: "string" } } } },
          },
        },
      },
      "/api/v1/report.md": {
        get: {
          tags: ["Export"],
          summary: "گزارش کامل Markdown",
          security: bearerSec,
          responses: {
            "200": { description: "text/markdown", content: { "text/markdown": { schema: { type: "string" } } } },
          },
        },
      },
      "/api/v1/all": {
        get: {
          tags: ["Student"],
          summary: "تمام داده‌های دانشجو در یک پاسخ JSON",
          security: bearerSec,
          responses: { "200": { description: "خروجی کامل" } },
        },
      },
      "/api/v1/meta": {
        get: {
          tags: ["Self-Host Admin"],
          summary: "وضعیت اسنپ‌شات KV (حالت سلف‌هاست)",
          security: bearerSec,
          responses: { "200": { description: "متادیتای کش" } },
        },
      },
      "/api/v1/refresh": {
        post: {
          tags: ["Self-Host Admin"],
          summary: "به‌روزرسانی دستی اسنپ‌شات KV (حالت سلف‌هاست)",
          security: [{ AccessKeyHeader: [] }, { AccessKeyQuery: [] }],
          responses: { "200": { description: "اسنپ‌شات به‌روزرسانی شد" } },
        },
      },
      "/api/v1/session": {
        put: {
          tags: ["Self-Host Admin"],
          summary: "تزریق کوکی نشست برای حالت سلف‌هاست KV",
          security: [{ AccessKeyHeader: [] }, { AccessKeyQuery: [] }],
          responses: { "200": { description: "کوکی ذخیره شد" } },
        },
      },
    },
  };
}

export function scalarDocsHtml(specUrl = "/openapi.json") {
  return `<!doctype html>
<html lang="fa" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>مستندات API سامانه سمیاد — دانشگاه ملی مهارت آذربایجان شرقی</title>
  <style>
    body { margin: 0; font-family: Vazirmatn, system-ui, -apple-system, sans-serif; }
    .topbar {
      display: flex; align-items: center; justify-content: space-between;
      padding: 10px 18px; background: #0f172a; color: #e2e8f0; font-size: 13px;
      border-bottom: 1px solid #1e293b;
    }
    .topbar a { color: #38bdf8; text-decoration: none; margin-inline-start: 14px; }
    .topbar a:hover { text-decoration: underline; }
  </style>
</head>
<body>
  <div class="topbar">
    <div><strong>سامانه سمیاد API</strong> — دانشگاه ملی مهارت آذربایجان شرقی (v3.0)</div>
    <div>
      <a href="/">داشبورد و تست زنده</a>
      <a href="/openapi.json" target="_blank">OpenAPI JSON</a>
      <a href="https://github.com/NobodyWEB/semyad-api" target="_blank">GitHub (Self-Host)</a>
    </div>
  </div>
  <script id="api-reference" data-url="${specUrl}" data-configuration='{"theme":"purple","layout":"modern"}'></script>
  <script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference"></script>
</body>
</html>`;
}
