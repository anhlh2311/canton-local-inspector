import type { VercelRequest, VercelResponse } from '@vercel/node'
import { ledgerGatewayHeaders } from '../lib/ledgerGateway.js'
import { applyLighthouseAuth } from '../lib/lighthouseAuth.js'
import { allowedProxyHosts, guardProxyRequest, isAllowedProxyHost } from '../lib/proxyPolicy.js'
import { Redis } from '@upstash/redis'
import { authorizeSession } from '../lib/sessionAuth.js'

function sessionDeps() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN
  return {
    authSecret: process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET,
    redis: url && token ? new Redis({ url, token }) : null,
  }
}

/**
 * Canton API proxy serverless function.
 * Vercel rewrite: /api/proxy/{encoded}/{path...} → /api/proxy?_path={encoded}/{path...}
 *
 * Example: /api/proxy/aHR0cDovLzE0Ni41OS4xMTAuMTAwOjc1NzU/api/json-api/v2/version
 * → forwards to http://146.59.110.100:7575/api/json-api/v2/version
 */

// Build allowed targets from env vars
function getAllowedTargets(): string[] {
  const targets: string[] = []

  // Legacy single-node vars
  if (process.env.CANTON_JSON_API_URL) targets.push(process.env.CANTON_JSON_API_URL)
  if (process.env.CANTON_VALIDATOR_API_URL) targets.push(process.env.CANTON_VALIDATOR_API_URL)

  // Multi-node: CANTON_ALLOWED_TARGETS (comma-separated URLs)
  if (process.env.CANTON_ALLOWED_TARGETS) {
    targets.push(...process.env.CANTON_ALLOWED_TARGETS.split(',').map((t) => t.trim()).filter(Boolean))
  }

  return targets
}

async function redisNodeOrigins(): Promise<string[]> {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN
  if (!url || !token) return []
  try {
    const redis = new Redis({ url, token })
    const nodeIds = (await redis.smembers('canton:nodes:list')) as string[]
    if (!nodeIds.length) return []
    const pipeline = redis.pipeline()
    for (const id of nodeIds) pipeline.get(`canton:node:${id}`)
    const results = await pipeline.exec()
    const origins: string[] = []
    for (const node of results) {
      if (!node || typeof node !== 'object') continue
      const record = node as { jsonApiUrl?: string; validatorApiUrl?: string }
      if (record.jsonApiUrl) origins.push(record.jsonApiUrl)
      if (record.validatorApiUrl) origins.push(record.validatorApiUrl)
    }
    return origins
  } catch {
    return []
  }
}

function base64urlDecode(str: string): string {
  return Buffer.from(str.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf-8')
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type')
    return res.status(204).end()
  }

  const session = await authorizeSession(req.headers.cookie || '', sessionDeps())
  if (!session.ok) {
    return res.status(session.status).json({ error: session.error })
  }

  // Path comes from rewrite query param
  const rawPath = (req.query._path as string) || ''
  if (!rawPath) {
    return res.status(400).json({ error: 'Missing _path param. Use /api/proxy/{base64url-origin}/{path}' })
  }

  const segments = rawPath.split('/')
  const encodedOrigin = segments[0]
  const restPath = '/' + segments.slice(1).join('/')

  let targetOrigin: string
  try {
    targetOrigin = base64urlDecode(encodedOrigin)
  } catch {
    return res.status(400).json({ error: 'Invalid base64url-encoded origin' })
  }

  // Forward original query params (except our internal _path param)
  const queryParams = new URLSearchParams()
  for (const [key, value] of Object.entries(req.query)) {
    if (key === '_path') continue
    if (Array.isArray(value)) {
      value.forEach((v) => queryParams.append(key, v))
    } else if (value) {
      queryParams.append(key, value)
    }
  }
  const queryString = queryParams.toString()
  const guarded = guardProxyRequest(req.method, targetOrigin, restPath, queryString, req.body)
  if (!guarded.ok) {
    return res.status(guarded.status).json(guarded.body)
  }
  const fullUrl = guarded.url.href

  // Check if targeting localhost — serverless functions can't reach the user's machine
  const targetHost = guarded.url.hostname
  if (targetHost === 'localhost' || targetHost === '127.0.0.1') {
    return res.status(400).json({
      error: 'Cannot connect to localhost from Vercel',
      details: 'Localhost nodes are not reachable from cloud-hosted deployments. Use "yarn dev" for local development, or expose your Canton node via a tunnel (ngrok, cloudflared) and use the public URL instead.',
    })
  }

  if (guarded.rejection) {
    return res.status(guarded.rejection.status).json(guarded.rejection.body)
  }

  const allowedHosts = allowedProxyHosts(process.env.CANTON_ALLOWED_TARGETS, [
    ...getAllowedTargets(),
    ...(await redisNodeOrigins()),
  ])
  if (!isAllowedProxyHost(targetOrigin, allowedHosts)) {
    return res.status(403).json({ error: `Target URL not allowed: ${targetOrigin}` })
  }

  const headers = applyLighthouseAuth(
    {
      ...ledgerGatewayHeaders(targetOrigin),
      ...(req.headers.authorization ? { Authorization: req.headers.authorization as string } : {}),
      ...(req.headers['content-type'] ? { 'Content-Type': req.headers['content-type'] as string } : {}),
    },
    targetOrigin,
  )

  try {
    const fetchOptions: RequestInit = {
      method: req.method,
      headers,
      redirect: 'manual',
    }

    if (req.method !== 'GET' && req.method !== 'HEAD' && req.body) {
      fetchOptions.body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body)
    }

    const response = await fetch(fullUrl, fetchOptions)

    const contentType = response.headers.get('content-type')
    if (contentType) res.setHeader('Content-Type', contentType)
    res.setHeader('Access-Control-Allow-Origin', '*')

    const data = await response.text()
    return res.status(response.status).send(data)
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    return res.status(502).json({ error: 'Proxy request failed', details: message })
  }
}
