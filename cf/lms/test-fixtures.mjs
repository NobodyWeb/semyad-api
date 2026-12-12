// Node harness: run the Worker's parser over the saved pages and diff it
// against the Python output in data/university.json.
//   node cf/lms/test-fixtures.mjs

import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { build, buildIcs, buildReport, nextSessions } from "./src/parse.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const pagesDir = join(root, "scrape", "pages");

const pages = {};
for (const f of readdirSync(pagesDir)) {
  if (f.endsWith(".html")) pages[f.slice(0, -5)] = readFileSync(join(pagesDir, f), "utf8");
}

const ref = JSON.parse(readFileSync(join(root, "data", "university.json"), "utf8"));
const got = build(pages, new Date("2026-12-11T12:00:00Z"));

let fails = 0;
const check = (name, a, b) => {
  const ok = JSON.stringify(a) === JSON.stringify(b);
  if (!ok) {
    fails++;
    console.log(`FAIL ${name}\n  py: ${JSON.stringify(a)}\n  js: ${JSON.stringify(b)}`);
  } else {
    console.log(`ok   ${name}`);
  }
};

check("courses.count", ref.courses.length, got.courses.length);
check("courses", ref.courses.map((c) => [c.id, c.name, c.lms_code, c.type, c.teacher]),
  got.courses.map((c) => [c.id, c.name, c.lms_code, c.type, c.teacher]));
check("student.full_name", ref.student.full_name, got.data.student.full_name);
check("departments", ref.departments, got.data.departments);
check("semiad count", ref.course_codes_semiad.length, got.data.course_codes_semiad.length);

const fields = ["course_name", "course_id", "session_id", "title", "date_fa", "gregorian",
  "time", "end_time", "duration", "status", "teacher"];
check("sessions.count", ref.sessions.length, got.sessions.length);
check("sessions", ref.sessions.map((s) => fields.map((f) => s[f] ?? "")),
  got.sessions.map((s) => fields.map((f) => s[f] ?? "")));
check("events.count", ref.calendar_events.length, got.events.length);
check("events", ref.calendar_events.map((e) => [e.course_name, e.title, e.date_fa, e.gregorian, e.time]),
  got.events.map((e) => [e.course_name, e.title, e.date_fa, e.gregorian, e.time]));
check("empty sections", [0, 0, 0, 0],
  [got.data.exams.length, got.data.homeworks.length, got.data.certificates.length,
    got.data.tickets.length]);

const ics = buildIcs(got.sessions).split("\r\n")
  .filter((l) => l && !l.startsWith("DTSTAMP") && !l.startsWith(" "));
const refIcs = readFileSync(join(root, "data", "program.ics"), "utf8").split(/\r?\n/)
  .filter((l) => l && !l.startsWith("DTSTAMP") && !l.startsWith(" "));
check("ics lines", refIcs, ics);

const report = buildReport(got.data, got.sessions, got.events, got.courses);
check("report length", true, report.includes("زبان فارسي") && report.includes("برنامه نویسی پایتون"));

const next = nextSessions(got.sessions, 3, new Date("2026-12-11T20:30:00Z"));
console.log("next 3 from fixtures:", next.map((s) => `${s.gregorian} ${s.time} ${s.course_name}`));

console.log(fails ? `\n${fails} check(s) FAILED` : "\nall checks passed");
process.exit(fails ? 1 : 0);
