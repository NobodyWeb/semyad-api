// Jalali <-> Gregorian, ported from the Python crawler (jalaali-js algorithm).

export const MONTHS = ["فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور",
  "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند"];

const FA_DIGITS = "۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩";
const EN_DIGITS = "01234567890123456789";

export function fa2en(s) {
  let out = "";
  for (const ch of s || "") {
    const i = FA_DIGITS.indexOf(ch);
    out += i === -1 ? ch : EN_DIGITS[i];
  }
  return out;
}

const div = (a, b) => Math.trunc(a / b); // Python's int() of a float, i.e. toward 0

function g2d(gy, gm, gd) {
  let d = div((gy + div(gm - 8, 6) + 100100) * 1461, 4)
    + div(153 * ((gm + 9) % 12) + 2, 5) + gd - 34840408;
  d -= div(div(gy + 100100 + div(gm - 8, 6), 100) * 3, 4) - 752;
  return d;
}

function d2g(jdn) {
  let j = 4 * jdn + 139361631;
  j += div(div(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908;
  const i = div(j % 1461, 4) * 5 + 308;
  const gd = div(i % 153, 5) + 1;
  const gm = (div(i, 153) % 12) + 1;
  const gy = div(j, 1461) - 100100 + div(8 - gm, 6);
  return [gy, gm, gd];
}

const BREAKS = [-61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635,
  2060, 2097, 2192, 2262, 2324, 2394, 2456, 3178];

function jalCal(jy) {
  const gy = jy + 621;
  let leapJ = -14;
  let jp = BREAKS[0];
  let jump = 0;
  for (let i = 1; i < BREAKS.length; i++) {
    const jm = BREAKS[i];
    jump = jm - jp;
    if (jy < jm) break;
    leapJ += div(jump, 33) * 8 + div(jump % 33, 4);
    jp = jm;
  }
  const n = jy - jp;
  leapJ += div(n, 33) * 8 + div((n % 33) + 3, 4);
  if (jump % 33 === 4 && jump - n === 4) leapJ += 1;
  const leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150;
  return [gy, 20 + leapJ - leapG];
}

export function jalaliToGregorian(jy, jm, jd) {
  const [gy, march] = jalCal(jy);
  const jdn = g2d(gy, 3, march) + (jm - 1) * 31 - div(jm, 7) * (jm - 7) + jd - 1;
  return d2g(jdn);
}

function jalLeap(jy) {
  let jp = BREAKS[0];
  let jump = 0;
  for (let i = 1; i < BREAKS.length; i++) {
    const jm = BREAKS[i];
    jump = jm - jp;
    if (jy < jm) break;
    jp = jm;
  }
  let n = jy - jp;
  if (jump - n < 6) n = n - jump + div(jump + 4, 33) * 33;
  const leap = (((n + 1) % 33) - 1) % 4;
  return leap === -1 ? 4 : leap;
}

export function gregorianToJalali(gy, gm, gd) {
  let jy = gy - 621;
  const leap = jalLeap(jy);
  const march = jalCal(jy)[1];
  let k = g2d(gy, gm, gd) - g2d(gy, 3, march);
  if (k >= 0) {
    if (k <= 185) return [jy, 1 + Math.floor(k / 31), (k % 31) + 1];
    k -= 186;
  } else {
    jy -= 1;
    k += 179;
    if (leap === 1) k += 1;
  }
  return [jy, 7 + Math.floor(k / 30), (k % 30) + 1];
}

export function todayJalali(now = new Date()) {
  // Tehran-local date, regardless of where the Worker runs
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tehran", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(now);
  const [gy, gm, gd] = parts.split("-").map(Number);
  return gregorianToJalali(gy, gm, gd);
}

export function parseFaDate(text) {
  const t = fa2en(text).replace(/\u200c/g, " ").trim();
  const m = /(\d{1,2})\s+(\S+)\s+(\d{4})(?:\s*ساعت\s*(\d{1,2}:\d{2}))?/.exec(t);
  if (!m) return null;
  const idx = MONTHS.indexOf(m[2]);
  if (idx === -1) return null;
  let hm = m[4] || "";
  if (hm) {
    const [hh, mm] = hm.split(":");
    hm = `${String(parseInt(hh, 10)).padStart(2, "0")}:${mm}`;
  }
  return { jy: parseInt(m[3], 10), jm: idx + 1, jd: parseInt(m[1], 10), hm };
}

export function hhmmAdd(hm, hours) {
  if (!hm) return "";
  const [h, m] = hm.split(":").map(Number);
  const total = h * 60 + m + Math.round(hours * 60);
  return `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

export function parseDuration(text) {
  const m = /(\d{1,2}):(\d{2})/.exec(fa2en(text));
  return m ? parseInt(m[1], 10) + parseInt(m[2], 10) / 60 : 0;
}

export function isoDate([gy, gm, gd]) {
  return `${String(gy).padStart(4, "0")}-${String(gm).padStart(2, "0")}-${String(gd).padStart(2, "0")}`;
}
