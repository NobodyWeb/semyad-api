export class SemyadApiError extends Error {
  code: string;
  status: number;
  body: unknown;
  constructor(message: string, code?: string, status?: number, body?: unknown);
}

export interface SemyadClientOptions {
  baseUrl?: string;
  token?: string;
  accessKey?: string;
  host?: string;
  fetch?: typeof fetch;
}

export interface AuthResponse {
  ok: true;
  token: string;
  token_type: "Bearer";
  host: string;
  expires_in: number;
  expires_at: string;
}

export interface Course {
  id: string;
  name: string;
  lms_code: string;
  type: string;
  teacher: string;
  url: string;
}

export interface Recording {
  title: string;
  url: string;
  duration: string;
}

export interface Session {
  course_id: string;
  session_id: string;
  course_name: string;
  teacher: string;
  title: string;
  date_fa: string;
  date_fa_short: string;
  gregorian?: string;
  time?: string;
  end_time?: string;
  duration: string;
  status: string;
  recordings?: number;
  recording_list?: Recording[];
  url: string;
}

export class SemyadClient {
  baseUrl: string;
  token: string;
  accessKey: string;
  host: string;

  constructor(options?: SemyadClientOptions);
  health(): Promise<{ ok: boolean; service: string; version: string; default_host: string }>;
  login(username: string, password: string, host?: string): Promise<AuthResponse>;
  loginWithCookie(cookie: string, host?: string): Promise<AuthResponse>;
  me(): Promise<{ ok: boolean; mode: "bearer" | "legacy"; host: string; valid?: boolean; expires_at?: string | null }>;
  profile(): Promise<{ host: string; student: Record<string, string> }>;
  courses(opts?: { term?: string | number; nocache?: boolean }): Promise<{
    host: string;
    semester: string;
    terms: Array<{ id: string; code: string; current: boolean }>;
    count: number;
    courses: Course[];
  }>;
  course(courseId: string | number): Promise<{ host: string; course: Course & { sessions: Session[] } }>;
  courseChats(courseId: string | number): Promise<{
    course_id: string;
    count: number;
    messages: Array<{ author: string; time: string; text: string }>;
  }>;
  sessions(opts?: {
    upcoming?: boolean;
    courseId?: string | number;
    course?: string;
    from?: string;
    to?: string;
    nocache?: boolean;
  }): Promise<{ host?: string; count: number; sessions: Session[] }>;
  session(sessionId: string | number, opts?: { courseId?: string | number }): Promise<{ host: string; session: Session }>;
  joinSession(sessionId: string | number, opts?: { courseId?: string | number }): Promise<{
    ok: boolean;
    session_id: string;
    course_id: string;
    url: string;
  }>;
  next(limit?: number): Promise<{ now: string; sessions: Session[] }>;
  homeworks(): Promise<{ count: number; homeworks: unknown[] }>;
  exams(): Promise<{ count: number; exams: unknown[] }>;
  certificates(): Promise<{ count: number; certificates: unknown[] }>;
  tickets(): Promise<{ count: number; tickets: unknown[] }>;
  all(): Promise<Record<string, unknown>>;
  calendarIcs(): Promise<string>;
  reportMarkdown(): Promise<string>;
}

export default SemyadClient;
