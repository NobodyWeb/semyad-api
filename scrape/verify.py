"""Sanity check of every deliverable in data/ (counts, empties, cross-consistency)."""
import csv
import json

d = json.load(open("data/university.json", encoding="utf-8"))
print("keys:", list(d))
print("student:", d["student"].get("full_name"), "| depts:", d["departments"][:1])
print("courses:", len(d["courses"]), "sessions:", len(d["sessions"]),
      "events:", len(d["calendar_events"]))
print("empty sections:", {k: len(d[k]) for k in ("exams", "homeworks", "certificates", "tickets")})

missing = [s["session_id"] for s in d["sessions"]
           if not (s.get("status") and s.get("time") and s.get("course_name")
                   and s.get("teacher") and s.get("gregorian"))]
print("sessions missing fields:", missing)

no_teacher = [c["name"] for c in d["courses"] if not c.get("teacher")]
print("courses missing teacher:", no_teacher)

bad = [s for s in d["sessions"] if s.get("end_time") and s["end_time"] < s["time"]]
print("bad end_time:", len(bad))

sess_ids = {s["session_id"] for s in d["sessions"]}
ev_ids = {e["link"].split("-")[3]: e for e in d["calendar_events"] if e["link"]}
print("events not in sessions:", set(ev_ids) - sess_ids)
print("sessions not in events:", sess_ids - set(ev_ids))

rows = list(csv.DictReader(open("data/sessions.csv", encoding="utf-8-sig")))
print("sessions.csv rows:", len(rows), "| empty url:", sum(1 for r in rows if not r["url"]))
rows = list(csv.DictReader(open("data/courses.csv", encoding="utf-8-sig")))
print("courses.csv rows:", len(rows))
rows = list(csv.DictReader(open("data/calendar_events.csv", encoding="utf-8-sig")))
print("calendar_events.csv rows:", len(rows))

first = d["sessions"][0]
print("\nfirst session:", json.dumps(first, ensure_ascii=False, indent=1))
