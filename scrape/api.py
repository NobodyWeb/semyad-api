"""HTTP API over the scraped panel data — for a site, bot or dashboard.

    python scrape/api.py            # http://127.0.0.1:8770
    API_PORT=9000 API_TOKEN=secret python scrape/api.py

No timer: a GET crawls first when the snapshot is older than MAX_AGE_MINUTES
(default 60). A request with ?refresh=1 forces a crawl, ?stale=1 serves the cache,
and POST /api/v1/refresh forces one from a client.
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from flask import Flask, jsonify, request, Response  # noqa: E402

import store  # noqa: E402

HOST = os.environ.get("API_HOST", "127.0.0.1")
PORT = int(os.environ.get("API_PORT", "8770"))
TOKEN = os.environ.get("API_TOKEN", "")
MAX_AGE = float(os.environ.get("MAX_AGE_MINUTES", "60"))

app = Flask(__name__)
app.json.ensure_ascii = False


def _cors(resp):
    resp.headers["Access-Control-Allow-Origin"] = "*"
    resp.headers["Access-Control-Allow-Headers"] = "Content-Type, X-API-Token"
    resp.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    return resp


@app.after_request
def after(resp):
    return _cors(resp)


def _maybe_refresh(force=False):
    """Crawl only when asked to: forced, or the cached snapshot is too old."""
    age = store.age_minutes()
    if not force and age is not None and age < MAX_AGE:
        return None
    return store.refresh(reason="forced" if force else "stale",
                         deep=bool(request.args.get("deep")))


@app.before_request
def _serve_fresh():
    """Refresh-on-read. Opt out with ?stale=1 when you want the fast path."""
    if request.method != "GET":
        return None
    if not (request.path == "/" or request.path.startswith("/api/v1/")):
        return None
    if request.args.get("stale") == "1" and store.meta():
        return None
    force = request.args.get("refresh") == "1"
    if force and not _authorized():
        return _forbidden()
    _maybe_refresh(force=force)
    return None


def _authorized():
    if not TOKEN:
        return True
    return TOKEN in (request.headers.get("X-API-Token"),
                     request.args.get("token"))


def _forbidden():
    return jsonify({"error": "unauthorized",
                    "hint": "send X-API-Token or ?token="}), 401


@app.get("/")
def index():
    return Response(INDEX_HTML, mimetype="text/html; charset=utf-8")


@app.get("/demo")
def demo():
    page = os.path.join(os.path.dirname(os.path.dirname(
        os.path.abspath(__file__))), "web", "next-classes.html")
    try:
        with open(page, encoding="utf-8") as f:
            return Response(f.read(), mimetype="text/html")
    except OSError:
        return jsonify({"error": "demo page missing", "path": page}), 404


@app.get("/health")
def health():
    m = store.meta() or {}
    return jsonify({"ok": bool(m.get("ok")), "refreshed_at": m.get("refreshed_at"),
                    "age_minutes": None if store.age_minutes() is None
                    else round(store.age_minutes(), 1),
                    "counts": m.get("counts", {}),
                    "student": m.get("student", ""),
                    "semester": m.get("semester", "")})


@app.get("/api/v1/meta")
def meta():
    return jsonify(store.meta() or {})


@app.get("/api/v1/all")
def all_data():
    return jsonify(store.data())


@app.get("/api/v1/courses")
def courses():
    return jsonify({"count": len(store.courses()), "courses": store.courses()})


@app.get("/api/v1/sessions")
def sessions():
    q = request.args

    def flag(name):
        v = q.get(name)
        if v is None or v == "":
            return None
        return v not in ("0", "false", "no")

    rows = store.sessions(upcoming=flag("upcoming"), course=q.get("course"),
                          status=q.get("status"),
                          limit=int(q["limit"]) if q.get("limit") else None)
    return jsonify({"count": len(rows), "sessions": rows})


@app.get("/api/v1/sessions/<sid>")
def one_session(sid):
    s = store.session(sid)
    if not s:
        return jsonify({"error": "not found", "session_id": sid}), 404
    return jsonify(s)


@app.get("/api/v1/next")
def next_():
    limit = int(request.args.get("limit", "5"))
    rows = store.next_sessions(limit)
    return jsonify({"count": len(rows), "server_time": _now(), "sessions": rows})


@app.get("/api/v1/calendar.ics")
def calendar():
    text = store.ics()
    if text is None:
        return jsonify({"error": "no calendar yet — POST /api/v1/refresh"}), 503
    return Response(text, mimetype="text/calendar",
                    headers={"Content-Disposition":
                             "inline; filename=university-program.ics"})


@app.get("/api/v1/report.md")
def report():
    text = store.report()
    if text is None:
        return jsonify({"error": "no report yet"}), 503
    return Response(text, mimetype="text/markdown")


@app.post("/api/v1/refresh")
def refresh():
    if not _authorized():
        return _forbidden()
    meta = store.refresh(reason="api", deep=bool(request.args.get("deep")))
    code = 200 if meta.get("ok") else 502
    return jsonify(meta), code


@app.route("/api/v1/refresh", methods=["OPTIONS"])
def refresh_options():
    return ("", 204)


@app.errorhandler(404)
def not_found(_):
    return jsonify({"error": "not found", "see": "/"}), 404


def _now():
    import datetime
    return datetime.datetime.now(store.TEHRAN).isoformat(timespec="seconds")


INDEX_HTML = """<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8">
<title>Semyad API — سامانه سمیاد دانشگاه ملی مهارت آذربایجان شرقی</title>
<style>
 body{font:15px/1.7 system-ui,Tahoma,sans-serif;max-width:820px;margin:40px auto;padding:0 16px}
 h1{font-size:20px} code{background:#f1f1f1;padding:2px 5px;border-radius:4px}
 li{margin:6px 0} a{color:#0b57d0;text-decoration:none}
 .muted{color:#666}
</style>
<h1>API سامانه سمیاد — دانشگاه ملی مهارت آذربایجان شرقی</h1>
<p class="muted">همه اندپوینت‌ها JSON برمی‌گردانند (به‌جز تقویم و گزارش).</p>
<ul>
 <li><a href="/health">GET /health</a> — وضعیت و سن آخرین به‌روزرسانی</li>
 <li><a href="/api/v1/courses">GET /api/v1/courses</a> — درس‌های ترم</li>
 <li><a href="/api/v1/sessions?upcoming=1">GET /api/v1/sessions?upcoming=1</a>
     — جلسه‌ها (<code>course=</code>, <code>status=</code>, <code>limit=</code>)</li>
 <li><a href="/api/v1/sessions/60622">GET /api/v1/sessions/&lt;id&gt;</a> — یک جلسه</li>
 <li><a href="/api/v1/next?limit=3">GET /api/v1/next?limit=3</a> — کلاس‌های بعدی</li>
 <li><a href="/api/v1/all">GET /api/v1/all</a> — کل داده در یک JSON</li>
 <li><a href="/api/v1/meta">GET /api/v1/meta</a> — متادیتای آخرین کرال</li>
 <li><a href="/api/v1/calendar.ics">GET /api/v1/calendar.ics</a> — فایل تقویم</li>
 <li><a href="/api/v1/report.md">GET /api/v1/report.md</a> — گزارش فارسی</li>
 <li><code>POST /api/v1/refresh</code> — به‌روزرسانی فوری</li>
</ul>
<p><a href="/demo">/demo</a> — نمونه صفحه «کلاس‌های بعدی» که همین API را می‌خواند.</p>
</html>"""


def pick_port(host, start, count=50):
    """First port in [start, start+count) that we can actually bind."""
    import socket
    for p in range(start, start + count):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind((host, p))
            except OSError:
                continue
            return p
    raise SystemExit(f"no free port in {start}..{start + count - 1}")


def _ensure_streams():
    """pythonw.exe starts with stdout/stderr = None; send logs to data/api.log."""
    if sys.stdout is not None and sys.stderr is not None:
        return
    os.makedirs(store.DATA, exist_ok=True)
    log = open(os.path.join(store.DATA, "api.log"), "a", encoding="utf-8",
               buffering=1)
    if sys.stdout is None:
        sys.stdout = log
    if sys.stderr is None:
        sys.stderr = log


def already_running(host, start, count=10):
    """URL of an instance of this server already listening nearby, else None."""
    import urllib.request
    if start <= 0 or host not in ("127.0.0.1", "localhost"):
        return None
    for p in range(start, start + count):
        try:
            with urllib.request.urlopen(f"http://{host}:{p}/health", timeout=0.4) as r:
                if r.headers.get("Content-Type", "").startswith("application/json"):
                    body = r.read(200).decode("utf-8", "replace")
                    if '"refreshed_at"' in body:
                        return f"http://{host}:{p}"
        except Exception:  # noqa: BLE001
            continue
    return None


def main():
    global PORT
    _ensure_streams()
    busy = already_running(HOST, PORT)
    if busy:
        print(f"already running at {busy} — not starting a second copy", flush=True)
        return
    PORT = pick_port(HOST, PORT)
    print(f"listening on http://{HOST}:{PORT}  (on-demand, stale after {MAX_AGE:g} min)",
          flush=True)
    app.run(host=HOST, port=PORT, threaded=True, debug=False, use_reloader=False)


if __name__ == "__main__":
    main()
