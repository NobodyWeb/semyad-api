// Live check from this machine: login -> crawl -> parse -> compare with the
// Python snapshot.   node cf/lms/test-live.mjs [--user U --pass P]

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Client, crawl } from "./src/lms.js";
import { build } from "./src/parse.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");

function creds() {
  const args = process.argv.slice(2);
  const get = (flag) => { const i = args.indexOf(flag); return i === -1 ? null : args[i + 1]; };
  if (get("--user")) return [get("--user"), get("--pass")];
  const u = process.env.SEMYAD_USER || process.env.LMS_USER || process.env.TVU_USER;
  const p = process.env.SEMYAD_PASS || process.env.LMS_PASS || process.env.TVU_PASS;
  if (u && p) return [u, p];
  throw new Error("Pass --user U --pass P or set SEMYAD_USER and SEMYAD_PASS");
}

const [user, pass] = creds();
const t0 = Date.now();
const client = new Client();
await client.login(user, pass);
console.log(`login ok in ${Date.now() - t0} ms, cookies: ${Object.keys(client.cookies).join(",")}`);

const t1 = Date.now();
const res = await crawl(client);
console.log(`crawl: ${res.courses} courses, ${res.sessions} session pages, `
  + `${res.months} months, ${res.requests} requests in ${Date.now() - t1} ms`);

const data = build(res.pages, new Date());
const ref = JSON.parse(readFileSync(join(root, "data", "university.json"), "utf8"));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const rows = (s) => s.map((x) => `${x.gregorian || "?"} ${x.time || "?"} ${x.course_name} | ${x.title.slice(0, 30)} | ${x.status}`);

console.log(`courses  ${ref.courses.length} -> ${data.courses.length}`,
  same(ref.courses.map((c) => c.id), data.courses.map((c) => c.id)) ? "same ids" : "DIFFERENT");
console.log(`sessions ${ref.sessions.length} -> ${data.sessions.length}`,
  same(rows(ref.sessions), rows(data.sessions)) ? "same rows" : "DIFFERENT ROWS");
console.log(`events   ${ref.events?.length ?? ref.calendar_events.length} -> ${data.events.length}`);
if (!same(rows(ref.sessions), rows(data.sessions))) {
  console.log("ref:", rows(ref.sessions).slice(0, 5));
  console.log("new:", rows(data.sessions).slice(0, 5));
}
console.log("next 3:", data.sessions.filter((s) => s.gregorian >= "2026-12-12").slice(0, 3)
  .map((s) => `${s.gregorian} ${s.time} ${s.course_name}`));

const cache = join(here, ".cache", "pages");
mkdirSync(cache, { recursive: true });
for (const [name, html] of Object.entries(res.pages)) writeFileSync(join(cache, name + ".html"), html);
writeFileSync(join(here, ".cache", "data.json"), JSON.stringify(data.data, null, 1));
console.log(`cached ${Object.keys(res.pages).length} pages under cf/lms/.cache/pages`);
