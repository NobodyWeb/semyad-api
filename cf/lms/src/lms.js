// HTTP client for Semyad (سامانه سمیاد دانشگاه ملی مهارت — lms*.tvu.ac.ir).
// Works in Cloudflare Workers and Node >= 20 (fetch + headers.getSetCookie).

import { todayJalali } from "./jalali.js";
import { monthWindow } from "./parse.js";

export const DEFAULT_HOST = "lms17.tvu.ac.ir";
export const BASE = `https://${DEFAULT_HOST}`;

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
  + "(KHTML, like Gecko) Chrome/122.0 Safari/537.36";

// Pages needed for a full snapshot crawl. Uses /student/mycourses (auto-current term).
export const STATIC = [
  ["mycourses", "/student/mycourses"],
  ["sessions", "/student/mycourses?deprecated-dashboard=sessions"],
  ["homeworks", "/student/mycourses?deprecated-dashboard=homeworks"],
  ["quizes", "/student/mycourses?deprecated-dashboard=quizes"],
  ["certificates", "/student/certificates"],
  ["calendar", "/student/calendar"],
  ["support-list", "/student/support-list"],
  ["support-new", "/student/support-new"],
  ["edit-profile", "/student/edit-profile"],
];

export class SemyadError extends Error {
  constructor(message, code = "UPSTREAM_ERROR", status = 502) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export class Client {
  constructor({ host = DEFAULT_HOST, cookies = {}, fetchImpl, timeoutMs = 15000 } = {}) {
    this.host = host;
    this.base = `https://${host}`;
    this.cookies = { ...cookies };
    // Called as a method of globalThis: workerd's fetch throws
    // "Illegal invocation" when `this` is anything else.
    this.fetch = fetchImpl || ((url, opts) => globalThis.fetch(url, opts));
    this.timeoutMs = timeoutMs;
    this.requests = 0;
  }

  cookieHeader() {
    return Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join("; ");
  }

  absorb(res) {
    const list = typeof res.headers.getSetCookie === "function"
      ? res.headers.getSetCookie()
      : (res.headers.get("set-cookie") || "").split(/,(?=[^;=]+=)/);
    for (const raw of list) {
      if (!raw) continue;
      const pair = raw.split(";")[0];
      const eq = pair.indexOf("=");
      if (eq > 0) {
        const name = pair.slice(0, eq).trim();
        const value = pair.slice(eq + 1).trim();
        if (value === "" || /deleted/i.test(raw)) delete this.cookies[name];
        else this.cookies[name] = value;
      }
    }
  }

  async req(path, { method = "GET", body, redirect = "follow" } = {}) {
    const headers = {
      "user-agent": UA,
      "accept-language": "fa-IR,fa;q=0.9",
      "x-requested-with": "XMLHttpRequest",
      accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    };
    const cookie = this.cookieHeader();
    if (cookie) headers.cookie = cookie;
    if (body) headers["content-type"] = "application/x-www-form-urlencoded";
    this.requests++;
    const opts = { method, headers, body, redirect };
    if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
      opts.signal = AbortSignal.timeout(this.timeoutMs);
    }
    try {
      const res = await this.fetch(this.base + path, opts);
      this.absorb(res);
      return res;
    } catch (err) {
      if (err?.name === "TimeoutError" || err?.name === "AbortError") {
        throw new SemyadError("Semyad server timed out", "UPSTREAM_TIMEOUT", 504);
      }
      throw new SemyadError(`Upstream request failed: ${err?.message || err}`, "UPSTREAM_ERROR", 502);
    }
  }

  async get(path) {
    const res = await this.req(path);
    return { status: res.status, body: await res.text() };
  }

  async getPanel(path) {
    const r = await this.get(path);
    if (!r.body.includes("پنل دانشجو") && /name=["']?password/i.test(r.body)) {
      throw new SemyadError("Semyad session expired — please log in again", "SESSION_EXPIRED", 401);
    }
    return r;
  }

  async login(user, pass) {
    await this.get("/login");
    for (let attempt = 0; attempt < 2; attempt++) {
      const form = new URLSearchParams({ username: user, password: pass, login: "true" });
      const res = await this.req("/login", { method: "POST", body: form.toString(), redirect: "manual" });
      if ([301, 302, 303].includes(res.status)) break;
      await new Promise((r) => setTimeout(r, 700));
    }
    const panel = await this.get("/student/");
    if (!panel.body.includes("پنل دانشجو")) {
      throw new SemyadError("Invalid username or password (did not reach student panel)",
        "INVALID_CREDENTIALS", 401);
    }
    return panel.body;
  }

  async isLoggedIn() {
    const r = await this.get("/student/");
    return r.body.includes("پنل دانشجو");
  }

  async joinSession(sessionId, courseId = "") {
    const basePath = courseId
      ? `/student/course-${courseId}-session-${sessionId}`
      : `/student/mycourses`;
    const res = await this.req(`${basePath}?cmd=join-session&session=${encodeURIComponent(sessionId)}`);
    const raw = await res.text();
    try {
      return JSON.parse(raw);
    } catch {
      if (/name=["']?password/i.test(raw)) {
        throw new SemyadError("Semyad session expired", "SESSION_EXPIRED", 401);
      }
      return { error: "unexpected upstream response", raw: raw.slice(0, 200) };
    }
  }

  async getCourseChats(courseId) {
    const body = new URLSearchParams({ course_id: String(courseId) }).toString();
    const res = await this.req(`/student/course-${courseId}?ajax=true&cmd=get-course-chats`, {
      method: "POST",
      body,
    });
    const raw = await res.text();
    try {
      return JSON.parse(raw);
    } catch {
      if (/name=["']?password/i.test(raw)) {
        throw new SemyadError("Semyad session expired", "SESSION_EXPIRED", 401);
      }
      return { htmlChats: [] };
    }
  }
}

/** Run async tasks with a concurrency limit. */
async function mapPool(items, concurrency, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

/**
 * Fetch every page the full parser needs, using bounded concurrency and
 * respecting Cloudflare Workers' subrequest budget.
 */
export async function crawl(client, { concurrency = 5, maxSubrequests = 46, onPage } = {}) {
  const pages = {};
  const put = (name, html) => {
    pages[name] = html;
    if (onPage) onPage(name, html.length);
  };

  await mapPool(STATIC, concurrency, async ([name, path]) => {
    const r = await client.get(path);
    put(name, r.body);
  });
  pages["mycourses-current"] = pages.mycourses;
  if (!pages.mycourses) throw new SemyadError("Course list page is empty", "UPSTREAM_ERROR", 502);

  const courseIds = [...new Set([...pages.mycourses.matchAll(/(course-\d+)(?=["'])/g)]
    .map((m) => m[1]))];
  await mapPool(courseIds, concurrency, async (id) => {
    if (client.requests >= maxSubrequests) return;
    const r = await client.get(`/student/${id}`);
    put(id, r.body);
  });

  const sessionIds = new Set([...(pages.sessions || "").matchAll(/course-\d+-session-\d+/g)].map((m) => m[0]));
  for (const id of courseIds) {
    for (const m of (pages[id] || "").matchAll(/course-\d+-session-\d+/g)) sessionIds.add(m[0]);
  }
  const [jy, jm] = todayJalali();
  const months = monthWindow(jy, jm);
  const sessBudget = Math.max(0, maxSubrequests - client.requests - months.length);
  const sessList = [...sessionIds].sort().slice(0, sessBudget);

  await mapPool(sessList, concurrency, async (id) => {
    const r = await client.get(`/student/${id}`);
    put(id, r.body);
  });

  await mapPool(months, concurrency, async ([y, m]) => {
    if (client.requests >= maxSubrequests) return;
    const r = await client.get(`/student/calendar?calendar=true&month=${m}&year=${y}`);
    put(`calendar-${y}-${String(m).padStart(2, "0")}`, r.body);
  });

  return {
    pages,
    requests: client.requests,
    courses: courseIds.length,
    sessions: sessList.length,
    months: months.length,
  };
}
