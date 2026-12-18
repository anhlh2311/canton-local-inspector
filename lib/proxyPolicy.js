export const LIGHTHOUSE_PROXY_HOSTS = ['lighthouse.xyz', 'lighthouse.devnet.cantonloop.com']

const LEDGER_QUERY_POSTS = new Set([
  '/v2/state/active-contracts',
  '/v2/events/events-by-contract-id',
])

const TOKEN_PATH = /^\/(?:auth\/realms\/[^/]+\/protocol\/openid-connect\/token|oauth\/token)$/

export function canonicalProxyPath(pathname) {
  const path = String(pathname || '/').split('?')[0]
  const parts = path.split('/').filter(Boolean)
  if (
    parts.length >= 2 &&
    parts[0] !== 'v2' &&
    parts[0] !== 'api' &&
    parts[0] !== 'auth' &&
    parts[0] !== 'oauth' &&
    (parts[1] === 'v2' || parts[1] === 'api' || parts[1] === 'auth' || parts[1] === 'oauth')
  ) {
    return `/${parts.slice(1).join('/')}`
  }
  return `/${parts.join('/')}`
}

export function proxyRequestDecision(method, pathname) {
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

export function proxyWriteRejection(method, pathname) {
  const decision = proxyRequestDecision(method, pathname)
  if (decision.allowed) return null
  return { status: 403, body: { error: decision.reason } }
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
