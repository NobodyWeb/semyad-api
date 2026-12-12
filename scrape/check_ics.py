"""Validate data/program.ics: structure, folding, required fields, TZ math."""
import re
from datetime import datetime, timedelta

raw = open("data/program.ics", encoding="utf-8", newline="").read()
assert raw.endswith("\r\n"), "must end with CRLF"
physical = raw.split("\r\n")[:-1]

# unfold: a line starting with space belongs to the previous one
logical, maxlen = [], 0
for ln in physical:
    maxlen = max(maxlen, len(ln.encode("utf-8")))
    if ln.startswith(" ") and logical:
        logical[-1] += ln[1:]
    else:
        logical.append(ln)
print("physical lines:", len(physical), "logical:", len(logical), "max octets:", maxlen)
assert maxlen <= 75, "line exceeds 75 octets"

assert logical[0] == "BEGIN:VCALENDAR" and logical[-1] == "END:VCALENDAR"
depth, events = 0, []
for ln in logical:
    if ln.startswith("BEGIN:"):
        depth += 1
    elif ln.startswith("END:"):
        depth -= 1
        assert depth >= 0, "unbalanced END"
    if ln.startswith("BEGIN:VEVENT"):
        events.append([])
    if events:
        events[-1].append(ln)
assert depth == 0, "unbalanced calendar"
print("events:", len(events))

required = ("UID:", "DTSTART", "DTEND", "SUMMARY:")
tz = timedelta(hours=3, minutes=30)
for ev in events:
    body = "\n".join(ev)
    for req in required:
        assert any(l.startswith(req) for l in ev), f"missing {req} in {ev[:2]}"
    m = re.search(r"DTSTART;TZID=Asia/Tehran:(\d{8})T(\d{4})(\d{2})", body)
    assert m, "bad DTSTART"
    start = datetime.strptime(m.group(1) + m.group(2), "%Y%m%d%H%M")
    m2 = re.search(r"DTEND;TZID=Asia/Tehran:(\d{8})T(\d{4})(\d{2})", body)
    end = datetime.strptime(m2.group(1) + m2.group(2), "%Y%m%d%H%M")
    assert end > start, f"end before start: {start} {end}"
    dur = (end - start).total_seconds() / 3600
    mdur = re.search(r"مدت: (\d{2}):(\d{2})", body)
    if mdur:
        want = int(mdur.group(1)) + int(mdur.group(2)) / 60
        assert abs(dur - want) < 1e-6, f"duration mismatch {dur} vs {want}"
print("all events: UID/DTSTART/DTEND/SUMMARY present, DTEND>DTSTART, duration matches")
print("first event:")
print("\n".join(events[0]))
