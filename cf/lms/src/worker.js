// Semyad Unofficial Public API — Cloudflare Worker v3.0.0
// سامانه سمیاد دانشگاه ملی مهارت آذربایجان شرقی (lms17.tvu.ac.ir & lms*.tvu.ac.ir)
//
// Two auth modes:
//   1. Public Multi-Tenant (Stateless): POST /api/v1/auth/login or /auth/cookie
//      -> AES-256-GCM Bearer token (smyd1...) -> 1-3 subrequest modular scraping + Cache API.
//   2. Self-Host Single-User (Legacy): x-access-key / ?key= -> KV snapshot + cron refresh.

import { Client, crawl, SemyadError, DEFAULT_HOST } from "./lms.js";
import {
  build, buildIcs, buildReport, nextSessions, tehranToday,
  parseProfileHtml, parseCoursesHtml, parseTermsHtml, parseSessionsListHtml,
  parseCourseDetailHtml, parseSessionDetailHtml, parseTablesHtml,
  parseTicketsHtml, parseChatsHtml, baseUrl,
} from "./parse.js";
import { sha256, sameHash, sealToken, openToken, resolveHost } from "./crypto.js";
import { buildOpenApiSpec, scalarDocsHtml } from "./openapi.js";
import APP_HTML from "../app.html";

const SNAPSHOT_KEY = "snapshot:v1";
const COOKIE_KEY = "session:v1";
const LOCK_KEY = "refresh:lock";
const TOKEN_TTL_SEC = 6 * 3600; // 6 hours
const CACHE_TTL_SEC = 120; // 2 minutes per-user edge cache

// Lightweight per-isolate login rate limiter (10 attempts / 60s per IP).
const loginBuckets = new Map();
function checkLoginRateLimit(req) {
  const ip = req.headers.get("cf-connecting-ip") || "local";
  const now = Date.now();
  const windowMs = 60_000;
  let list = loginBuckets.get(ip) || [];
  list = list.filter((t) => now - t < windowMs);
  if (list.length >= 10) {
    loginBuckets.set(ip, list);
    return false;
  }
  list.push(now);
  loginBuckets.set(ip, list);
  if (loginBuckets.size > 500) {
    for (const [k, v] of loginBuckets) {
      if (!v.length || now - v[v.length - 1] >= windowMs) loginBuckets.delete(k);
    }
  }
  return true;
}

function corsHeaders(extra = {}) {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "authorization, x-access-key, content-type",
    "access-control-allow-methods": "GET, POST, PUT, OPTIONS",
    "access-control-max-age": "86400",
    ...extra,
  };
}

function json(obj, status = 200, extra = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: corsHeaders({
      "content-type": "application/json; charset=utf-8",
      ...extra,
    }),
  });
}

function errJson(message, code = "BAD_REQUEST", status = 400, extra = {}) {
  return json({ ok: false, error: message, code, ...extra }, status);
}

function textResp(body, contentType, extra = {}) {
  return new Response(body, {
    headers: corsHeaders({ "content-type": contentType, ...extra }),
  });
}

function tokenSecret(env) {
  return env.TOKEN_SECRET || env.ACCESS_KEY || "";
}

async function shortHash(input) {
  const bytes = await sha256(input);
  let hex = "";
  for (let i = 0; i < 12; i++) hex += bytes[i].toString(16).padStart(2, "0");
  return hex;
}

function parseCookieInput(raw) {
  const s = String(raw || "").trim();
  if (!s) return {};
  if (!s.includes("=")) return { session: s };
  const cookies = {};
  for (const part of s.split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0) {
      const k = part.slice(0, eq).trim();
      const v = part.slice(eq + 1).trim();
      if (k && v) cookies[k] = v;
    }
  }
  return cookies;
}

async function resolveAuth(req, url, env) {
  const authHeader = req.headers.get("authorization") || "";
  let bearer = authHeader.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : "";
  if (!bearer && (url.pathname === "/api/v1/calendar.ics" || url.pathname === "/api/v1/report.md")) {
    bearer = url.searchParams.get("token") || "";
  }

  if (bearer) {
    const secret = tokenSecret(env);
    if (!secret) {
      throw new SemyadError("TOKEN_SECRET is not configured on this Worker", "SERVER_MISCONFIGURED", 500);
    }
    const payload = await openToken(bearer, secret);
    if (!payload) {
      throw new SemyadError("Invalid or malformed Bearer token", "UNAUTHORIZED", 401);
    }
    if (payload.exp && Date.now() / 1000 > payload.exp) {
      throw new SemyadError("Token has expired — please log in again", "SESSION_EXPIRED", 401);
    }
    const host = resolveHost(payload.host, env);
    if (!host) {
      throw new SemyadError("Token host is not allowed", "INVALID_HOST", 400);
    }
    const cacheId = await shortHash(`${host}:${payload.cookies?.session || JSON.stringify(payload.cookies)}`);
    return {
      mode: "bearer",
      host,
      cookies: payload.cookies,
      exp: payload.exp,
      cacheId,
    };
  }

  const key = req.headers.get("x-access-key") || url.searchParams.get("key") || "";
  if (key && env.ACCESS_KEY) {
    const ok = sameHash(await sha256(key), await sha256(env.ACCESS_KEY));
    if (ok) return { mode: "legacy", host: resolveHost(env.DEFAULT_HOST, env) || DEFAULT_HOST };
    throw new SemyadError("Invalid access key", "UNAUTHORIZED", 401);
  }

  return null;
}

// ------------------------------------------------------------------ Legacy KV snapshot

async function refreshSnapshot(env, { reason = "manual" } = {}) {
  if (!env.LMS) {
    throw new SemyadError("KV binding LMS is not configured", "SERVER_MISCONFIGURED", 500);
  }
  const locked = await env.LMS.get(LOCK_KEY);
  if (locked) return { skipped: "refresh already in flight" };
  await env.LMS.put(LOCK_KEY, "1", { expirationTtl: 180 });
  const t0 = Date.now();
  const host = resolveHost(env.DEFAULT_HOST, env) || DEFAULT_HOST;
  try {
    const stored = await env.LMS.get(COOKIE_KEY, "json");
    let client = new Client({ host, cookies: stored?.cookies || {} });
    let authMethod = "cookie";
    if (!stored?.cookies || !(await client.isLoggedIn())) {
      if (!env.LMS_USER || !env.LMS_PASS) {
        throw new SemyadError(
          "No valid KV session cookie and LMS_USER/LMS_PASS secrets are not set",
          "SESSION_EXPIRED",
          401
        );
      }
      client = new Client({ host });
      await client.login(env.LMS_USER, env.LMS_PASS);
      authMethod = "password";
    }
    const stats = await crawl(client);
    const built = build(stats.pages, new Date(), host);
    const now = new Date().toISOString();
    const snap = {
      refreshed_at: now,
      reason,
      auth: authMethod,
      host,
      duration_ms: Date.now() - t0,
      requests: stats.requests,
      data: built.data,
      ics: buildIcs(built.sessions, host),
      report: buildReport(built.data, built.sessions, built.events, built.courses),
    };
    await env.LMS.put(SNAPSHOT_KEY, JSON.stringify(snap));
    await env.LMS.put(COOKIE_KEY, JSON.stringify({ cookies: client.cookies, host, updated_at: now }));
    return {
      ok: true,
      refreshed_at: now,
      auth: authMethod,
      duration_ms: snap.duration_ms,
      requests: stats.requests,
      courses: built.courses.length,
      sessions: built.sessions.length,
    };
  } finally {
    await env.LMS.delete(LOCK_KEY);
  }
}

async function getSnapshot(env, ctx) {
  if (!env.LMS) {
    throw new SemyadError("KV binding LMS is not configured", "SERVER_MISCONFIGURED", 500);
  }
  const snap = await env.LMS.get(SNAPSHOT_KEY, "json");
  const maxAgeMin = Number(env.MAX_AGE_MINUTES || 360);
  if (!snap) {
    await refreshSnapshot(env, { reason: "cold-start" });
    return await env.LMS.get(SNAPSHOT_KEY, "json");
  }
  const ageMin = (Date.now() - Date.parse(snap.refreshed_at)) / 60000;
  if (ageMin > maxAgeMin && ctx?.waitUntil) {
    ctx.waitUntil(refreshSnapshot(env, { reason: "stale-while-revalidate" }).catch(() => {}));
  }
  return snap;
}

// ------------------------------------------------------------------ Shared filters

function filterSessions(list, url) {
  let out = list;
  if (url.searchParams.get("upcoming") === "1") {
    const today = tehranToday();
    out = out.filter((s) => (s.gregorian || "") >= today);
  }
  const cid = url.searchParams.get("course_id");
  if (cid) out = out.filter((s) => String(s.course_id) === String(cid));
  const cname = url.searchParams.get("course");
  if (cname) out = out.filter((s) => (s.course_name || "").includes(cname));
  const from = url.searchParams.get("from");
  if (from) out = out.filter((s) => (s.gregorian || "") >= from);
  const to = url.searchParams.get("to");
  if (to) out = out.filter((s) => (s.gregorian || "") <= to);
  return out;
}

// ------------------------------------------------------------------ Edge Cache helper (Bearer mode)

async function withUserCache(req, url, auth, ctx, fetcher) {
  const bypass = url.searchParams.get("nocache") === "1";
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const cacheUrl = new URL(`https://semyad-cache.internal/${auth.cacheId}${url.pathname}${url.search}`);
  const cacheReq = new Request(cacheUrl.toString(), { method: "GET" });

  if (!bypass && cache) {
    const hit = await cache.match(cacheReq);
    if (hit) {
      const headers = new Headers(hit.headers);
      headers.set("x-semyad-cache", "HIT");
      return new Response(hit.body, { status: hit.status, headers });
    }
  }

  const res = await fetcher();
  if (!bypass && cache && res.status === 200) {
    const headers = new Headers(res.headers);
    headers.set("cache-control", `private, max-age=${CACHE_TTL_SEC}`);
    headers.set("x-semyad-cache", "MISS");
    const toStore = new Response(res.clone().body, { status: res.status, headers });
    if (ctx?.waitUntil) ctx.waitUntil(cache.put(cacheReq, toStore));
    return new Response(res.body, { status: res.status, headers });
  }
  return res;
}

// ------------------------------------------------------------------ Bearer mode handlers

async function handleBearerRequest(req, url, auth, ctx) {
  const p = url.pathname;
  const client = new Client({ host: auth.host, cookies: auth.cookies });

  if (p === "/api/v1/auth/me") {
    const valid = await client.isLoggedIn();
    return json({
      ok: true,
      mode: "bearer",
      host: auth.host,
      valid,
      expires_at: auth.exp ? new Date(auth.exp * 1000).toISOString() : null,
    });
  }

  if (p === "/api/v1/meta") {
    return json({
      mode: "bearer",
      host: auth.host,
      stateless: true,
      cache_ttl_seconds: CACHE_TTL_SEC,
      expires_at: auth.exp ? new Date(auth.exp * 1000).toISOString() : null,
    });
  }

  // Live join endpoint (NEVER cached)
  const joinMatch = /^\/api\/v1\/sessions\/(\d+)\/join$/.exec(p);
  if (joinMatch) {
    const sid = joinMatch[1];
    let cid = url.searchParams.get("course_id") || "";
    if (!cid) {
      const sessPage = await client.getPanel("/student/mycourses?deprecated-dashboard=sessions");
      const list = parseSessionsListHtml(sessPage.body, [], auth.host);
      const found = list.find((s) => String(s.session_id) === sid);
      if (found) cid = found.course_id;
    }
    const res = await client.joinSession(sid, cid);
    if (res && res.url) {
      return json({ ok: true, session_id: sid, course_id: cid, url: res.url, raw: res });
    }
    return errJson(
      res?.error || res?.message || "جلسه هنوز شروع نشده یا به پایان رسیده است",
      "SESSION_NOT_STARTED",
      409,
      { session_id: sid, course_id: cid, raw: res }
    );
  }

  // Course chats (live, uncached)
  const chatsMatch = /^\/api\/v1\/courses\/(\d+)\/chats$/.exec(p);
  if (chatsMatch) {
    const cid = chatsMatch[1];
    const data = await client.getCourseChats(cid);
    const messages = parseChatsHtml(data?.htmlChats || []);
    return json({ course_id: cid, count: messages.length, messages });
  }

  // Cached modular read endpoints
  return withUserCache(req, url, auth, ctx, async () => {
    if (p === "/api/v1/profile") {
      const r = await client.getPanel("/student/edit-profile");
      return json({ host: auth.host, student: parseProfileHtml(r.body) });
    }

    if (p === "/api/v1/courses") {
      const term = url.searchParams.get("term");
      const path = term
        ? `/student/mycourses?selected_passed_term=${encodeURIComponent(term)}`
        : "/student/mycourses";
      const r = await client.getPanel(path);
      const terms = parseTermsHtml(r.body);
      const courses = parseCoursesHtml(r.body, auth.host);
      return json({
        host: auth.host,
        semester: terms.semester,
        terms: terms.items,
        count: courses.length,
        courses,
      });
    }

    const courseMatch = /^\/api\/v1\/courses\/(\d+)$/.exec(p);
    if (courseMatch) {
      const cid = courseMatch[1];
      const [coursesRes, detailRes] = await Promise.all([
        client.getPanel("/student/mycourses"),
        client.getPanel(`/student/course-${cid}`),
      ]);
      const courseList = parseCoursesHtml(coursesRes.body, auth.host);
      const detail = parseCourseDetailHtml(detailRes.body, cid, courseList, auth.host);
      return json({ host: auth.host, course: detail });
    }

    if (p === "/api/v1/sessions" || p === "/api/v1/next" || p === "/api/v1/calendar.ics") {
      const [coursesRes, sessRes] = await Promise.all([
        client.getPanel("/student/mycourses"),
        client.getPanel("/student/mycourses?deprecated-dashboard=sessions"),
      ]);
      const courseList = parseCoursesHtml(coursesRes.body, auth.host);
      const allSess = parseSessionsListHtml(sessRes.body, courseList, auth.host);

      if (p === "/api/v1/next") {
        const limit = Math.max(1, Math.min(50, Number(url.searchParams.get("limit") || 5)));
        return json({
          host: auth.host,
          now: new Date().toISOString(),
          sessions: nextSessions(allSess, limit),
        });
      }
      if (p === "/api/v1/calendar.ics") {
        return textResp(buildIcs(allSess, auth.host), "text/calendar; charset=utf-8", {
          "content-disposition": 'inline; filename="semyad-schedule.ics"',
        });
      }
      const filtered = filterSessions(allSess, url);
      return json({ host: auth.host, count: filtered.length, sessions: filtered });
    }

    const sessDetailMatch = /^\/api\/v1\/sessions\/(\d+)$/.exec(p);
    if (sessDetailMatch) {
      const sid = sessDetailMatch[1];
      let cid = url.searchParams.get("course_id") || "";
      const [coursesRes, sessListRes] = await Promise.all([
        client.getPanel("/student/mycourses"),
        cid ? Promise.resolve(null) : client.getPanel("/student/mycourses?deprecated-dashboard=sessions"),
      ]);
      const courseList = parseCoursesHtml(coursesRes.body, auth.host);
      if (!cid && sessListRes) {
        const list = parseSessionsListHtml(sessListRes.body, courseList, auth.host);
        const found = list.find((s) => String(s.session_id) === sid);
        if (found) cid = found.course_id;
      }
      if (!cid) {
        return errJson("Session not found (pass ?course_id= if it belongs to another term)", "NOT_FOUND", 404);
      }
      const detailRes = await client.getPanel(`/student/course-${cid}-session-${sid}`);
      const detail = parseSessionDetailHtml(detailRes.body, cid, sid, courseList, auth.host);
      return json({ host: auth.host, session: detail });
    }

    if (p === "/api/v1/homeworks") {
      const r = await client.getPanel("/student/mycourses?deprecated-dashboard=homeworks");
      const items = parseTablesHtml(r.body);
      return json({ host: auth.host, count: items.length, homeworks: items });
    }

    if (p === "/api/v1/exams") {
      const r = await client.getPanel("/student/mycourses?deprecated-dashboard=quizes");
      const items = parseTablesHtml(r.body);
      return json({ host: auth.host, count: items.length, exams: items });
    }

    if (p === "/api/v1/certificates") {
      const r = await client.getPanel("/student/certificates");
      const items = parseTablesHtml(r.body);
      return json({ host: auth.host, count: items.length, certificates: items });
    }

    if (p === "/api/v1/tickets") {
      const r = await client.getPanel("/student/support-list");
      const items = parseTicketsHtml(r.body);
      return json({ host: auth.host, count: items.length, tickets: items });
    }

    if (p === "/api/v1/report.md") {
      const [profRes, coursesRes, sessRes] = await Promise.all([
        client.getPanel("/student/edit-profile"),
        client.getPanel("/student/mycourses"),
        client.getPanel("/student/mycourses?deprecated-dashboard=sessions"),
      ]);
      const terms = parseTermsHtml(coursesRes.body);
      const courseList = parseCoursesHtml(coursesRes.body, auth.host);
      const sessList = parseSessionsListHtml(sessRes.body, courseList, auth.host);
      const data = {
        source: baseUrl(auth.host),
        host: auth.host,
        student: parseProfileHtml(profRes.body),
        terms: terms.labels,
        semester: terms.semester,
        departments: [],
        course_codes_semiad: [],
      };
      return textResp(buildReport(data, sessList, [], courseList), "text/markdown; charset=utf-8");
    }

    if (p === "/api/v1/all") {
      const [profRes, coursesRes, sessRes, hwRes, exRes, certRes, tickRes] = await Promise.all([
        client.getPanel("/student/edit-profile"),
        client.getPanel("/student/mycourses"),
        client.getPanel("/student/mycourses?deprecated-dashboard=sessions"),
        client.getPanel("/student/mycourses?deprecated-dashboard=homeworks"),
        client.getPanel("/student/mycourses?deprecated-dashboard=quizes"),
        client.getPanel("/student/certificates"),
        client.getPanel("/student/support-list"),
      ]);
      const terms = parseTermsHtml(coursesRes.body);
      const courseList = parseCoursesHtml(coursesRes.body, auth.host);
      const sessList = parseSessionsListHtml(sessRes.body, courseList, auth.host);
      return json({
        scraped_at: new Date().toISOString().slice(0, 10),
        source: baseUrl(auth.host),
        host: auth.host,
        student: parseProfileHtml(profRes.body),
        terms: terms.labels,
        semester: terms.semester,
        courses: courseList,
        sessions: sessList,
        homeworks: parseTablesHtml(hwRes.body),
        exams: parseTablesHtml(exRes.body),
        certificates: parseTablesHtml(certRes.body),
        tickets: parseTicketsHtml(tickRes.body),
      });
    }

    return errJson("Endpoint not found", "NOT_FOUND", 404);
  });
}

// ------------------------------------------------------------------ Legacy mode handlers

async function handleLegacyRequest(req, url, env, ctx) {
  const p = url.pathname;

  if (p === "/api/v1/auth/me") {
    return json({ ok: true, mode: "legacy", host: resolveHost(env.DEFAULT_HOST, env) || DEFAULT_HOST });
  }

  if (p === "/api/v1/refresh" && req.method === "POST") {
    return json(await refreshSnapshot(env, { reason: "manual" }));
  }

  if (p === "/api/v1/session" && req.method === "PUT") {
    if (!env.LMS) return errJson("KV binding LMS is not configured", "SERVER_MISCONFIGURED", 500);
    const body = await req.json().catch(() => ({}));
    const cookies = body.cookies || parseCookieInput(body.cookie || body.session);
    if (!cookies || !Object.keys(cookies).length) {
      return errJson("Send { session: '<cookie>' } or { cookies: { session: '...' } }", "BAD_REQUEST", 400);
    }
    const host = resolveHost(body.host || env.DEFAULT_HOST, env) || DEFAULT_HOST;
    await env.LMS.put(COOKIE_KEY, JSON.stringify({ cookies, host, updated_at: new Date().toISOString() }));
    const res = body.refresh === false ? { ok: true, saved: true }
      : await refreshSnapshot(env, { reason: "session-upload" });
    return json(res);
  }

  // Live join / chats in legacy mode using stored KV cookie
  const joinMatch = /^\/api\/v1\/sessions\/(\d+)\/join$/.exec(p);
  if (joinMatch) {
    const sid = joinMatch[1];
    const stored = env.LMS ? await env.LMS.get(COOKIE_KEY, "json") : null;
    if (!stored?.cookies) {
      return errJson("No active KV session cookie — refresh or upload session first", "SESSION_EXPIRED", 401);
    }
    const snap = await getSnapshot(env, ctx);
    const found = (snap.data.sessions || []).find((s) => String(s.session_id) === sid);
    const cid = url.searchParams.get("course_id") || found?.course_id || "";
    const client = new Client({ host: stored.host || snap.host || DEFAULT_HOST, cookies: stored.cookies });
    const res = await client.joinSession(sid, cid);
    if (res && res.url) return json({ ok: true, session_id: sid, course_id: cid, url: res.url, raw: res });
    return errJson(
      res?.error || res?.message || "جلسه هنوز شروع نشده یا به پایان رسیده است",
      "SESSION_NOT_STARTED",
      409,
      { session_id: sid, course_id: cid, raw: res }
    );
  }

  const chatsMatch = /^\/api\/v1\/courses\/(\d+)\/chats$/.exec(p);
  if (chatsMatch) {
    const cid = chatsMatch[1];
    const stored = env.LMS ? await env.LMS.get(COOKIE_KEY, "json") : null;
    if (!stored?.cookies) return errJson("No active KV session cookie", "SESSION_EXPIRED", 401);
    const client = new Client({ host: stored.host || DEFAULT_HOST, cookies: stored.cookies });
    const data = await client.getCourseChats(cid);
    const messages = parseChatsHtml(data?.htmlChats || []);
    return json({ course_id: cid, count: messages.length, messages });
  }

  if (req.method !== "GET") return errJson("Method not allowed", "BAD_REQUEST", 405);

  const snap = await getSnapshot(env, ctx);
  const d = snap.data;

  if (p === "/api/v1/meta") {
    return json({
      mode: "legacy",
      host: snap.host || DEFAULT_HOST,
      refreshed_at: snap.refreshed_at,
      age_minutes: Math.round((Date.now() - Date.parse(snap.refreshed_at)) / 60000),
      auth: snap.auth,
      reason: snap.reason,
      duration_ms: snap.duration_ms,
      requests: snap.requests,
      counts: {
        courses: d.courses.length,
        sessions: d.sessions.length,
        calendar_events: d.calendar_events.length,
      },
    });
  }

  if (p === "/api/v1/profile") return json({ host: snap.host || DEFAULT_HOST, student: d.student });
  if (p === "/api/v1/courses") {
    return json({
      host: snap.host || DEFAULT_HOST,
      semester: d.semester,
      terms: d.terms,
      count: d.courses.length,
      courses: d.courses,
    });
  }

  const courseMatch = /^\/api\/v1\/courses\/(\d+)$/.exec(p);
  if (courseMatch) {
    const cid = courseMatch[1];
    const c = (d.courses || []).find((x) => String(x.id) === cid);
    if (!c) return errJson("Course not found", "NOT_FOUND", 404);
    const courseSessions = (d.sessions || []).filter((s) => String(s.course_id) === cid);
    return json({ host: snap.host || DEFAULT_HOST, course: { ...c, sessions: courseSessions } });
  }

  if (p === "/api/v1/sessions") {
    const list = filterSessions(d.sessions || [], url);
    return json({ refreshed_at: snap.refreshed_at, count: list.length, sessions: list });
  }

  const sessMatch = /^\/api\/v1\/sessions\/(\d+)$/.exec(p);
  if (sessMatch) {
    const sid = sessMatch[1];
    const found = (d.sessions || []).find((s) => String(s.session_id) === sid);
    if (!found) return errJson("Session not found", "NOT_FOUND", 404);
    return json({ host: snap.host || DEFAULT_HOST, session: found });
  }

  if (p === "/api/v1/next") {
    const limit = Math.max(1, Math.min(50, Number(url.searchParams.get("limit") || 5)));
    return json({
      refreshed_at: snap.refreshed_at,
      now: new Date().toISOString(),
      sessions: nextSessions(d.sessions || [], limit),
    });
  }

  if (p === "/api/v1/homeworks") return json({ count: (d.homeworks || []).length, homeworks: d.homeworks || [] });
  if (p === "/api/v1/exams") return json({ count: (d.exams || []).length, exams: d.exams || [] });
  if (p === "/api/v1/certificates") return json({ count: (d.certificates || []).length, certificates: d.certificates || [] });
  if (p === "/api/v1/tickets") return json({ count: (d.tickets || []).length, tickets: d.tickets || [] });
  if (p === "/api/v1/all") return json(d);

  if (p === "/api/v1/calendar.ics") {
    return textResp(snap.ics, "text/calendar; charset=utf-8", {
      "content-disposition": 'inline; filename="semyad-schedule.ics"',
    });
  }
  if (p === "/api/v1/report.md") {
    return textResp(snap.report, "text/markdown; charset=utf-8");
  }

  return errJson("Endpoint not found", "NOT_FOUND", 404);
}

// ------------------------------------------------------------------ Worker entrypoint

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const p = url.pathname;

    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }

    // Public UI, docs & health endpoints
    if (p === "/" || p === "/app" || p === "/index.html") {
      return textResp(APP_HTML, "text/html; charset=utf-8");
    }
    if (p === "/docs" || p === "/docs/") {
      return textResp(scalarDocsHtml("/openapi.json"), "text/html; charset=utf-8");
    }
    if (p === "/openapi.json") {
      return json(buildOpenApiSpec(url.origin));
    }
    if (p === "/health") {
      return json({
        ok: true,
        service: "semyad-api",
        university: "دانشگاه ملی مهارت آذربایجان شرقی",
        default_host: env.DEFAULT_HOST || DEFAULT_HOST,
        version: "3.0.0",
        docs: `${url.origin}/docs`,
        openapi: `${url.origin}/openapi.json`,
      });
    }

    try {
      // Public auth endpoints (stateless AES-256-GCM token issuance)
      if (p === "/api/v1/auth/login" && req.method === "POST") {
        if (!checkLoginRateLimit(req)) {
          return errJson("Too many login attempts — please wait a minute", "RATE_LIMITED", 429);
        }
        const secret = tokenSecret(env);
        if (!secret) {
          return errJson("TOKEN_SECRET is not configured on this Worker", "SERVER_MISCONFIGURED", 500);
        }
        const body = await req.json().catch(() => ({}));
        const username = String(body.username || "").trim();
        const password = String(body.password || "");
        if (!username || !password) {
          return errJson("username and password are required", "BAD_REQUEST", 400);
        }
        const host = resolveHost(body.host, env);
        if (!host) {
          return errJson("Host is not in the allowed Semyad domains (lms*.tvu.ac.ir)", "INVALID_HOST", 400);
        }
        const client = new Client({ host });
        await client.login(username, password);
        const iat = Math.floor(Date.now() / 1000);
        const exp = iat + TOKEN_TTL_SEC;
        const token = await sealToken({ host, cookies: client.cookies, iat, exp }, secret);
        return json({
          ok: true,
          token,
          token_type: "Bearer",
          host,
          expires_in: TOKEN_TTL_SEC,
          expires_at: new Date(exp * 1000).toISOString(),
        });
      }

      if (p === "/api/v1/auth/cookie" && req.method === "POST") {
        const secret = tokenSecret(env);
        if (!secret) {
          return errJson("TOKEN_SECRET is not configured on this Worker", "SERVER_MISCONFIGURED", 500);
        }
        const body = await req.json().catch(() => ({}));
        const cookies = body.cookies || parseCookieInput(body.cookie || body.session);
        if (!cookies || !Object.keys(cookies).length) {
          return errJson("cookie (or cookies object) is required", "BAD_REQUEST", 400);
        }
        const host = resolveHost(body.host, env);
        if (!host) {
          return errJson("Host is not in the allowed Semyad domains (lms*.tvu.ac.ir)", "INVALID_HOST", 400);
        }
        const client = new Client({ host, cookies });
        if (!(await client.isLoggedIn())) {
          return errJson("Provided Semyad cookie is invalid or expired", "SESSION_EXPIRED", 401);
        }
        const iat = Math.floor(Date.now() / 1000);
        const exp = iat + TOKEN_TTL_SEC;
        const token = await sealToken({ host, cookies: client.cookies, iat, exp }, secret);
        return json({
          ok: true,
          token,
          token_type: "Bearer",
          host,
          expires_in: TOKEN_TTL_SEC,
          expires_at: new Date(exp * 1000).toISOString(),
        });
      }

      if (!p.startsWith("/api/v1/")) {
        return errJson("Not found", "NOT_FOUND", 404);
      }

      const auth = await resolveAuth(req, url, env);
      if (!auth) {
        return errJson(
          "Authentication required: send Authorization: Bearer <token> or x-access-key",
          "UNAUTHORIZED",
          401
        );
      }

      if (auth.mode === "bearer") {
        if (req.method !== "GET") {
          return errJson("Method not allowed in Bearer mode", "BAD_REQUEST", 405);
        }
        return await handleBearerRequest(req, url, auth, ctx);
      }

      return await handleLegacyRequest(req, url, env, ctx);
    } catch (err) {
      if (err instanceof SemyadError) {
        return errJson(err.message, err.code, err.status);
      }
      console.error("Worker unhandled error:", err);
      return errJson("Internal server error", "UPSTREAM_ERROR", 500);
    }
  },

  async scheduled(_event, env, ctx) {
    if (env.LMS && (env.LMS_USER || (await env.LMS.get(COOKIE_KEY)))) {
      ctx.waitUntil(refreshSnapshot(env, { reason: "cron" }).catch((e) => console.error("cron refresh:", e)));
    }
  },
};
