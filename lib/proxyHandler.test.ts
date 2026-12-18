import { afterEach, describe, expect, it, vi } from 'vitest'

function encodeOrigin(origin: string): string {
  return Buffer.from(origin).toString('base64url')
}

function mockRes() {
  const res: {
    statusCode: number
    body: unknown
    status: (code: number) => typeof res
    json: (body: unknown) => typeof res
    send: (body: unknown) => typeof res
    setHeader: () => typeof res
    end: () => typeof res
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
    send(body) {
      this.body = body
      return this
    },
    setHeader() {
      return this
    },
    end() {
      return this
    },
  }
  return res
}

async function callProxy(path: string, method: string) {
  vi.resetModules()
  const handler = (await import('../api/proxy.ts')).default
  const req = {
    method,
    headers: {},
    query: { _path: path },
    body: { commands: [] },
  }
  const res = mockRes()
  await handler(req as never, res as never)
  return res
}

describe('api/proxy write and host guards', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it('rejects a command submission to an allowed host before fetch', async () => {
    vi.stubEnv('AUTH_SECRET', '')
    vi.stubEnv('NEXTAUTH_SECRET', '')
    vi.stubEnv('CANTON_ALLOWED_TARGETS', 'https://inspector-ledger.example')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const origin = encodeOrigin('https://inspector-ledger.example')
    const res = await callProxy(`${origin}/v2/commands/submit-and-wait`, 'POST')

    expect(res.statusCode).toBe(403)
    expect(res.body).toEqual({ error: 'Ledger write is not allowed through the inspector proxy' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects an unknown HTTPS host even when the path is a ledger read', async () => {
    vi.stubEnv('AUTH_SECRET', '')
    vi.stubEnv('NEXTAUTH_SECRET', '')
    vi.stubEnv('CANTON_ALLOWED_TARGETS', 'https://inspector-ledger.example')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const origin = encodeOrigin('https://evil.example')
    const res = await callProxy(`${origin}/v2/version`, 'GET')

    expect(res.statusCode).toBe(403)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('forwards an allowed active-contracts query', async () => {
    vi.stubEnv('AUTH_SECRET', '')
    vi.stubEnv('NEXTAUTH_SECRET', '')
    vi.stubEnv('CANTON_ALLOWED_TARGETS', 'https://inspector-ledger.example')
    const fetchMock = vi.fn(async () => new Response('{"contractEntry":[]}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const origin = encodeOrigin('https://inspector-ledger.example')
    const res = await callProxy(`${origin}/mcph/v2/state/active-contracts`, 'POST')

    expect(res.statusCode).toBe(200)
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      'https://inspector-ledger.example/mcph/v2/state/active-contracts',
    )
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: 'manual' })
  })

  it('rejects a decoded origin whose path hides the write', async () => {
    vi.stubEnv('AUTH_SECRET', '')
    vi.stubEnv('NEXTAUTH_SECRET', '')
    vi.stubEnv('CANTON_ALLOWED_TARGETS', 'https://inspector-ledger.example')

    for (const hidden of [
      'https://inspector-ledger.example/v2/commands/submit-and-wait?',
      'https://inspector-ledger.example/api/validator/v0/register?',
    ]) {
      const fetchMock = vi.fn()
      vi.stubGlobal('fetch', fetchMock)
      const res = await callProxy(`${encodeOrigin(hidden)}/v2/state/active-contracts`, 'POST')
      expect(res.statusCode).toBe(403)
      expect(res.body).toEqual({ error: 'Proxy origin must be scheme, host, and port only' })
      expect(fetchMock).not.toHaveBeenCalled()
    }
  })
})
