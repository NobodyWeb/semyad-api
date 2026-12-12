"""One-shot refresh from the command line (also what the scheduled task runs).

    python scrape/refresh.py            # reuse the saved cookie, else log in
    python scrape/refresh.py --deep     # also read every day cell of the calendar
    python scrape/refresh.py --json     # machine-readable result

Exit code 0 = fresh snapshot written, 1 = failed (details in data/meta.json).
"""

import argparse
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import store  # noqa: E402


def main():
    ap = argparse.ArgumentParser(description="refresh data/ from the LMS panel")
    ap.add_argument("--deep", action="store_true",
                    help="read every day cell of the calendar too (slower)")
    ap.add_argument("--force", action="store_true",
                    help="crawl even when the snapshot is still young")
    ap.add_argument("--json", action="store_true", help="print the full meta JSON")
    args = ap.parse_args()

    if not args.force and not args.deep and (store.age_minutes() or 0) < 1:
        meta = store.meta() or {}
        if not meta.get("ok"):
            meta = store.refresh(reason="cli", deep=args.deep)
    else:
        meta = store.refresh(reason="cli", deep=args.deep)

    if args.json:
        print(json.dumps(meta, ensure_ascii=False, indent=2))
    elif meta.get("ok"):
        c = meta.get("counts", {})
        print(f"ok  {meta.get('refreshed_at')}  {meta.get('duration_s')}s  "
              f"courses={c.get('courses')} sessions={c.get('sessions')} "
              f"upcoming={c.get('upcoming')}")
        ch = meta.get("changes") or {}
        for s in ch.get("new_sessions", []):
            print(f"  + {s.get('course_name')} {s.get('date_fa_short')} "
                  f"{s.get('time')} — {s.get('title')}")
        for s in ch.get("status_changed", []):
            print(f"  ~ {s.get('course')} {s.get('from')} -> {s.get('to')}")
    else:
        print(f"FAILED: {meta.get('error')}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
