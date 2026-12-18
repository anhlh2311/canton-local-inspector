import { jwtVerify } from 'jose'

function readCookie(cookieHeader) {
  const match = String(cookieHeader || '').match(/(?:^|;\s*)canton-session=([^;]+)/)
  return match ? match[1] : ''
}

export async function authorizeSession(cookieHeader, deps) {
  const authSecret = deps?.authSecret || ''
  if (!authSecret) {
    return { ok: true, bypass: true, userId: null, email: null, role: 'admin' }
  }

  const token = readCookie(cookieHeader)
  if (!token) return { ok: false, status: 401, error: 'Authentication required' }

  let payload
  try {
    payload = (await jwtVerify(token, new TextEncoder().encode(authSecret))).payload
  } catch {
    return { ok: false, status: 401, error: 'Authentication required' }
  }
  if (payload.denied || !payload.sub) {
    return { ok: false, status: 401, error: 'Authentication required' }
  }
  if (!deps?.redis) {
    return { ok: false, status: 503, error: 'Session store unavailable' }
  }

  let record
  try {
    record = await deps.redis.get(`canton:users:${payload.sub}`)
  } catch {
    return { ok: false, status: 503, error: 'Session store unavailable' }
  }
  if (!record || !record.role) {
    return { ok: false, status: 401, error: 'Authentication required' }
  }
  return {
    ok: true,
    bypass: false,
    userId: String(payload.sub),
    email: String(record.email || ''),
    role: String(record.role),
  }
}

export function requireAdmin(session) {
  if (!session.ok) return { ok: false, status: session.status, error: session.error }
  if (session.bypass) return { ok: true, userId: null, email: null }
  if (session.role !== 'admin') return { ok: false, status: 403, error: 'Admin access required' }
  return { ok: true, userId: session.userId, email: session.email }
}
