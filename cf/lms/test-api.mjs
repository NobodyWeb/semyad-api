// Smoke-test the deployed worker (reads the key from .access-key, never prints it).
import { readFileSync } from "node:fs";

const BASE = process.env.LMS_API || "https://lms-tvu-api.master-armin-yt.workers.dev";
const KEY = readFileSync(new URL(".access-key", import.meta.url), "utf8").trim();
const H = { "x-access-key": KEY };

const t0 = Date.now();
const res = await fetch(`${BASE}/api/v1/meta?refresh=1`, { headers: H });
const body = await res.json();
console.log("status :", res.status, `(${Date.now() - t0} ms)`);
console.log("meta   :", JSON.stringify({
  ok: body.ok, login: body.login, requests: body.requests,
  duration_s: body.duration_s, counts: body.counts, error: body.error,
}, null, 2));

const s = await (await fetch(`${BASE}/api/v1/sessions?upcoming=1&limit=3`, { headers: H })).json();
console.log("next   :", s.count, "shown");
for (const x of s.sessions) {
  console.log("        ", x.date_fa_short, x.time, "|", x.course_name, "|", x.status);
}

const ics = await (await fetch(`${BASE}/api/v1/calendar.ics`, { headers: H })).text();
console.log("ics    :", ics.split("\r\n").length, "lines,", ics.includes("BEGIN:VEVENT"));

const noKey = await fetch(`${BASE}/api/v1/meta`);
console.log("no-key :", noKey.status, (await noKey.json()).error);

const health = await (await fetch(`${BASE}/health`)).json();
console.log("health :", JSON.stringify(health));

const page = await fetch(`${BASE}/`);
const html = await page.text();
console.log("demo   :", page.status, html.length, "bytes,", html.includes("کلاس‌های"));
