// Zero-dependency JavaScript/ESM SDK for Semyad Public API
// سامانه سمیاد دانشگاه ملی مهارت آذربایجان شرقی

export class SemyadApiError extends Error {
  constructor(message, code = "API_ERROR", status = 500, body = null) {
    super(message);
    this.name = "SemyadApiError";
    this.code = code;
    this.status = status;
    this.body = body;
  }
}

export class SemyadClient {
  /**
   * @param {object} [options]
   * @param {string} [options.baseUrl] Worker base URL
   * @param {string} [options.token] Stateless Bearer token (smyd1...)
   * @param {string} [options.accessKey] Legacy x-access-key (self-hosted KV mode)
   * @param {string} [options.host] Default Semyad host (e.g. "lms17.tvu.ac.ir")
   * @param {typeof fetch} [options.fetch] Custom fetch implementation
   */
  constructor({
    baseUrl = "https://lms-tvu-api.master-armin-yt.workers.dev",
    token = "",
    accessKey = "",
    host = "lms17.tvu.ac.ir",
    fetch: fetchImpl,
  } = {}) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.token = token;
    this.accessKey = accessKey;
    this.host = host;
    this._fetch = fetchImpl || ((u, o) => globalThis.fetch(u, o));
  }

  _headers(extra = {}) {
    const h = { ...extra };
    if (this.token) h.authorization = `Bearer ${this.token}`;
    else if (this.accessKey) h["x-access-key"] = this.accessKey;
    return h;
  }

  async _request(path, { method = "GET", body, raw = false } = {}) {
    const headers = this._headers(body !== undefined ? { "content-type": "application/json" } : {});
    const res = await this._fetch(this.baseUrl + path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (raw) {
      const text = await res.text();
      if (!res.ok) throw new SemyadApiError(text || `HTTP ${res.status}`, "API_ERROR", res.status);
      return text;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new SemyadApiError(
        data.error || `HTTP ${res.status}`,
        data.code || "API_ERROR",
        res.status,
        data
      );
    }
    return data;
  }

  async health() { return this._request("/health"); }

  async login(username, password, host = this.host) {
    const data = await this._request("/api/v1/auth/login", {
      method: "POST",
      body: { username, password, host },
    });
    this.token = data.token;
    this.host = data.host || host;
    return data;
  }

  async loginWithCookie(cookie, host = this.host) {
    const data = await this._request("/api/v1/auth/cookie", {
      method: "POST",
      body: { cookie, host },
    });
    this.token = data.token;
    this.host = data.host || host;
    return data;
  }

  async me() { return this._request("/api/v1/auth/me"); }
  async profile() { return this._request("/api/v1/profile"); }

  async courses({ term, nocache } = {}) {
    const q = new URLSearchParams();
    if (term) q.set("term", String(term));
    if (nocache) q.set("nocache", "1");
    const qs = q.toString();
    return this._request(`/api/v1/courses${qs ? "?" + qs : ""}`);
  }

  async course(courseId) { return this._request(`/api/v1/courses/${encodeURIComponent(courseId)}`); }
  async courseChats(courseId) { return this._request(`/api/v1/courses/${encodeURIComponent(courseId)}/chats`); }

  async sessions({ upcoming, courseId, course, from, to, nocache } = {}) {
    const q = new URLSearchParams();
    if (upcoming) q.set("upcoming", "1");
    if (courseId) q.set("course_id", String(courseId));
    if (course) q.set("course", course);
    if (from) q.set("from", from);
    if (to) q.set("to", to);
    if (nocache) q.set("nocache", "1");
    const qs = q.toString();
    return this._request(`/api/v1/sessions${qs ? "?" + qs : ""}`);
  }

  async session(sessionId, { courseId } = {}) {
    const qs = courseId ? `?course_id=${encodeURIComponent(courseId)}` : "";
    return this._request(`/api/v1/sessions/${encodeURIComponent(sessionId)}${qs}`);
  }

  async joinSession(sessionId, { courseId } = {}) {
    const qs = courseId ? `?course_id=${encodeURIComponent(courseId)}` : "";
    return this._request(`/api/v1/sessions/${encodeURIComponent(sessionId)}/join${qs}`);
  }

  async next(limit = 5) { return this._request(`/api/v1/next?limit=${encodeURIComponent(limit)}`); }
  async homeworks() { return this._request("/api/v1/homeworks"); }
  async exams() { return this._request("/api/v1/exams"); }
  async certificates() { return this._request("/api/v1/certificates"); }
  async tickets() { return this._request("/api/v1/tickets"); }
  async all() { return this._request("/api/v1/all"); }
  async calendarIcs() { return this._request("/api/v1/calendar.ics", { raw: true }); }
  async reportMarkdown() { return this._request("/api/v1/report.md", { raw: true }); }
}

export default SemyadClient;
