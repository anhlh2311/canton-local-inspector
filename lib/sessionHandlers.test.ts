import { afterEach, describe, expect, it, vi } from 'vitest'
import { SignJWT } from 'jose'

const secret = 'handler-secret'
const users = new Map<string, { role: string; email: string }>()

vi.mock('@upstash/redis', () => {
  return {
    Redis: class {
      async get(key: string) {
        return users.get(key) ?? null
      }
      async smembers() {
        return []
      }
      async set() {}
      async sadd() {}
      async del() {}
      async srem() {}
    },
  }
})

async function sessionCookie(claims: Record<string, unknown>): Promise<string> {
  const jwt = await new SignJWT(claims)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(secret))
  return `canton-session=${jwt}`
}

function mockRes() {
  const res: {
    statusCode: number
    body: unknown
    status: (code: number) => typeof res
    json: (body: unknown) => typeof res
    setHeader: () => void
    end: () => void
  } = {
    statusCode: 200,
    body: undefined,
    status(code) {
      this.statusCode = code
      return this
    },
    json(body) {
      this.body = body
      return this
    },
    setHeader() {},
    end() {},
  }
  return res
}

describe('Redis-backed handler sessions', () => {
  afterEach(() => {
    users.clear()
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it('rejects a deleted viewer on the token route', async () => {
    vi.stubEnv('AUTH_SECRET', secret)
    vi.stubEnv('KV_REST_API_URL', 'https://redis.example')
    vi.stubEnv('KV_REST_API_TOKEN', 'token')
    const handler = (await import('../api/auth/token.ts')).default
    const res = mockRes()
    await handler(
      {
        method: 'POST',
        headers: { cookie: await sessionCookie({ sub: 'gone', role: 'viewer', email: 'gone@example.com' }) },
        body: { nodeId: 'devnet', target: 'ledger' },
      } as never,
      res as never,
    )
    expect(res.statusCode).toBe(401)
  })

  it('rejects a JWT admin whose Redis role is viewer on user admin', async () => {
    vi.stubEnv('AUTH_SECRET', secret)
    vi.stubEnv('KV_REST_API_URL', 'https://redis.example')
    vi.stubEnv('KV_REST_API_TOKEN', 'token')
    users.set('canton:users:user-1', { role: 'viewer', email: 'viewer@example.com' })
    const handler = (await import('../api/admin/users.ts')).default
    const res = mockRes()
    await handler(
      {
        method: 'GET',
        headers: { cookie: await sessionCookie({ sub: 'user-1', role: 'admin', email: 'viewer@example.com' }) },
        query: {},
        body: {},
      } as never,
      res as never,
    )
    expect(res.statusCode).toBe(403)
    expect(res.body).toEqual({ error: 'Admin access required' })
  })

  it('requires a live session for the template index', async () => {
    vi.stubEnv('AUTH_SECRET', secret)
    vi.stubEnv('KV_REST_API_URL', 'https://redis.example')
    vi.stubEnv('KV_REST_API_TOKEN', 'token')
    const handler = (await import('../api/templates.ts')).default
    const res = mockRes()
    await handler({ method: 'GET', headers: {}, query: { network: 'devnet' } } as never, res as never)
    expect(res.statusCode).toBe(401)
  })
})
