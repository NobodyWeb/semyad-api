"""Smoke-test the HTTP API on 127.0.0.1:8770 (start api.py first)."""
import json
import urllib.request as u

B = "http://127.0.0.1:8770"


def get(p):
    r = u.urlopen(B + p, timeout=30)
    return r.status, r.headers.get("Content-Type"), r.read()


st, ct, b = get("/health")
print("health", st, ct, b.decode()[:160])
st, ct, b = get("/api/v1/courses")
d = json.loads(b)
print("courses", d["count"], [c["name"] for c in d["courses"]][:3])
st, ct, b = get("/api/v1/next?limit=3")
d = json.loads(b)
print("next", d["count"],
      [(s["course_name"], s["gregorian"], s["time"]) for s in d["sessions"]])
st, ct, b = get("/api/v1/calendar.ics")
print("ics", st, ct, len(b), b[:15])
st, ct, b = get("/api/v1/report.md")
print("report", st, ct, len(b))
st, ct, b = get("/api/v1/sessions?upcoming=0&limit=2")
print("past", json.loads(b)["count"])
st, ct, b = get("/api/v1/sessions/60622")
print("one", json.loads(b)["title"][:40])
st, ct, b = get("/api/v1/all")
print("all keys", len(json.loads(b)))
st, ct, b = get("/index-does-not-exist") if False else (None, None, None)
try:
    get("/nope")
except u.HTTPError as e:
    print("404 ->", e.code, json.loads(e.read())["error"])
req = u.Request(B + "/api/v1/refresh", method="POST")
with u.urlopen(req, timeout=180) as r:
    print("refresh POST", r.status, json.loads(r.read()).get("ok"))
st, ct, b = get("/health")
print("health after", json.loads(b)["refreshed_at"])
