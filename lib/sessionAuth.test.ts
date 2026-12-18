import { describe, expect, it } from 'vitest'
import { SignJWT } from 'jose'
import { authorizeSession, requireAdmin } from './sessionAuth.js'

const secret = 'test-secret'

async function cookie(claims: Record<string, unknown>): Promise<string> {
  const jwt = await new SignJWT(claims)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(secret))
  return `canton-session=${jwt}`
}

describe('authorizeSession', () => {
  it('bypasses when no auth secret is configured', async () => {
    const session = await authorizeSession('', { authSecret: '', redis: null })
    expect(session).toEqual({ ok: true, bypass: true, userId: null, email: null, role: 'admin' })
  })

  it('rejects a missing or denied cookie', async () => {
    const missing = await authorizeSession('', { authSecret: secret, redis: { async get() { return null } } })
    expect(missing).toMatchObject({ ok: false, status: 401 })
    const denied = await authorizeSession(await cookie({ denied: true, sub: 'user-1' }), {
      authSecret: secret,
      redis: { async get() { return { role: 'admin', email: 'a@example.com' } } },
    })
    expect(denied).toMatchObject({ ok: false, status: 401 })
  })

  it('uses the Redis role and rejects a deleted user', async () => {
    const header = await cookie({ sub: 'user-1', role: 'admin', email: 'stale@example.com' })
    const redis = {
      async get(key: string) {
        expect(key).toBe('canton:users:user-1')
        return { role: 'viewer', email: 'viewer@example.com' }
      },
    }
    const session = await authorizeSession(header, { authSecret: secret, redis })
    expect(session).toEqual({
      ok: true,
      bypass: false,
      userId: 'user-1',
      email: 'viewer@example.com',
      role: 'viewer',
    })

    const deleted = await authorizeSession(header, {
      authSecret: secret,
      redis: { async get() { return null } },
    })
    expect(deleted).toMatchObject({ ok: false, status: 401 })
  })

  it('fails closed when Redis is missing or throws', async () => {
    const header = await cookie({ sub: 'user-1', role: 'admin' })
    expect(await authorizeSession(header, { authSecret: secret, redis: null })).toMatchObject({ ok: false, status: 503 })
    expect(
      await authorizeSession(header, {
        authSecret: secret,
        redis: { async get() { throw new Error('down') } },
      }),
    ).toMatchObject({ ok: false, status: 503 })
  })
})

describe('requireAdmin', () => {
  it('allows bypass and a Redis admin, and rejects a viewer', async () => {
    const bypass = await authorizeSession('', { authSecret: '', redis: null })
    expect(requireAdmin(bypass)).toEqual({ ok: true, userId: null, email: null })

    const admin = requireAdmin({
      ok: true,
      bypass: false,
      userId: 'user-1',
      email: 'admin@example.com',
      role: 'admin',
    })
    expect(admin).toEqual({ ok: true, userId: 'user-1', email: 'admin@example.com' })

    const viewer = requireAdmin({
      ok: true,
      bypass: false,
      userId: 'user-2',
      email: 'viewer@example.com',
      role: 'viewer',
    })
    expect(viewer).toEqual({ ok: false, status: 403, error: 'Admin access required' })
  })
})
