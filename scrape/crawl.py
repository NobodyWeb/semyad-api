"""One-login crawl of lms17.tvu.ac.ir/student -> scrape/pages/*.html + manifest.json.

The site keeps a single active login per account: a second login invalidates the
first cookie, so never run two login-based scripts at the same time.
"""

import json
import os
import re
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import requests
import urllib3

HOST = os.environ.get("SEMYAD_HOST", "lms17.tvu.ac.ir")
BASE = f"https://{HOST}"
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/122.0 Safari/537.36")
HERE = os.path.dirname(os.path.abspath(__file__))
PAGES = os.path.join(HERE, "pages")
COOKIES = os.path.join(HERE, "cookies.json")
USER = os.environ.get("SEMYAD_USER") or os.environ.get("TVU_USER", "")
PASS = os.environ.get("SEMYAD_PASS") or os.environ.get("TVU_PASS", "")
VERIFY_SSL = os.environ.get("SEMYAD_INSECURE_SSL", "0") != "1"

if not VERIFY_SSL:
    urllib3.disable_warnings()

STATIC = [
    ("dashboard", "/student/"),
    ("mycourses", "/student/mycourses"),
    ("sessions", "/student/mycourses?deprecated-dashboard=sessions"),
    ("homeworks", "/student/mycourses?deprecated-dashboard=homeworks"),
    ("quizes", "/student/mycourses?deprecated-dashboard=quizes"),
    ("mywebinars", "/student/mywebinars"),
    ("myfreecourses", "/student/myfreecourses"),
    ("certificates", "/student/certificates"),
    ("calendar", "/student/calendar"),
    ("support-list", "/student/support-list"),
    ("support-new", "/student/support-new"),
    ("edit-profile", "/student/edit-profile"),
]


def _new_session():
    s = requests.Session()
    s.verify = VERIFY_SSL
    s.headers.update({"User-Agent": UA, "Accept-Language": "fa-IR,fa;q=0.9",
                      "X-Requested-With": "XMLHttpRequest"})
    return s


def load_cookies(s):
    """Restore a previous session jar; returns True when the panel is reachable."""
    if not os.path.exists(COOKIES):
        return False
    try:
        jar = json.load(open(COOKIES, encoding="utf-8"))
    except Exception:  # noqa: BLE001
        return False
    if isinstance(jar, dict):  # legacy format: {"name": "value"}
        jar = [{"name": k, "value": v, "path": "/"} for k, v in jar.items()]
    for c in jar:
        if not isinstance(c, dict) or not c.get("name"):
            continue
        s.cookies.set(c["name"], c.get("value", ""),
                      domain=c.get("domain") or "lms17.tvu.ac.ir",
                      path=c.get("path", "/"))
    try:
        r = s.get(BASE + "/student/", timeout=40)
    except Exception:  # noqa: BLE001
        return False
    return "پنل دانشجو" in r.text


def save_cookies(s):
    jar = [{"name": c.name, "value": c.value, "domain": c.domain,
            "path": c.path} for c in s.cookies]
    tmp = COOKIES + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(jar, f, ensure_ascii=False)
    os.replace(tmp, COOKIES)


def login(reuse=True):
    s = _new_session()
    if reuse and load_cookies(s):
        save_cookies(s)  # refresh expiry of the cookies we still hold
        return s
    if os.environ.get("TVU_RELOGIN", "1") == "0":
        # opportunistic mode: never steal the session from the open browser
        raise RuntimeError("saved session is gone and TVU_RELOGIN=0")
    if not USER or not PASS:
        raise RuntimeError("SEMYAD_USER and SEMYAD_PASS environment variables are required for login")
    s.get(BASE + "/login", timeout=30)
    for _ in range(2):
        r = s.post(BASE + "/login",
                   data={"username": USER, "password": PASS, "login": "true"},
                   allow_redirects=False, timeout=30)
        if r.status_code in (301, 302, 303):
            break
        time.sleep(1)
    else:
        raise RuntimeError("login failed")
    r = s.get(BASE + "/student/", timeout=40)
    if "پنل دانشجو" not in r.text:
        raise RuntimeError("login did not reach panel")
    save_cookies(s)
    return s


def fetch(s, name, path, manifest, quiet=False):
    try:
        r = s.get(BASE + path, timeout=60)
    except Exception as e:  # noqa: BLE001
        manifest.append({"name": name, "path": path, "error": str(e)})
        if not quiet:
            print(f"{name:<28} ERROR {e}")
        return ""
    body = r.text
    with open(os.path.join(PAGES, name + ".html"), "w", encoding="utf-8") as f:
        f.write(body)
    manifest.append({"name": name, "path": path, "status": r.status_code,
                     "bytes": len(body), "panel": "پنل دانشجو" in body})
    if not quiet:
        print(f"{name:<28} {r.status_code} {len(body):>7}")
    return body


def month_window(jy, jm, back=1, fwd=2):
    """[(year, month)] around the current Jalali month, across year boundaries."""
    idx = jy * 12 + (jm - 1)
    out = []
    for off in range(-back, fwd + 1):
        y, m0 = divmod(idx + off, 12)
        out.append((y, m0 + 1))
    return out


def crawl(pages=PAGES, quiet=False, day_views=True, reuse_login=True):
    """Fetch every page the parser needs. Returns the manifest list."""
    global PAGES
    os.makedirs(pages, exist_ok=True)
    PAGES = pages
    s = login(reuse=reuse_login)
    manifest = []

    bodies = {}
    for name, path in STATIC:
        bodies[name] = fetch(s, name, path, manifest, quiet)

    if "پنل دانشجو" not in bodies.get("dashboard", ""):
        raise RuntimeError("session lost right after login")

    # courses linked from the current-term course list
    mycourses_html = bodies.get("mycourses-current") or bodies.get("mycourses", "")
    courses = sorted(set(re.findall(r'(course-\d+)"', mycourses_html)))
    for c in courses:
        bodies[c] = fetch(s, c, "/student/" + c, manifest, quiet)

    # sessions linked from the class-schedule dashboard, plus every session link
    # found on course pages
    sids = set(re.findall(r'(course-\d+-session-\d+)"', bodies["sessions"]))
    for c in courses:
        sids |= set(re.findall(r'(course-\d+-session-\d+)', bodies.get(c, "")))
    for name in sorted(sids):
        bodies[name] = fetch(s, name, "/student/" + name, manifest, quiet)

    # calendar: the months around today, so a new term rolls in on its own
    import parse as p
    jy, jm, _ = p.today_jalali()
    months = month_window(jy, jm)
    for y, m in months:
        fetch(s, f"calendar-{y}-{m:02d}",
              f"/student/calendar?calendar=true&month={m}&year={y}", manifest, quiet)

    # day cells of the current month carry the exam-style rows
    if day_views:
        for d in range(1, 32):
            fetch(s, f"calendar-{jy}-{jm:02d}-d{d:02d}",
                  f"/student/calendar?calendar=true&month={jm}&year={jy}&day={d}",
                  manifest, quiet)

    # drop calendar files outside the window so a stale month cannot linger
    keep = {f"calendar-{y}-{m:02d}.html" for y, m in months}
    keep |= {f"calendar-{jy}-{jm:02d}-d{d:02d}.html" for d in range(1, 32)} \
        if day_views else set()
    for fn in os.listdir(PAGES):
        if fn.startswith("calendar-") and fn.endswith(".html") and fn not in keep:
            os.remove(os.path.join(PAGES, fn))

    with open(os.path.join(HERE, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=1)
    if not quiet:
        print(f"\n{len(manifest)} pages, "
              f"{sum(1 for m in manifest if m.get('panel'))} panel pages")
    return manifest


def main():
    crawl()


if __name__ == "__main__":
    main()
