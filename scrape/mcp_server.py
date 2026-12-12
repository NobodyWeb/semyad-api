"""MCP server (stdio) exposing the panel data as tools for any MCP client.

    python scrape/mcp_server.py

Register it in Claude Desktop / Cursor / DSH as a stdio server, e.g.
    {"command": "python", "args": ["D:/User/Documents/GitHub/University/scrape/mcp_server.py"]}

Transport: newline-delimited JSON-RPC 2.0 on stdin/stdout (MCP stdio).
"""

import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import store  # noqa: E402

PROTOCOL = "2025-06-18"
SERVER = {"name": "semyad-tvu-ea", "version": "2.0.0"}

TOOLS = [
    {"name": "university_health",
     "description": "وضعیت داده‌ها: زمان آخرین به‌روزرسانی، سن داده و تعداد درس/جلسه.",
     "inputSchema": {"type": "object", "properties": {}}},
    {"name": "list_courses",
     "description": "درس‌های ترم جاری با کد LMS، کد سمیاد، نوع، استاد و لینک.",
     "inputSchema": {"type": "object", "properties": {}}},
    {"name": "list_sessions",
     "description": "جلسه‌ها و آزمون‌ها با تاریخ شمسی/میلادی، ساعت، مدت، وضعیت و استاد.",
     "inputSchema": {"type": "object", "properties": {
         "upcoming": {"type": "boolean",
                      "description": "فقط جلسه‌های امروز و بعد"},
         "course": {"type": "string", "description": "فیلتر بخشی از نام یا کد درس"},
         "status": {"type": "string", "description": "مثلاً «به پایان رسیده»"},
         "limit": {"type": "integer", "minimum": 1, "maximum": 200}}}},
    {"name": "next_sessions",
     "description": "کلاس‌های بعدی از همین حالا به ترتیب زمان.",
     "inputSchema": {"type": "object", "properties": {
         "limit": {"type": "integer", "minimum": 1, "maximum": 50,
                   "default": 5}}}},
    {"name": "get_session",
     "description": "جزئیات یک جلسه با شناسه آن.",
     "inputSchema": {"type": "object",
                     "required": ["session_id"],
                     "properties": {"session_id": {"type": "string"}}}},
    {"name": "get_calendar_ics",
     "description": "محتوای فایل تقویم iCalendar (برای افزودن کلاس‌ها به تقویم).",
     "inputSchema": {"type": "object", "properties": {
         "max_chars": {"type": "integer", "minimum": 200, "default": 12000}}}},
    {"name": "refresh_data",
     "description": "کرال تازه از سامانه و بازنویسی فایل‌های data/ (یک لاگین)."
                    " توجه: لاگین جدید، نشست فعال مرورگر را باطل می‌کند.",
     "inputSchema": {"type": "object", "properties": {
         "deep": {"type": "boolean",
                  "description": "نمای روزانه تقویم هم خوانده شود (کندتر)"}}}},
]


def _json(payload):
    return json.dumps(payload, ensure_ascii=False)


def _text(payload):
    return {"content": [{"type": "text", "text": _json(payload)}]}


def call_tool(name, args):
    args = args or {}
    if name == "university_health":
        return _text({"meta": store.meta() or {},
                      "age_minutes": None if store.age_minutes() is None
                      else round(store.age_minutes(), 1),
                      "data_file": store.JSON_FILE})
    if name == "list_courses":
        return _text({"count": len(store.courses()), "courses": store.courses()})
    if name == "list_sessions":
        rows = store.sessions(upcoming=args.get("upcoming"),
                              course=args.get("course"),
                              status=args.get("status"),
                              limit=args.get("limit"))
        return _text({"count": len(rows), "sessions": rows})
    if name == "next_sessions":
        rows = store.next_sessions(int(args.get("limit") or 5))
        return _text({"count": len(rows), "sessions": rows})
    if name == "get_session":
        s = store.session(args.get("session_id"))
        if not s:
            return {"isError": True,
                    "content": [{"type": "text",
                                 "text": _json({"error": "session not found"})}]}
        return _text(s)
    if name == "get_calendar_ics":
        text = store.ics()
        if text is None:
            return {"isError": True,
                    "content": [{"type": "text",
                                 "text": _json({"error": "no calendar yet"})}]}
        cap = int(args.get("max_chars") or 12000)
        return _text({"chars": len(text), "truncated": len(text) > cap,
                      "path": store.ICS_FILE, "ics": text[:cap]})
    if name == "refresh_data":
        meta = store.refresh(reason="mcp", deep=bool(args.get("deep")))
        return _text(meta)
    return {"isError": True,
            "content": [{"type": "text",
                         "text": _json({"error": f"unknown tool: {name}"})}]}


def handle(msg):
    """Return a response dict, or None for notifications."""
    method = msg.get("method")
    mid = msg.get("id")
    params = msg.get("params") or {}
    if mid is None and method:
        return None  # notification: initialized, cancelled, ...
    if method == "initialize":
        return {"jsonrpc": "2.0", "id": mid, "result": {
            "protocolVersion": params.get("protocolVersion") or PROTOCOL,
            "capabilities": {"tools": {"listChanged": False}},
            "serverInfo": SERVER,
            "instructions": "داده‌های سامانه سمیاد دانشگاه ملی مهارت آذربایجان شرقی.",
        }}
    if method == "ping":
        return {"jsonrpc": "2.0", "id": mid, "result": {}}
    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": mid, "result": {"tools": TOOLS}}
    if method == "tools/call":
        name = params.get("name")
        try:
            result = call_tool(name, params.get("arguments"))
        except Exception as e:  # noqa: BLE001
            result = {"isError": True, "content": [
                {"type": "text", "text": _json({"error": str(e)})}]}
        return {"jsonrpc": "2.0", "id": mid, "result": result}
    if method in ("resources/list", "prompts/list"):
        key = "resources" if method.startswith("resources") else "prompts"
        return {"jsonrpc": "2.0", "id": mid, "result": {key: []}}
    return {"jsonrpc": "2.0", "id": mid,
            "error": {"code": -32601, "message": f"method not found: {method}"}}


def main():
    for stream in (sys.stdin, sys.stdout):
        try:
            stream.reconfigure(encoding="utf-8")
        except (AttributeError, ValueError):
            pass
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except ValueError:
            sys.stdout.write(_json({"jsonrpc": "2.0", "id": None, "error": {
                "code": -32700, "message": "parse error"}}) + "\n")
            sys.stdout.flush()
            continue
        resp = handle(msg)
        if resp is not None:
            sys.stdout.write(_json(resp) + "\n")
            sys.stdout.flush()


if __name__ == "__main__":
    main()
