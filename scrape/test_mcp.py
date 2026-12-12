"""Smoke-test the MCP stdio server: initialize, tools/list, one call per tool."""
import json
import subprocess
import sys

SERVER = [sys.executable, "scrape/mcp_server.py"]
msgs = [
    {"jsonrpc": "2.0", "id": 1, "method": "initialize",
     "params": {"protocolVersion": "2025-06-18", "capabilities": {},
                "clientInfo": {"name": "test", "version": "0"}}},
    {"jsonrpc": "2.0", "method": "notifications/initialized"},
    {"jsonrpc": "2.0", "id": 2, "method": "tools/list"},
    {"jsonrpc": "2.0", "id": 3, "method": "tools/call",
     "params": {"name": "university_health", "arguments": {}}},
    {"jsonrpc": "2.0", "id": 4, "method": "tools/call",
     "params": {"name": "list_courses", "arguments": {}}},
    {"jsonrpc": "2.0", "id": 5, "method": "tools/call",
     "params": {"name": "next_sessions", "arguments": {"limit": 2}}},
    {"jsonrpc": "2.0", "id": 6, "method": "tools/call",
     "params": {"name": "get_session", "arguments": {"session_id": "60622"}}},
    {"jsonrpc": "2.0", "id": 7, "method": "tools/call",
     "params": {"name": "get_calendar_ics", "arguments": {"max_chars": 300}}},
    {"jsonrpc": "2.0", "id": 8, "method": "tools/call",
     "params": {"name": "nope", "arguments": {}}},
    {"jsonrpc": "2.0", "id": 9, "method": "ping"},
]
payload = "\n".join(json.dumps(m, ensure_ascii=False) for m in msgs) + "\n"
p = subprocess.run(SERVER, input=payload.encode("utf-8"),
                   capture_output=True, timeout=180)
out = p.stdout.decode("utf-8").strip().splitlines()
print("stderr:", p.stderr.decode("utf-8")[:300])
print("responses:", len(out), "(expected 9: notification gets none)")
for line in out:
    r = json.loads(line)
    mid = r.get("id")
    if "error" in r:
        print(f"#{mid} ERROR {r['error']}")
        continue
    res = r["result"]
    if mid == 2:
        print("#2 tools:", [t["name"] for t in res["tools"]])
    elif mid == 1:
        print("#1", res["protocolVersion"], res["serverInfo"]["name"],
              "caps:", list(res["capabilities"]))
    elif mid == 9:
        print("#9 ping ok")
    else:
        text = res["content"][0]["text"]
        data = json.loads(text)
        if res.get("isError"):
            print(f"#{mid} isError {data}")
        else:
            head = list(data)[:4] if isinstance(data, dict) else data
            print(f"#{mid} ok keys={head}")
            if mid == 5:
                print("   ", [(s["course_name"], s["gregorian"], s["time"])
                              for s in data["sessions"]])
            if mid == 7:
                print("   ", data["chars"], data["truncated"], data["ics"][:20])
