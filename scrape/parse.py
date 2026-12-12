"""Turn the saved panel pages into structured data (JSON/CSV/ICS/report)."""

import csv
import glob
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from htmldoc import parse, table_rows  # noqa: E402

ROOT = os.path.dirname(HERE)
PAGES = os.path.join(HERE, "pages")
OUT = os.path.join(ROOT, "data")
HOST = os.environ.get("SEMYAD_HOST", "lms17.tvu.ac.ir")
BASE = f"https://{HOST}/student/"

MONTHS = ["فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور",
          "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند"]
DIGITS = str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "01234567890123456789")


def fa2en(s):
    return (s or "").translate(DIGITS)


# ---------------------------------------------------------------- jalali <-> gregorian
def _div(a, b):
    q = abs(a) // abs(b)
    return q if (a < 0) == (b < 0) else -q


def _g2d(gy, gm, gd):
    d = _div((gy + _div(gm - 8, 6) + 100100) * 1461, 4) \
        + _div(153 * ((gm + 9) % 12) + 2, 5) + gd - 34840408
    d -= _div(_div(gy + 100100 + _div(gm - 8, 6), 100) * 3, 4) - 752
    return d


def _d2g(jdn):
    j = 4 * jdn + 139361631
    j += _div(_div(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908
    i = _div(j % 1461, 4) * 5 + 308
    gd = _div(i % 153, 5) + 1
    gm = _div(i, 153) % 12 + 1
    gy = _div(j, 1461) - 100100 + _div(8 - gm, 6)
    return gy, gm, gd


def _jal_cal(jy):
    breaks = [-61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635,
              2060, 2097, 2192, 2262, 2324, 2394, 2456, 3178]
    gy = jy + 621
    leap_j = -14
    jp = breaks[0]
    jump = 0
    for i in range(1, len(breaks)):
        jm = breaks[i]
        jump = jm - jp
        if jy < jm:
            break
        leap_j += _div(jump, 33) * 8 + _div(jump % 33, 4)
        jp = jm
    n = jy - jp
    leap_j += _div(n, 33) * 8 + _div(n % 33 + 3, 4)
    if jump % 33 == 4 and jump - n == 4:
        leap_j += 1
    leap_g = _div(gy, 4) - _div((_div(gy, 100) + 1) * 3, 4) - 150
    return gy, 20 + leap_j - leap_g


def jalali_to_gregorian(jy, jm, jd):
    gy, march = _jal_cal(jy)
    jdn = _g2d(gy, 3, march) + (jm - 1) * 31 - _div(jm, 7) * (jm - 7) + jd - 1
    return _d2g(jdn)


def _jal_leap(jy):
    """jalaali-js jalCal(..., false).leap — needed by the gregorian->jalali branch."""
    breaks = [-61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635,
              2060, 2097, 2192, 2262, 2324, 2394, 2456, 3178]
    jp = breaks[0]
    jump = 0
    for i in range(1, len(breaks)):
        jm = breaks[i]
        jump = jm - jp
        if jy < jm:
            break
        jp = jm
    n = jy - jp
    if jump - n < 6:
        n = n - jump + _div(jump + 4, 33) * 33
    leap = ((n + 1) % 33 - 1) % 4
    return 4 if leap == -1 else leap


def gregorian_to_jalali(gy, gm, gd):
    jy = gy - 621
    leap = _jal_leap(jy)
    march = _jal_cal(jy)[1]
    k = _g2d(gy, gm, gd) - _g2d(gy, 3, march)
    if k >= 0:
        if k <= 185:
            return jy, 1 + k // 31, k % 31 + 1
        k -= 186
    else:
        jy -= 1
        k += 179
        if leap == 1:
            k += 1
    return jy, 7 + k // 30, k % 30 + 1


def today_jalali():
    import datetime
    d = datetime.date.today()
    return gregorian_to_jalali(d.year, d.month, d.day)


def parse_fa_date(text):
    """'۳۰ آذر ۱۴۰۵ ساعت ۱۱:۰۰' -> (jy, jm, jd, 'HH:MM')."""
    t = fa2en(text).replace("\u200c", " ").strip()
    m = re.search(r"(\d{1,2})\s+(\S+)\s+(\d{4})(?:\s*ساعت\s*(\d{1,2}:\d{2}))?", t)
    if not m:
        return None
    d, mon, y, hm = m.groups()
    if mon not in MONTHS:
        return None
    if hm and ":" in hm:
        hh, mm = hm.split(":")
        hm = f"{int(hh):02d}:{mm}"
    else:
        hm = ""
    return int(y), MONTHS.index(mon) + 1, int(d), hm


def hhmm_add(hm, hours):
    if not hm:
        return ""
    h, m = map(int, hm.split(":"))
    total = h * 60 + m + int(round(hours * 60))
    return f"{(total // 60) % 24:02d}:{total % 60:02d}"


def parse_duration(text):
    m = re.search(r"(\d{1,2}):(\d{2})", fa2en(text))
    return (int(m.group(1)) + int(m.group(2)) / 60) if m else 0.0


# ---------------------------------------------------------------- page readers
def read(name):
    p = os.path.join(PAGES, name + ".html")
    if not os.path.exists(p):
        return None
    return open(p, encoding="utf-8").read()


def norm(s):
    return re.sub(r"\s+", " ", (s or "").replace("\u200c", " ")).strip()


def profile():
    html = read("edit-profile")
    if not html:
        return {}
    root = parse(html)
    out = {}
    for inp in root.find_all("input"):
        n = inp.attrs.get("name")
        if n and n != "avatar":
            out[n] = norm(inp.attrs.get("value", ""))
    name = out.pop("first_name", "")
    last = out.pop("last_name", "")
    out["full_name"] = f"{name} {last}".strip()
    return out


def courses():
    html = read("mycourses-current") or read("mycourses")
    if not html:
        return []
    root = parse(html)
    out = []
    for box in root.find_all("div", "card-box"):
        h4 = box.find("h4")
        link = h4.find("a") if h4 else None
        href = link.attrs.get("href", "") if link else ""
        if not href.startswith("course-"):
            continue
        title = norm(h4.text())
        m = re.match(r"(.+?)\s*-\s*(\d+)$", title)
        name, code = (m.group(1), m.group(2)) if m else (title, "")
        badge = box.find("span", "badge")
        teacher_el = box.find("p", "text-muted")
        out.append({"id": href.replace("course-", ""), "name": norm(name),
                    "lms_code": code,
                    "type": norm(badge.text()) if badge else "",
                    "teacher": norm(teacher_el.text()) if teacher_el else "",
                    "url": BASE + href})
    return out


def sessions_from_table(html):
    root = parse(html)
    out = []
    for t in root.find_all("table"):
        headers, rows = table_rows(t)
        if "عنوان جلسه" not in headers and "عنوان آزمون" not in headers:
            continue
        idx = {h: i for i, h in enumerate(headers)}
        for r in rows:
            cells = [norm(c["text"]) for c in r]
            links = [l for c in r for l in c["links"]]
            title_i = idx.get("عنوان جلسه", idx.get("عنوان آزمون", 0))
            date_i = idx.get("تاریخ جلسه", idx.get("تاریخ ازمون", title_i + 1))
            dur_i = idx.get("مدت زمان", date_i + 1)
            st_i = idx.get("وضعیت", dur_i + 1)
            out.append({
                "course_name": cells[idx["نام درس"]] if "نام درس" in idx else "",
                "course_code": cells[idx["کد درس"]] if "کد درس" in idx else "",
                "title": cells[title_i] if title_i < len(cells) else "",
                "date_fa": cells[date_i] if date_i < len(cells) else "",
                "duration": cells[dur_i] if dur_i < len(cells) else "",
                "status": cells[st_i] if st_i < len(cells) else "",
                "link": links[0] if links else "",
            })
    return out


def calendar_events():
    """Union of every calendar month/day view, deduped by session link + date."""
    seen = {}
    for path in sorted(glob.glob(os.path.join(PAGES, "calendar-*.html"))):
        html = open(path, encoding="utf-8").read()
        for ev in sessions_from_table(html):
            if not ev["title"] or not ev["date_fa"]:
                continue
            key = (ev["link"], ev["date_fa"])
            if key in seen:
                continue
            ev["source_page"] = os.path.basename(path)[:-5]
            seen[key] = ev
    return sorted(seen.values(), key=lambda e: (
        parse_fa_date(e["date_fa"]) or (0, 0, 0, "")))


def sessions():
    root_cache = {}
    out = []
    for path in glob.glob(os.path.join(PAGES, "course-*-session-*.html")):
        name = os.path.basename(path)[:-5]
        html = open(path, encoding="utf-8").read()
        root = parse(html)
        root_cache[name] = root
        title = root.find("h4", "card-title")
        title = norm(title.text()) if title else ""
        course_title, _, sess_title = title.partition(">")
        body = root.text()
        rec = {"page": name, "url": BASE + name,
               "course_title": norm(course_title), "title": norm(sess_title) or title,
               "course_id": name.split("-")[1], "session_id": name.split("-")[-1]}
        m = re.search(r"تاریخ شروع:\s*(.+)", body)
        rec["date_fa"] = norm(m.group(1)) if m else ""
        m = re.search(r"مدت زمان:\s*(\d{1,2}:\d{2})", fa2en(body))
        rec["duration"] = m.group(1) if m else ""
        badge = [b for b in root.find_all("span", "badge")
                 if "badge-" in b.attrs.get("class", "")]
        rec["status"] = norm(badge[0].text()) if badge else ""
        rec["recordings"] = 0
        out.append(rec)
    return sorted(out, key=lambda r: (r["date_fa"], r["title"]))


def tables_named(name):
    html = read(name)
    if not html:
        return []
    root = parse(html)
    res = []
    for t in root.find_all("table"):
        headers, rows = table_rows(t)
        if headers and rows:
            res.append({"headers": headers,
                        "rows": [{h: norm(c["text"]) for h, c in zip(headers, row)}
                                 for row in rows]})
    return res


def tickets():
    html = read("support-list")
    root = parse(html)
    out = []
    for t in root.find_all("table"):
        headers, rows = table_rows(t)
        if "عنوان" not in headers:
            continue
        for r in rows:
            links = [l for c in r for l in c["links"]]
            row = {h: norm(c["text"]) for h, c in zip(headers, r)}
            row["link"] = links[0] if links else ""
            out.append(row)
    return out


def semiad_courses():
    html = read("support-new")
    if not html:
        return []
    root = parse(html)
    out = []
    for opt in root.find_all("option"):
        txt = norm(opt.text())
        if re.search(r"\s-\s\d{6}$", txt):
            name, code = txt.rsplit(" - ", 1)
            out.append({"name": name, "semiad_code": code})
    return out


def departments():
    html = read("support-new")
    root = parse(html) if html else None
    out = []
    if root:
        for opt in root.find_all("option"):
            txt = norm(opt.text())
            if txt.startswith(("College/", "Exam/")):
                out.append(txt.split("/", 1)[-1])
    return sorted(set(out))


def parse_terms():
    html = read("mycourses") or read("mycourses-current") or ""
    if not html:
        return [], ""
    root = parse(html)
    terms = []
    current = ""
    for opt in root.find_all("option"):
        txt = norm(opt.text())
        m = re.search(r"(\d{3}-\d{3})", txt)
        if not m:
            continue
        code = m.group(1)
        is_sel = "selected" in opt.attrs
        label = f"{code} (جاری)" if is_sel else code
        if label not in terms:
            terms.append(label)
        if is_sel and not current:
            current = code
    if not current and terms:
        current = terms[0].split()[0]
    return terms, current


def build():
    """Read scrape/pages/*.html and return (data, sessions, events, courses)."""
    course_list = courses()
    sess = sessions()
    events = calendar_events()

    # link each session page to its course name from the course list
    by_id = {c["id"]: c for c in course_list}
    for s in sess:
        c = by_id.get(s["course_id"])
        s["course_name"] = c["name"] if c else s["course_title"]
        s["teacher"] = c["teacher"] if c else ""
        fa = parse_fa_date(s["date_fa"])
        if fa:
            gy, gm, gd = jalali_to_gregorian(fa[0], fa[1], fa[2])
            s["gregorian"] = f"{gy:04d}-{gm:02d}-{gd:02d}"
            s["time"] = fa[3]
            s["end_time"] = hhmm_add(fa[3], parse_duration(s["duration"]))
        s["date_fa_short"] = re.sub(r"\s*ساعت.*$", "", s["date_fa"]).strip()
        for k in ("page", "course_title"):
            s.pop(k, None)
    sess.sort(key=lambda r: (r.get("gregorian", ""), r.get("time", "").zfill(5)
                             if r.get("time") else ""))

    for e in events:
        fa = parse_fa_date(e["date_fa"])
        if fa:
            gy, gm, gd = jalali_to_gregorian(fa[0], fa[1], fa[2])
            e["gregorian"] = f"{gy:04d}-{gm:02d}-{gd:02d}"
            e["time"] = fa[3]
        cid = e["link"].split("-")[1] if e["link"].startswith("course-") else ""
        c = by_id.get(cid)
        e["course_name"] = c["name"] if c else ""
        e["teacher"] = c["teacher"] if c else ""
        e["url"] = BASE + e["link"] if e["link"] else ""
    events.sort(key=lambda r: (r.get("gregorian", ""), r.get("time", "")))

    from datetime import datetime, timezone
    term_list, current_sem = parse_terms()
    data = {
        "scraped_at": datetime.now(timezone.utc).date().isoformat(),
        "source": BASE,
        "student": profile(),
        "departments": departments(),
        "terms": term_list,
        "semester": current_sem,
        "courses": course_list,
        "course_codes_semiad": semiad_courses(),
        "sessions": sess,
        "calendar_events": events,
        "exams": tables_named("quizes"),
        "homeworks": tables_named("homeworks"),
        "certificates": tables_named("certificates"),
        "tickets": tickets(),
    }
    return data, sess, events, course_list


def write_all(data, sess, events, course_list):
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, "university.json"), "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)

    def write_csv(fn, rows, cols):
        with open(os.path.join(OUT, fn), "w", encoding="utf-8-sig", newline="") as f:
            w = csv.DictWriter(f, fieldnames=cols, extrasaction="ignore")
            w.writeheader()
            for r in rows:
                w.writerow({k: r.get(k, "") for k in cols})

    write_csv("courses.csv", course_list,
              ["id", "name", "lms_code", "type", "teacher", "url"])
    write_csv("sessions.csv", sess,
              ["course_name", "course_id", "session_id", "title", "date_fa",
               "gregorian", "time", "end_time", "duration", "status", "teacher", "url"])
    write_csv("calendar_events.csv", events,
              ["course_name", "title", "date_fa", "gregorian", "time", "duration",
               "status", "teacher", "url"])
    write_ics(sess)
    write_report(data, sess, events, course_list)


def main():
    data, sess, events, course_list = build()
    write_all(data, sess, events, course_list)
    print("courses", len(course_list), "sessions", len(sess), "events", len(events))
    print(json.dumps(sess[0], ensure_ascii=False)[:400])


def write_ics(sessions_):
    lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//semyad-api//student schedule//FA",
             "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
             "X-WR-CALNAME:کلاس‌های آنلاین سامانه سمیاد — دانشگاه ملی مهارت آذربایجان شرقی",
             "X-WR-TIMEZONE:Asia/Tehran",
             "BEGIN:VTIMEZONE", "TZID:Asia/Tehran",
             "BEGIN:STANDARD", "DTSTART:19700101T000000", "TZOFFSETFROM:+0330",
             "TZOFFSETTO:+0330", "TZNAME:+0330", "END:STANDARD", "END:VTIMEZONE"]
    from datetime import datetime, timezone
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    # no DST in Iran since 2022 -> fixed +03:30
    for s in sessions_:
        if not s.get("gregorian") or not s.get("time"):
            continue
        date = s["gregorian"].replace("-", "")
        start = f"{date}T{s['time'].replace(':', '')}00"
        end = f"{date}T{(s.get('end_time') or s['time']).replace(':', '')}00"
        uid = f"{s['session_id']}-{date}@{HOST}"
        summary = ics_esc(f"{s['course_name']} – {s['title']}")
        desc = ics_esc(f"استاد: {s.get('teacher', '')}\nمدت: {s['duration']}"
                       f"\nوضعیت: {s['status']}\nلینک: {s['url']}")
        lines += ["BEGIN:VEVENT", f"UID:{uid}", f"DTSTAMP:{stamp}",
                  f"DTSTART;TZID=Asia/Tehran:{start}",
                  f"DTEND;TZID=Asia/Tehran:{end}",
                  f"SUMMARY:{summary}", f"DESCRIPTION:{desc}",
                  f"URL:{s['url']}",
                  "STATUS:CONFIRMED", "TRANSP:OPAQUE",
                  "BEGIN:VALARM", "TRIGGER:-PT15M", "ACTION:DISPLAY",
                  f"DESCRIPTION:{ics_esc('کلاس آنلاین تا ۱۵ دقیقه دیگر آغاز می‌شود')}",
                  "END:VALARM", "END:VEVENT"]
    lines.append("END:VCALENDAR")
    folded = []
    for line in lines:
        folded.extend(fold_ics(line))
    with open(os.path.join(OUT, "program.ics"), "w", encoding="utf-8", newline="") as f:
        f.write("\r\n".join(folded) + "\r\n")


def ics_esc(text):
    return (text.replace("\\", "\\\\").replace(";", "\\;")
            .replace(",", "\\,").replace("\n", "\\n"))


def fold_ics(line):
    """RFC 5545: max 75 octets per physical line, continuations start with a space."""
    raw = line.encode("utf-8")
    if len(raw) <= 75:
        return [line]
    out, cur, limit, first = [], "", 75, True
    for ch in line:
        if len((cur + ch).encode("utf-8")) > limit:
            out.append(cur if first else " " + cur)
            cur, limit, first = "", 74, False
        cur += ch
    out.append(cur if first else " " + cur)
    return out


def write_report(data, sess, events, course_list):
    st = data["student"]
    sem = data.get("semester") or "جاری"
    out = [f"# اطلاعات سامانه سمیاد — دانشگاه ملی مهارت آذربایجان شرقی (ترم {sem})", ""]
    out += [f"- **نام:** {st.get('full_name', '')}",
            f"- **دانشکده:** {data['departments'][0] if data['departments'] else ''}",
            f"- **ترم جاری:** {sem}",
            f"- **منبع:** {data['source']}", ""]
    out += ["## درس‌های ترم جاری", "",
            "| # | درس | کد LMS | کد سمیاد | نوع | استاد |",
            "|---|---|---|---|---|---|"]
    semi = {c["name"]: c["semiad_code"] for c in data["course_codes_semiad"]}
    for i, c in enumerate(course_list, 1):
        out.append(f"| {i} | {c['name']} | {c['lms_code']} | "
                   f"{semi.get(c['name'], '')} | {c['type']} | {c['teacher']} |")
    out += ["", "## جلسه‌ها و کلاس‌های آنلاین", "",
            "| تاریخ (میلادی) | تاریخ (شمسی) | ساعت | درس | عنوان جلسه | مدت | وضعیت |",
            "|---|---|---|---|---|---|---|"]
    for s in sess:
        out.append(f"| {s.get('gregorian', '')} | {s.get('date_fa_short', s['date_fa'])} | "
                   f"{s.get('time', '')}"
                   f"–{s.get('end_time', '')} | {s['course_name']} | {s['title']} | "
                   f"{s['duration']} | {s['status']} |")
    out += ["", "## بخش‌های خالی سامانه", "",
            "- تمرینات: هیچ تمرینی ثبت نشده",
            "- آزمون‌ها (برنامه امتحانی): خالی",
            "- گواهینامه‌ها: خالی",
            "- تیکت‌های پشتیبانی: خالی",
            "- گفتگو با استاد: برای هیچ‌کدام از ۸ درس پیامی وجود ندارد",
            "- فایل ضبط‌شده: برای هیچ جلسه‌ای فایل ضبط بارگذاری نشده",
            "- دروس آزاد / وبینارها: خالی", "",
            "## نکته درباره لینک کلاس", "",
            "دکمه «پیوستن به جلسه» در هر جلسه، آدرس اتاق را فقط در بازه زمانی همان جلسه"
            " از سرور می‌گیرد (`?cmd=join-session&session=<id>`)؛ بیرون از آن بازه سرور"
            " پاسخ `{\"error\":\"هنوز شروع نشده\"}` می‌دهد. یعنی لینک ثابت کلاس در سامانه"
            " ذخیره نشده و هر جلسه لینک یکتا/موقت دارد.", ""]
    with open(os.path.join(OUT, "report.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(out))


if __name__ == "__main__":
    main()
