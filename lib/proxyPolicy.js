export const LIGHTHOUSE_PROXY_HOSTS = ['lighthouse.xyz', 'lighthouse.devnet.cantonloop.com']

const LEDGER_QUERY_POSTS = new Set([
  '/v2/state/active-contracts',
  '/v2/events/events-by-contract-id',
])

const TOKEN_PATH = /^\/(?:auth\/realms\/[^/]+\/protocol\/openid-connect\/token|oauth\/token)$/
const TOKEN_SUFFIX = /(?:^|\/)(auth\/realms\/[^/]+\/protocol\/openid-connect\/token|oauth\/token)$/
const USER_RIGHTS_PATH = /^\/v2\/users\/[^/]+\/rights$/
const CLASSIFY_MARKERS = ['/v2/', '/api/validator/', '/api/transactions/']
const ORIGIN_ERROR = 'Proxy origin must be scheme, host, and port only'

export function canonicalProxyPath(pathname) {
  const path = String(pathname || '/').split('?')[0].split('#')[0]
  const parts = path.split('/').filter(Boolean)
  const clean = `/${parts.join('/')}`

  let start = -1
  for (const marker of CLASSIFY_MARKERS) {
    const at = clean.indexOf(marker)
    if (at !== -1 && (start === -1 || at < start)) start = at
  }

  const token = clean.match(TOKEN_SUFFIX)
  if (token) {
    const at = clean.length - token[1].length - 1
    if (at >= 0 && (start === -1 || at < start)) start = at
  }

  if (start > 0) return clean.slice(start)
  return clean || '/'
}

function asJsonObject(body) {
  if (typeof body === 'string' || Buffer.isBuffer(body)) {
    try {
      return JSON.parse(body.toString())
    } catch {
      return null
    }
  }
  return body
}

function isReadAsAnyPartyGrant(body) {
  const parsed = asJsonObject(body)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false
  if (!Array.isArray(parsed.rights) || parsed.rights.length === 0) return false
  return parsed.rights.every((right) => {
    const kind = right && typeof right === 'object' ? right.kind : null
    if (!kind || typeof kind !== 'object' || Array.isArray(kind)) return false
    const keys = Object.keys(kind)
    return keys.length === 1 && keys[0] === 'CanReadAsAnyParty'
  })
}

export function proxyRequestDecision(method, pathname, body) {
  if (method == null || String(method).trim() === '') {
    return { allowed: false, reason: 'HTTP method is required' }
  }
  const verb = String(method).trim().toUpperCase()
  if (verb === 'OPTIONS') return { allowed: true }

  const path = canonicalProxyPath(pathname)
  if (verb === 'POST' && TOKEN_PATH.test(path)) return { allowed: true }

  if (path.startsWith('/v2/')) {
    if (verb === 'GET' || verb === 'HEAD') return { allowed: true }
    if (verb === 'POST' && LEDGER_QUERY_POSTS.has(path)) return { allowed: true }
    if (verb === 'POST' && USER_RIGHTS_PATH.test(path) && isReadAsAnyPartyGrant(body)) return { allowed: true }
    return { allowed: false, reason: 'Ledger write is not allowed through the inspector proxy' }
  }

  if (path.startsWith('/api/validator/')) {
    const scanProxy = path === '/api/validator/v0/scan-proxy' || path.startsWith('/api/validator/v0/scan-proxy/')
    if ((verb === 'GET' || verb === 'HEAD') && scanProxy) return { allowed: true }
    return { allowed: false, reason: 'Validator request is not allowed through the inspector proxy' }
  }

  if (path.startsWith('/api/transactions/')) {
    if (verb === 'GET' || verb === 'HEAD') return { allowed: true }
    return { allowed: false, reason: 'Lighthouse write is not allowed through the inspector proxy' }
  }

  if (verb === 'GET' || verb === 'HEAD') return { allowed: true }
  return { allowed: false, reason: 'Method not allowed for this path' }
}

export function proxyWriteRejection(method, pathname, body) {
  const decision = proxyRequestDecision(method, pathname, body)
  if (decision.allowed) return null
  return { status: 403, body: { error: decision.reason } }
}

function rejectProxyOrigin(targetOrigin) {
  const raw = String(targetOrigin ?? '').trim()
  let url
  try {
    url = new URL(raw)
  } catch {
    return { status: 403, body: { error: ORIGIN_ERROR } }
  }
  const path = url.pathname
  const hasSearchOrHash = Boolean(url.search || url.hash || raw.includes('?') || raw.includes('#'))
  if ((path !== '/' && path !== '') || url.username || url.password || hasSearchOrHash) {
    return { status: 403, body: { error: ORIGIN_ERROR } }
  }
  return null
}

function outboundProxyHref(targetOrigin, restPath, extraQuery) {
  const origin = String(targetOrigin).trim()
  const path = String(restPath || '')
  const extra = String(extraQuery || '').replace(/^\?/, '')
  if (!extra || path.includes('?') || path.includes('#')) return origin + path
  return `${origin}${path}?${extra}`
}

export function guardProxyRequest(method, targetOrigin, restPath, extraQuery = '', body) {
  const originRejection = rejectProxyOrigin(targetOrigin)
  if (originRejection) return { ok: false, status: originRejection.status, body: originRejection.body }

  const href = outboundProxyHref(targetOrigin, restPath, extraQuery)
  let url
  try {
    url = new URL(href)
  } catch {
    return { ok: false, status: 400, body: { error: `Invalid target URL: ${href}` } }
  }

  return { ok: true, url, rejection: proxyWriteRejection(method, url.pathname, body) }
}

export function hostnameOf(originOrUrl) {
  try {
    const raw = String(originOrUrl).trim()
    const withScheme = raw.includes('://') ? raw : `https://${raw}`
    return new URL(withScheme).hostname.toLowerCase()
  } catch {
    return ''
  }
}

export function allowedProxyHosts(allowedTargetCsv, extraOrigins = []) {
  const hosts = new Set(LIGHTHOUSE_PROXY_HOSTS)
  const raw = [...String(allowedTargetCsv || '').split(','), ...extraOrigins]
  for (const item of raw) {
    const host = hostnameOf(item)
    if (host) hosts.add(host)
  }
  return hosts
}

export function isAllowedProxyHost(targetOrigin, allowedHosts) {
  const host = hostnameOf(targetOrigin)
  if (!host || host === 'localhost' || host === '127.0.0.1') return false
  return allowedHosts.has(host)
}
