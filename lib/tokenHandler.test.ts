import { afterEach, describe, expect, it, vi } from 'vitest'

const stored = {
  tokenUrl: 'https://auth.example/oauth/token',
  clientId: 'client',
  clientSecret: 'secret',
  audience: 'https://ledger.example',
  validatorAudience: 'https://validator.example',
}

function mockRes() {
  const res: {
    statusCode: number
    body: unknown
    status: (code: number) => typeof res
    json: (body: unknown) => typeof res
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
  }
  return res
}

describe('token routes ignore a client-supplied audience', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it('posts the stored ledger audience from the Vercel handler', async () => {
    vi.stubEnv('AUTH_SECRET', '')
    vi.stubEnv('NEXTAUTH_SECRET', '')
    vi.stubEnv('CANTON_NODES_AUTH', JSON.stringify({ devnet: stored }))
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ access_token: 'jwt', expires_in: 3600, token_type: 'Bearer' }), { status: 200 }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const handler = (await import('../api/auth/token.ts')).default
    const res = mockRes()
    await handler({ method: 'POST', headers: {}, body: { nodeId: 'devnet', audience: 'https://evil.example' } } as never, res as never)
    expect(res.statusCode).toBe(200)
    expect(String(fetchMock.mock.calls[0][1]?.body)).toContain('audience=https%3A%2F%2Fledger.example')
    expect(String(fetchMock.mock.calls[0][1]?.body)).not.toContain('evil.example')
  })

  it('posts the stored validator audience when target is validator', async () => {
    vi.stubEnv('AUTH_SECRET', '')
    vi.stubEnv('NEXTAUTH_SECRET', '')
    vi.stubEnv('CANTON_NODES_AUTH', JSON.stringify({ devnet: stored }))
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ access_token: 'jwt', expires_in: 3600, token_type: 'Bearer' }), { status: 200 }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const handler = (await import('../api/auth/token.ts')).default
    const res = mockRes()
    await handler({ method: 'POST', headers: {}, body: { nodeId: 'devnet', target: 'validator', audience: 'https://evil.example' } } as never, res as never)
    expect(res.statusCode).toBe(200)
    expect(String(fetchMock.mock.calls[0][1]?.body)).toContain('audience=https%3A%2F%2Fvalidator.example')
  })

  it('returns 400 for an unknown target and does not call the provider', async () => {
    vi.stubEnv('AUTH_SECRET', '')
    vi.stubEnv('NEXTAUTH_SECRET', '')
    vi.stubEnv('CANTON_NODES_AUTH', JSON.stringify({ devnet: stored }))
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const handler = (await import('../api/auth/token.ts')).default
    const res = mockRes()
    await handler({ method: 'POST', headers: {}, body: { nodeId: 'devnet', target: 'admin' } } as never, res as never)
    expect(res.statusCode).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
