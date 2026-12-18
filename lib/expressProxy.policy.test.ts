import { afterEach, describe, expect, it } from 'vitest'
import express from 'express'
import type { Server } from 'node:http'
import apiProxy from '../server/routes/proxy.ts'
import localProxy from '../server/routes/local-proxy.ts'

function listen(app: express.Express): Promise<{ server: Server; port: number }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('no port')
      resolve({ server, port: address.port })
    })
  })
}

describe('express remote proxies', () => {
  const servers: Server[] = []
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))))
  })

  it('rejects command submission on /api/proxy', async () => {
    const app = express()
    app.use(express.json())
    app.use('/api/proxy', apiProxy)
    const { server, port } = await listen(app)
    servers.push(server)
    const origin = Buffer.from('https://inspector-ledger.example').toString('base64url')
    const res = await fetch(`http://127.0.0.1:${port}/api/proxy/${origin}/v2/commands/submit-and-wait`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'Ledger write is not allowed through the inspector proxy' })
  })

  it('rejects command submission on /proxy/remote and still allows the route to exist', async () => {
    const app = express()
    app.use(express.json())
    app.use(localProxy)
    const { server, port } = await listen(app)
    servers.push(server)
    const origin = Buffer.from('https://inspector-ledger.example').toString('base64url')
    const res = await fetch(`http://127.0.0.1:${port}/proxy/remote/${origin}/mcph/v2/parties`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'Ledger write is not allowed through the inspector proxy' })
  })

  it('rejects an encoded origin that hides a write path', async () => {
    const hidden = Buffer.from('https://inspector-ledger.example/v2/commands/submit-and-wait?').toString('base64url')
    const api = express()
    api.use(express.json())
    api.use('/api/proxy', apiProxy)
    const apiListener = await listen(api)
    servers.push(apiListener.server)
    const apiRes = await fetch(
      `http://127.0.0.1:${apiListener.port}/api/proxy/${hidden}/v2/state/active-contracts`,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' },
    )
    expect(apiRes.status).toBe(403)
    expect(await apiRes.json()).toEqual({ error: 'Proxy origin must be scheme, host, and port only' })

    const remote = express()
    remote.use(express.json())
    remote.use(localProxy)
    const remoteListener = await listen(remote)
    servers.push(remoteListener.server)
    const remoteRes = await fetch(
      `http://127.0.0.1:${remoteListener.port}/proxy/remote/${hidden}/v2/state/active-contracts`,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' },
    )
    expect(remoteRes.status).toBe(403)
    expect(await remoteRes.json()).toEqual({ error: 'Proxy origin must be scheme, host, and port only' })
  })
})
