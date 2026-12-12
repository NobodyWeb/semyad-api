"""The single source of truth: refresh the crawl, rewrite data/, answer queries.

Everything else (HTTP API, MCP server, CLI) goes through this module, so a
refresh happens once even when several front-ends ask for the same data.
"""

import json
import os
import re
import threading
import time
from datetime import datetime, timedelta, timezone

import crawl
import parse

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
DATA = os.path.join(ROOT, "data")
META = os.path.join(DATA, "meta.json")
JSON_FILE = os.path.join(DATA, "university.json")
ICS_FILE = os.path.join(DATA, "program.ics")
REPORT_FILE = os.path.join(DATA, "report.md")
LOCK = os.path.join(HERE, ".refresh.lock")
LOCK_STALE = 15 * 60  # seconds
TEHRAN = timezone(timedelta(hours=3, minutes=30))

CACHE = {"mtime": None, "data": None, "meta": None}
BUSY = threading.Lock()


def _atomic_write(path, text):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="") as f:
        f.write(text)
    os.replace(tmp, path)


def _read_json(path, default=None):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


# ------------------------------------------------------------------ refresh
def _take_lock():
    try:
        fd = os.open(LOCK, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
    except FileExistsError:
        try:
            age = time.time() - os.path.getmtime(LOCK)
        except OSError:
            age = 0
        if age > LOCK_STALE:
            os.remove(LOCK)
            return _take_lock()
        return False
    os.write(fd, str(os.getpid()).encode())
    os.close(fd)
    return True


def _drop_lock():
    try:
        os.remove(LOCK)
    except OSError:
        pass


def _diff(prev, data):
    """Human-readable change list between two snapshots (session ids)."""
    if not prev:
        return {"new_sessions": [], "removed_sessions": [], "status_changed": []}
    old = {s["session_id"]: s for s in prev.get("sessions", [])}
    new = {s["session_id"]: s for s in data.get("sessions", [])}
    status = [{"session_id": sid, "course": new[sid].get("course_name"),
               "from": old[sid].get("status"), "to": new[sid].get("status")}
              for sid in new.keys() & old.keys()
              if old[sid].get("status") != new[sid].get("status")]
    return {"new_sessions": [new[sid] for sid in sorted(new.keys() - old.keys())],
            "removed_sessions": [old[sid] for sid in sorted(old.keys() - new.keys())],
            "status_changed": status}


def refresh(reason="manual", deep=False, reuse_login=True):
    """Log in (or reuse the saved cookie), crawl, rebuild data/. Returns meta."""
    if not _take_lock():
        last = meta() or {}
        return {**last, "busy": True,
                "error": last.get("error") or
                "another refresh is already running"}
    started = time.time()
    try:
        manifest = crawl.crawl(quiet=True, day_views=deep, reuse_login=reuse_login)
        data, sess, events, courses = parse.build()
        prev = _read_json(JSON_FILE)
        now = datetime.now(TEHRAN)
        upcoming = [s for s in sess if s.get("gregorian", "") >= now.date().isoformat()]
        meta = {
            "ok": True,
            "refreshed_at": now.isoformat(timespec="seconds"),
            "refreshed_local": now.strftime("%Y-%m-%d %H:%M"),
            "reason": reason,
            "duration_s": round(time.time() - started, 1),
            "student": data.get("student", {}).get("full_name", ""),
            "semester": data.get("semester", ""),
            "counts": {"courses": len(courses), "sessions": len(sess),
                       "events": len(events), "upcoming": len(upcoming),
                       "exams": len(data["exams"]),
                       "homeworks": len(data["homeworks"]),
                       "tickets": len(data["tickets"])},
            "pages": len(manifest),
            "next_session": upcoming[0] if upcoming else None,
            "changes": _diff(prev, data),
        }
        data["meta"] = {k: meta[k] for k in
                        ("refreshed_at", "refreshed_local", "counts",
                         "semester", "student")}
        parse.write_all(data, sess, events, courses)
        _atomic_write(META, json.dumps(meta, ensure_ascii=False, indent=2))
        CACHE["mtime"] = None
        return meta
    except Exception as e:  # noqa: BLE001
        err = {"ok": False, "refreshed_at": datetime.now(TEHRAN).isoformat(
                   timespec="seconds"), "reason": reason,
               "duration_s": round(time.time() - started, 1),
               "error": f"{type(e).__name__}: {e}"}
        _atomic_write(META, json.dumps(err, ensure_ascii=False, indent=2))
        return err
    finally:
        _drop_lock()


def age_minutes():
    m = meta()
    if not m or not m.get("refreshed_at"):
        return None
    try:
        return (datetime.now(TEHRAN)
                - datetime.fromisoformat(m["refreshed_at"])).total_seconds() / 60
    except ValueError:
        return None


def ensure_fresh(max_age_minutes=None):
    """Refresh only when the snapshot is missing or older than the limit."""
    limit = int(os.environ.get("MAX_AGE_MINUTES", os.environ.get("REFRESH_MINUTES", "60"))) \
        if max_age_minutes is None else max_age_minutes
    age = age_minutes()
    if age is None or age > limit:
        return refresh(reason="stale" if age is not None else "bootstrap")
    return meta()


# ------------------------------------------------------------------ readers
def data():
    """Parsed snapshot, reloaded when data/university.json changes on disk."""
    try:
        mtime = os.path.getmtime(JSON_FILE)
    except OSError:
        if not CACHE["data"]:
            ensure_fresh()
            mtime = os.path.getmtime(JSON_FILE)
        else:
            return CACHE["data"]
    if CACHE["mtime"] != mtime:
        CACHE["data"] = _read_json(JSON_FILE, {})
        CACHE["mtime"] = mtime
    return CACHE["data"]


def meta():
    return _read_json(META)


def text_file(path):
    try:
        with open(path, encoding="utf-8", newline="") as f:
            return f.read()
    except OSError:
        return None


def courses():
    return data().get("courses", [])


def sessions(upcoming=None, course=None, status=None, limit=None):
    rows = data().get("sessions", [])
    today = datetime.now(TEHRAN).date().isoformat()
    if upcoming is True:
        rows = [r for r in rows if r.get("gregorian", "") >= today]
    elif upcoming is False:
        rows = [r for r in rows if r.get("gregorian", "") < today]
    if course:
        key = str(course).lower()
        rows = [r for r in rows if key in (r.get("course_name", "") + " "
                                          + r.get("course_id", "")).lower()]
    if status:
        rows = [r for r in rows if status in (r.get("status") or "")]
    rows.sort(key=lambda r: (r.get("gregorian", ""), r.get("time", "")))
    return rows[:limit] if limit else rows


def session(session_id):
    for r in data().get("sessions", []):
        if str(r.get("session_id")) == str(session_id):
            return r
    return None


def next_sessions(limit=5):
    return sessions(upcoming=True, limit=limit)


def ics():
    return text_file(ICS_FILE)


def report():
    return text_file(REPORT_FILE)
