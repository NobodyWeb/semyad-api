// Turn crawled Semyad (TVU LMS) HTML pages into structured JSON, ICS, and Markdown.
// Supports both full-crawl snapshots (legacy/single-user) and modular single-page
// parsing (public multi-tenant API).

import { parse, findAll, find, text, tableRows, norm, classes } from "./html.js";
import {
  MONTHS, fa2en, parseFaDate, jalaliToGregorian, hhmmAdd, parseDuration, isoDate,
} from "./jalali.js";

export const DEFAULT_HOST = "lms17.tvu.ac.ir";

export function baseUrl(host = DEFAULT_HOST) {
  return `https://${host}/student/`;
}

function getTree(html, cache) {
  if (!html) return null;
  if (!cache) return parse(html);
  let t = cache.get(html);
  if (!t) {
    t = parse(html);
    cache.set(html, t);
  }
  return t;
}

function resolveHref(href, base) {
  if (!href) return "";
  if (/^https?:\/\//i.test(href)) return href;
  if (href.startsWith("/")) return new URL(href, base).toString();
  return base + href;
}

// ------------------------------------------------------------------ single-page parsers

export function parseProfileHtml(html, cache) {
  const root = getTree(html, cache);
  if (!root) return {};
  const out = {};
  for (const inp of findAll(root, "input")) {
    const n = inp.attrs.name;
    if (n && n !== "avatar") out[n] = norm(inp.attrs.value || "");
  }
  const name = out.first_name;
  delete out.first_name;
  const last = out.last_name;
  delete out.last_name;
  out.full_name = `${name || ""} ${last || ""}`.trim();
  return out;
}

export function parseTermsHtml(html, cache) {
  const root = getTree(html, cache);
  if (!root) return { items: [], labels: [], semester: "" };
  const items = [];
  for (const sel of findAll(root, "select")) {
    const onchange = sel.attrs.onchange || "";
    if (!onchange.includes("changeTerm")) continue;
    for (const opt of findAll(sel, "option")) {
      const id = String(opt.attrs.value || "").trim();
      const raw = norm(text(opt)).replace(/^ترم\s*-\s*/, "").trim();
      if (!raw) continue;
      const current = "selected" in opt.attrs;
      items.push({ id, code: raw, current });
    }
    if (items.length) break;
  }
  const labels = items.map((t) => (t.current ? `${t.code} (جاری)` : t.code));
  const cur = items.find((t) => t.current) || items[0];
  return { items, labels, semester: cur ? cur.code : "" };
}

export function parseCoursesHtml(html, host = DEFAULT_HOST, cache) {
  const root = getTree(html, cache);
  if (!root) return [];
  const base = baseUrl(host);
  const out = [];
  for (const box of findAll(root, "div", "card-box")) {
    const h4 = find(box, "h4");
    const link = h4 ? find(h4, "a") : null;
    const href = link ? link.attrs.href || "" : "";
    if (!href.startsWith("course-")) continue;
    const title = norm(text(h4));
    const m = /(.+?)\s*-\s*(\d+)$/.exec(title);
    const name = m ? m[1] : title;
    const code = m ? m[2] : "";
    const badge = find(box, "span", "badge");
    const teacher = find(box, "p", "text-muted");
    out.push({
      id: href.replace("course-", ""),
      name: norm(name),
      lms_code: code,
      type: badge ? norm(text(badge)) : "",
      teacher: teacher ? norm(text(teacher)) : "",
      url: base + href,
    });
  }
  return out;
}

export function parseRecordings(root, host = DEFAULT_HOST) {
  if (!root) return [];
  const base = baseUrl(host);
  const out = [];
  for (const t of findAll(root, "table")) {
    const { headers, rows } = tableRows(t);
    if (!headers.some((h) => h.includes("فایل ضبط شده"))) continue;
    const idx = {};
    headers.forEach((h, i) => { if (!(h in idx)) idx[h] = i; });
    const titleI = headers.findIndex((h) => h.includes("عنوان"));
    const durI = headers.findIndex((h) => h.includes("مدت"));
    for (const r of rows) {
      const cells = r.map((c) => norm(c.text));
      const links = r.flatMap((c) => c.links);
      const title = titleI >= 0 ? (cells[titleI] ?? "") : (cells[1] ?? cells[0] ?? "");
      const url = links[0] ? resolveHref(links[0], base) : "";
      const duration = durI >= 0 ? (cells[durI] ?? "") : "";
      if (title || url) out.push({ title, url, duration });
    }
  }
  return out;
}

export function sessionsFromTable(html, cache) {
  const out = [];
  const root = getTree(html, cache);
  if (!root) return out;
  for (const t of findAll(root, "table")) {
    const { headers, rows } = tableRows(t);
    if (!headers.includes("عنوان جلسه") && !headers.includes("عنوان آزمون")) continue;
    const idx = {};
    headers.forEach((h, i) => { if (!(h in idx)) idx[h] = i; });
    const titleI = "عنوان جلسه" in idx ? idx["عنوان جلسه"] : (idx["عنوان آزمون"] ?? 0);
    const dateI = "تاریخ جلسه" in idx ? idx["تاریخ جلسه"]
      : ("تاریخ ازمون" in idx ? idx["تاریخ ازمون"] : titleI + 1);
    const durI = "مدت زمان" in idx ? idx["مدت زمان"] : dateI + 1;
    const stI = "وضعیت" in idx ? idx["وضعیت"] : durI + 1;
    for (const r of rows) {
      const cells = r.map((c) => norm(c.text));
      const links = r.flatMap((c) => c.links);
      out.push({
        course_name: "نام درس" in idx ? cells[idx["نام درس"]] ?? "" : "",
        course_code: "کد درس" in idx ? cells[idx["کد درس"]] ?? "" : "",
        title: cells[titleI] ?? "",
        date_fa: cells[dateI] ?? "",
        duration: cells[durI] ?? "",
        status: cells[stI] ?? "",
        link: links[0] || "",
      });
    }
  }
  return out;
}

function enrichSession(s, byId, host = DEFAULT_HOST) {
  const base = baseUrl(host);
  const c = byId?.get(s.course_id);
  if (c) {
    s.course_name = c.name;
    s.teacher = c.teacher || "";
  } else {
    s.course_name = s.course_name || s.course_title || "";
    s.teacher = s.teacher || "";
  }
  const fa = parseFaDate(s.date_fa);
  if (fa) {
    s.gregorian = isoDate(jalaliToGregorian(fa.jy, fa.jm, fa.jd));
    s.time = fa.hm || "";
    s.end_time = hhmmAdd(fa.hm, parseDuration(s.duration));
  }
  s.date_fa_short = (s.date_fa || "").replace(/\s*ساعت.*$/, "").trim();
  if (!s.url && s.course_id && s.session_id) {
    s.url = `${base}course-${s.course_id}-session-${s.session_id}`;
  }
  delete s.page;
  delete s.course_title;
  return s;
}

function sortSessions(list) {
  return list.sort((a, b) =>
    String(a.gregorian || "").localeCompare(String(b.gregorian || ""))
    || String(a.time || "").padStart(5, "0").localeCompare(String(b.time || "").padStart(5, "0"))
    || String(a.title || "").localeCompare(String(b.title || ""))
  );
}

/**
 * Parse `/student/mycourses?deprecated-dashboard=sessions` into normalized session objects.
 * Allows fetching all sessions in 1–2 upstream HTTP requests.
 */
export function parseSessionsListHtml(html, courseList = [], host = DEFAULT_HOST) {
  const base = baseUrl(host);
  const byId = new Map(courseList.map((c) => [c.id, c]));
  const rows = sessionsFromTable(html);
  const out = [];
  for (const r of rows) {
    const m = /course-(\d+)-session-(\d+)/.exec(r.link || "");
    const course_id = m ? m[1] : "";
    const session_id = m ? m[2] : "";
    const rec = {
      course_id,
      session_id,
      course_name: r.course_name || "",
      title: r.title,
      date_fa: r.date_fa,
      duration: fa2en(r.duration || ""),
      status: r.status,
      url: r.link ? resolveHref(r.link, base) : "",
    };
    out.push(enrichSession(rec, byId, host));
  }
  return sortSessions(out);
}

export function parseSessionDetailHtml(html, courseId, sessionId, courseList = [], host = DEFAULT_HOST, cache) {
  const root = getTree(html, cache);
  if (!root) return null;
  const base = baseUrl(host);
  const h4 = find(root, "h4", "card-title");
  const title = h4 ? norm(text(h4)) : "";
  const cut = title.indexOf(">");
  const courseTitle = cut === -1 ? title : title.slice(0, cut);
  const sessTitle = cut === -1 ? "" : title.slice(cut + 1);
  const body = text(root);
  const dm = /تاریخ شروع:\s*(.+)/.exec(body);
  const du = /مدت زمان:\s*(\d{1,2}:\d{2})/.exec(fa2en(body));
  const badge = findAll(root, "span", "badge")
    .filter((b) => (b.attrs.class || "").includes("badge-"))[0];
  const recordingList = parseRecordings(root, host);
  const byId = new Map(courseList.map((c) => [c.id, c]));
  const rec = {
    url: `${base}course-${courseId}-session-${sessionId}`,
    course_title: norm(courseTitle),
    title: norm(sessTitle) || title,
    course_id: String(courseId),
    session_id: String(sessionId),
    date_fa: dm ? norm(dm[1]) : "",
    duration: du ? du[1] : "",
    status: badge ? norm(text(badge)) : "",
    recordings: recordingList.length,
    recording_list: recordingList,
  };
  return enrichSession(rec, byId, host);
}

export function parseCourseDetailHtml(html, courseId, courseList = [], host = DEFAULT_HOST) {
  const root = parse(html);
  const base = baseUrl(host);
  const byId = new Map(courseList.map((c) => [c.id, c]));
  const existing = byId.get(String(courseId));
  const h4 = find(root, "h4", "card-title");
  const rawTitle = h4 ? norm(text(h4)) : "";
  const rawSessions = sessionsFromTable(html).map((r) => {
    const m = /course-(\d+)-session-(\d+)/.exec(r.link || "");
    return enrichSession({
      course_id: m ? m[1] : String(courseId),
      session_id: m ? m[2] : "",
      course_name: existing?.name || r.course_name || rawTitle,
      title: r.title,
      date_fa: r.date_fa,
      duration: fa2en(r.duration || ""),
      status: r.status,
      url: r.link ? resolveHref(r.link, base) : "",
    }, byId, host);
  });
  return {
    id: String(courseId),
    name: existing?.name || rawTitle,
    lms_code: existing?.lms_code || "",
    type: existing?.type || "",
    teacher: existing?.teacher || "",
    url: `${base}course-${courseId}`,
    sessions: sortSessions(rawSessions),
  };
}

export function parseTablesHtml(html, cache) {
  const root = getTree(html, cache);
  if (!root) return [];
  const res = [];
  for (const t of findAll(root, "table")) {
    const { headers, rows } = tableRows(t);
    if (headers.length && rows.length) {
      res.push({
        headers,
        rows: rows.map((row) => {
          const o = {};
          headers.forEach((h, i) => { o[h] = norm(row[i]?.text ?? ""); });
          return o;
        }),
      });
    }
  }
  return res;
}

export function parseTicketsHtml(html, cache) {
  const root = getTree(html, cache);
  if (!root) return [];
  const out = [];
  for (const t of findAll(root, "table")) {
    const { headers, rows } = tableRows(t);
    if (!headers.includes("عنوان")) continue;
    for (const r of rows) {
      const links = r.flatMap((c) => c.links);
      const row = {};
      headers.forEach((h, i) => { row[h] = norm(r[i]?.text ?? ""); });
      row.link = links[0] || "";
      out.push(row);
    }
  }
  return out;
}

export function parseChatsHtml(htmlChats) {
  if (!Array.isArray(htmlChats)) return [];
  return htmlChats.map((frag) => {
    const root = parse(String(frag || ""));
    const full = norm(text(root));
    const authorEl = find(root, "strong") || find(root, "b") || find(root, "h5");
    const timeEl = find(root, "small") || find(root, "time");
    return {
      author: authorEl ? norm(text(authorEl)) : "",
      time: timeEl ? norm(text(timeEl)) : "",
      text: full,
    };
  }).filter((m) => m.text);
}

// ------------------------------------------------------------------ full-crawl helpers

export function profile(pages, cache) {
  return parseProfileHtml(pages["edit-profile"], cache);
}

export function courses(pages, host = DEFAULT_HOST, cache) {
  return parseCoursesHtml(pages["mycourses-current"] || pages["mycourses"], host, cache);
}

export function calendarEvents(pages, cache) {
  const seen = new Map();
  const names = Object.keys(pages).filter((n) => n.startsWith("calendar-")).sort();
  for (const name of names) {
    for (const ev of sessionsFromTable(pages[name], cache)) {
      if (!ev.title || !ev.date_fa) continue;
      const key = `${ev.link}|${ev.date_fa}`;
      if (seen.has(key)) continue;
      ev.source_page = name;
      seen.set(key, ev);
    }
  }
  return [...seen.values()].sort((a, b) => {
    const pa = parseFaDate(a.date_fa) || { jy: 0, jm: 0, jd: 0, hm: "" };
    const pb = parseFaDate(b.date_fa) || { jy: 0, jm: 0, jd: 0, hm: "" };
    return (pa.jy - pb.jy) || (pa.jm - pb.jm) || (pa.jd - pb.jd)
      || String(pa.hm).localeCompare(String(pb.hm));
  });
}

export function sessions(pages, host = DEFAULT_HOST, cache) {
  const base = baseUrl(host);
  const out = [];
  for (const name of Object.keys(pages).filter((n) => /^course-\d+-session-\d+$/.test(n))) {
    const root = getTree(pages[name], cache);
    const h4 = find(root, "h4", "card-title");
    const title = h4 ? norm(text(h4)) : "";
    const cut = title.indexOf(">");
    const courseTitle = cut === -1 ? title : title.slice(0, cut);
    const sessTitle = cut === -1 ? "" : title.slice(cut + 1);
    const body = text(root);
    const recordingList = parseRecordings(root, host);
    const rec = {
      page: name,
      url: base + name,
      course_title: norm(courseTitle),
      title: norm(sessTitle) || title,
      course_id: name.split("-")[1],
      session_id: name.split("-").pop(),
    };
    const dm = /تاریخ شروع:\s*(.+)/.exec(body);
    rec.date_fa = dm ? norm(dm[1]) : "";
    const du = /مدت زمان:\s*(\d{1,2}:\d{2})/.exec(fa2en(body));
    rec.duration = du ? du[1] : "";
    const badge = findAll(root, "span", "badge")
      .filter((b) => (b.attrs.class || "").includes("badge-"))[0];
    rec.status = badge ? norm(text(badge)) : "";
    rec.recordings = recordingList.length;
    if (recordingList.length) rec.recording_list = recordingList;
    out.push(rec);
  }
  return out.sort((a, b) => (a.date_fa < b.date_fa ? -1 : a.date_fa > b.date_fa ? 1
    : a.title < b.title ? -1 : a.title > b.title ? 1 : 0));
}

export function tablesNamed(pages, name, cache) {
  return parseTablesHtml(pages[name], cache);
}

export function tickets(pages, cache) {
  return parseTicketsHtml(pages["support-list"], cache);
}

export function semiadCourses(pages, cache) {
  const html = pages["support-new"];
  if (!html) return [];
  const out = [];
  for (const opt of findAll(getTree(html, cache), "option")) {
    const txt = norm(text(opt));
    if (/\s-\s\d{6}$/.test(txt)) {
      const cut = txt.lastIndexOf(" - ");
      out.push({ name: txt.slice(0, cut), semiad_code: txt.slice(cut + 3) });
    }
  }
  return out;
}

export function departments(pages, cache) {
  const html = pages["support-new"];
  if (!html) return [];
  const set = new Set();
  for (const opt of findAll(getTree(html, cache), "option")) {
    const txt = norm(text(opt));
    if (txt.startsWith("College/") || txt.startsWith("Exam/")) {
      set.add(txt.slice(txt.indexOf("/") + 1));
    }
  }
  return [...set].sort();
}

export function build(pages, now = new Date(), host = DEFAULT_HOST) {
  // Per-call parse cache (no module-level memory leak across Worker requests).
  const cache = new Map();
  const base = baseUrl(host);
  const courseList = courses(pages, host, cache);
  const sess = sessions(pages, host, cache);
  const events = calendarEvents(pages, cache);
  const byId = new Map(courseList.map((c) => [c.id, c]));

  for (const s of sess) enrichSession(s, byId, host);
  sortSessions(sess);

  for (const e of events) {
    const fa = parseFaDate(e.date_fa);
    if (fa) {
      e.gregorian = isoDate(jalaliToGregorian(fa.jy, fa.jm, fa.jd));
      e.time = fa.hm || "";
    }
    const cid = e.link.startsWith("course-") ? e.link.split("-")[1] : "";
    const c = byId.get(cid);
    e.course_name = c ? c.name : "";
    e.teacher = c ? c.teacher : "";
    e.url = e.link ? base + e.link : "";
  }
  events.sort((a, b) => String(a.gregorian || "").localeCompare(String(b.gregorian || ""))
    || String(a.time || "").localeCompare(String(b.time || "")));

  const parsedTerms = parseTermsHtml(pages["mycourses-current"] || pages["mycourses"], cache);
  const sem = parsedTerms.semester
    || (/(\d{3}-\d{3})/.exec(String(pages["mycourses-current"] || pages["mycourses"] || ""))?.[1] ?? "");

  const data = {
    scraped_at: now.toISOString().slice(0, 10),
    source: base,
    host,
    student: profile(pages, cache),
    departments: departments(pages, cache),
    terms: parsedTerms.labels,
    semester: sem,
    courses: courseList,
    course_codes_semiad: semiadCourses(pages, cache),
    sessions: sess,
    calendar_events: events,
    exams: tablesNamed(pages, "quizes", cache),
    homeworks: tablesNamed(pages, "homeworks", cache),
    certificates: tablesNamed(pages, "certificates", cache),
    tickets: tickets(pages, cache),
  };
  return { data, sessions: sess, events, courses: courseList, sem };
}

// ------------------------------------------------------------------ iCalendar
function icsEsc(t) {
  return String(t).replace(/\\/g, "\\\\").replace(/;/g, "\\;")
    .replace(/,/g, "\\,").replace(/\n/g, "\\n");
}

export function foldIcs(line) {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return [line];
  const out = [];
  let cur = "";
  let limit = 75;
  let first = true;
  for (const ch of line) {
    if (enc.encode(cur + ch).length > limit) {
      out.push(first ? cur : " " + cur);
      cur = "";
      limit = 74;
      first = false;
    }
    cur += ch;
  }
  out.push(first ? cur : " " + cur);
  return out;
}

export function buildIcs(sessions_, host = DEFAULT_HOST) {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0",
    "PRODID:-//semyad-api//student schedule//FA", "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH", "X-WR-CALNAME:کلاس‌های آنلاین سامانه سمیاد — دانشگاه ملی مهارت آذربایجان شرقی",
    "X-WR-TIMEZONE:Asia/Tehran", "BEGIN:VTIMEZONE", "TZID:Asia/Tehran",
    "BEGIN:STANDARD", "DTSTART:19700101T000000", "TZOFFSETFROM:+0330",
    "TZOFFSETTO:+0330", "TZNAME:+0330", "END:STANDARD", "END:VTIMEZONE"];
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  for (const s of sessions_) {
    if (!s.gregorian || !s.time) continue;
    const date = s.gregorian.replace(/-/g, "");
    const start = `${date}T${s.time.replace(":", "")}00`;
    const end = `${date}T${(s.end_time || s.time).replace(":", "")}00`;
    lines.push("BEGIN:VEVENT", `UID:${s.session_id}-${date}@${host}`,
      `DTSTAMP:${stamp}`, `DTSTART;TZID=Asia/Tehran:${start}`,
      `DTEND;TZID=Asia/Tehran:${end}`,
      `SUMMARY:${icsEsc(`${s.course_name} – ${s.title}`)}`,
      `DESCRIPTION:${icsEsc(`استاد: ${s.teacher || ""}\nمدت: ${s.duration}\nوضعیت: ${s.status}\nلینک: ${s.url}`)}`,
      `URL:${s.url}`, "STATUS:CONFIRMED", "TRANSP:OPAQUE", "BEGIN:VALARM",
      "TRIGGER:-PT15M", "ACTION:DISPLAY",
      `DESCRIPTION:${icsEsc("کلاس آنلاین تا ۱۵ دقیقه دیگر آغاز می‌شود")}`,
      "END:VALARM", "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.flatMap(foldIcs).join("\r\n") + "\r\n";
}

export function buildReport(data, sess, events, courseList) {
  const st = data.student || {};
  const dept = (data.departments || [])[0] || "";
  const sem = data.semester || "";
  const termsLine = (data.terms || []).join("، ") || sem;
  const out = [
    `# سامانه سمیاد — دانشگاه ملی مهارت آذربایجان شرقی${sem ? ` (ترم ${sem})` : ""}`,
    "",
    `- **نام:** ${st.full_name || ""}`,
    ...(dept ? [`- **دانشکده:** ${dept}`] : []),
    ...(termsLine ? [`- **ترم‌ها:** ${termsLine}`] : []),
    `- **منبع:** ${data.source || baseUrl()}`,
    "",
    "## درس‌های ترم جاری",
    "",
    "| # | درس | کد LMS | کد سمیاد | نوع | استاد |",
    "|---|---|---|---|---|---|",
  ];
  const semi = new Map((data.course_codes_semiad || []).map((c) => [c.name, c.semiad_code]));
  courseList.forEach((c, i) => out.push(
    `| ${i + 1} | ${c.name} | ${c.lms_code} | ${semi.get(c.name) || ""} | ${c.type} | ${c.teacher} |`));
  out.push("", "## جلسه‌ها و کلاس‌های آنلاین", "",
    "| تاریخ (میلادی) | تاریخ (شمسی) | ساعت | درس | عنوان جلسه | مدت | وضعیت |",
    "|---|---|---|---|---|---|---|");
  for (const s of sess) {
    out.push(`| ${s.gregorian || ""} | ${s.date_fa_short || s.date_fa} | ${s.time || ""}–${s.end_time || ""} `
      + `| ${s.course_name} | ${s.title} | ${s.duration} | ${s.status} |`);
  }
  out.push("", "## نکته درباره لینک کلاس", "",
    "دکمه «پیوستن به جلسه» آدرس اتاق را فقط در بازه زمانی همان جلسه از سرور می‌گیرد"
    + " (`?cmd=join-session&session=<id>`)؛ بیرون از آن بازه پاسخ «هنوز شروع نشده» است.", "");
  return out.join("\n");
}

export function monthWindow(jy, jm, back = 1, fwd = 2) {
  const idx = jy * 12 + (jm - 1);
  const out = [];
  for (let off = -back; off <= fwd; off++) {
    const y = Math.floor((idx + off) / 12);
    const m = (idx + off) % 12;
    out.push([y, m + 1]);
  }
  return out;
}

export function tehranToday(now = new Date()) {
  // en-CA formats as YYYY-MM-DD in Asia/Tehran regardless of UTC rollover
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tehran", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(now);
}

export function tehranHHMM(now = new Date()) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Tehran", hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(now);
}

export function nextSessions(sess, limit = 5, now = new Date()) {
  const today = tehranToday(now);
  const hhmm = tehranHHMM(now);
  return sess
    .filter((s) => s.gregorian && (s.gregorian > today
      || (s.gregorian === today && (s.end_time || s.time) >= hhmm)))
    .sort((a, b) => a.gregorian.localeCompare(b.gregorian)
      || String(a.time || "").padStart(5, "0").localeCompare(String(b.time || "").padStart(5, "0")))
    .slice(0, limit);
}

export { MONTHS, tableRows, findAll, find, text, norm, classes, parse, fa2en };
