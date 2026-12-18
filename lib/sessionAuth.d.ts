export interface SessionRedis {
  get(key: string): Promise<unknown>
}

export interface SessionDeps {
  authSecret?: string
  redis: SessionRedis | null
}

export type SessionResult =
  | { ok: true; bypass: true; userId: null; email: null; role: 'admin' }
  | { ok: true; bypass: false; userId: string; email: string; role: string }
  | { ok: false; status: 401 | 503; error: string }

export type AdminResult =
  | { ok: true; userId: string | null; email: string | null }
  | { ok: false; status: number; error: string }

export declare function authorizeSession(cookieHeader: string, deps: SessionDeps): Promise<SessionResult>

export declare function requireAdmin(session: SessionResult): AdminResult
