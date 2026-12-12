"""Zero-dependency Python SDK for Semyad Public API.

سامانه سمیاد دانشگاه ملی مهارت آذربایجان شرقی (lms17.tvu.ac.ir & lms*.tvu.ac.ir)
"""

from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from typing import Any


class SemyadApiError(Exception):
    def __init__(self, message: str, code: str = "API_ERROR", status: int = 500, body: Any = None):
        super().__init__(message)
        self.code = code
        self.status = status
        self.body = body


class SemyadClient:
    def __init__(
        self,
        base_url: str = "https://lms-tvu-api.master-armin-yt.workers.dev",
        token: str = "",
        access_key: str = "",
        host: str = "lms17.tvu.ac.ir",
        timeout: int = 20,
    ):
        self.base_url = base_url.rstrip("/")
        self.token = token
        self.access_key = access_key
        self.host = host
        self.timeout = timeout

    def _headers(self, extra: dict[str, str] | None = None) -> dict[str, str]:
        h: dict[str, str] = {"User-Agent": "semyad-python-sdk/3.0"}
        if self.token:
            h["Authorization"] = f"Bearer {self.token}"
        elif self.access_key:
            h["x-access-key"] = self.access_key
        if extra:
            h.update(extra)
        return h

    def _request(self, path: str, method: str = "GET", payload: dict[str, Any] | None = None, raw: bool = False) -> Any:
        data = None
        extra: dict[str, str] = {}
        if payload is not None:
            data = json.dumps(payload).encode("utf-8")
            extra["Content-Type"] = "application/json"
        req = urllib.request.Request(self.base_url + path, data=data, headers=self._headers(extra), method=method)
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                text = resp.read().decode("utf-8")
                return text if raw else json.loads(text)
        except urllib.error.HTTPError as exc:
            err_text = exc.read().decode("utf-8", errors="replace")
            try:
                err_body = json.loads(err_text)
            except Exception:
                err_body = {"error": err_text}
            raise SemyadApiError(
                err_body.get("error") or f"HTTP {exc.code}",
                code=err_body.get("code", "API_ERROR"),
                status=exc.code,
                body=err_body,
            ) from exc

    def health(self) -> dict[str, Any]:
        return self._request("/health")

    def login(self, username: str, password: str, host: str | None = None) -> dict[str, Any]:
        res = self._request("/api/v1/auth/login", method="POST", payload={
            "username": username,
            "password": password,
            "host": host or self.host,
        })
        self.token = res["token"]
        self.host = res.get("host", self.host)
        return res

    def login_with_cookie(self, cookie: str, host: str | None = None) -> dict[str, Any]:
        res = self._request("/api/v1/auth/cookie", method="POST", payload={
            "cookie": cookie,
            "host": host or self.host,
        })
        self.token = res["token"]
        self.host = res.get("host", self.host)
        return res

    def me(self) -> dict[str, Any]:
        return self._request("/api/v1/auth/me")

    def profile(self) -> dict[str, Any]:
        return self._request("/api/v1/profile")

    def courses(self, term: str | int | None = None, nocache: bool = False) -> dict[str, Any]:
        q = {}
        if term is not None:
            q["term"] = str(term)
        if nocache:
            q["nocache"] = "1"
        qs = f"?{urllib.parse.urlencode(q)}" if q else ""
        return self._request(f"/api/v1/courses{qs}")

    def course(self, course_id: str | int) -> dict[str, Any]:
        return self._request(f"/api/v1/courses/{course_id}")

    def course_chats(self, course_id: str | int) -> dict[str, Any]:
        return self._request(f"/api/v1/courses/{course_id}/chats")

    def sessions(
        self,
        upcoming: bool = False,
        course_id: str | int | None = None,
        course: str | None = None,
        date_from: str | None = None,
        date_to: str | None = None,
        nocache: bool = False,
    ) -> dict[str, Any]:
        q: dict[str, str] = {}
        if upcoming:
            q["upcoming"] = "1"
        if course_id is not None:
            q["course_id"] = str(course_id)
        if course:
            q["course"] = course
        if date_from:
            q["from"] = date_from
        if date_to:
            q["to"] = date_to
        if nocache:
            q["nocache"] = "1"
        qs = f"?{urllib.parse.urlencode(q)}" if q else ""
        return self._request(f"/api/v1/sessions{qs}")

    def session(self, session_id: str | int, course_id: str | int | None = None) -> dict[str, Any]:
        qs = f"?course_id={course_id}" if course_id is not None else ""
        return self._request(f"/api/v1/sessions/{session_id}{qs}")

    def join_session(self, session_id: str | int, course_id: str | int | None = None) -> dict[str, Any]:
        qs = f"?course_id={course_id}" if course_id is not None else ""
        return self._request(f"/api/v1/sessions/{session_id}/join{qs}")

    def next(self, limit: int = 5) -> dict[str, Any]:
        return self._request(f"/api/v1/next?limit={int(limit)}")

    def homeworks(self) -> dict[str, Any]:
        return self._request("/api/v1/homeworks")

    def exams(self) -> dict[str, Any]:
        return self._request("/api/v1/exams")

    def certificates(self) -> dict[str, Any]:
        return self._request("/api/v1/certificates")

    def tickets(self) -> dict[str, Any]:
        return self._request("/api/v1/tickets")

    def all(self) -> dict[str, Any]:
        return self._request("/api/v1/all")

    def calendar_ics(self) -> str:
        return self._request("/api/v1/calendar.ics", raw=True)

    def report_markdown(self) -> str:
        return self._request("/api/v1/report.md", raw=True)
