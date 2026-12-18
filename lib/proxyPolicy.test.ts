import { describe, expect, it } from 'vitest'
import {
  LIGHTHOUSE_PROXY_HOSTS,
  allowedProxyHosts,
  guardProxyRequest,
  isAllowedProxyHost,
  proxyRequestDecision,
  proxyWriteRejection,
} from './proxyPolicy.js'

describe('proxyRequestDecision', () => {
  it('allows ledger reads, including the POST queries the inspector uses', () => {
    expect(proxyRequestDecision('GET', '/v2/version').allowed).toBe(true)
    expect(proxyRequestDecision('GET', '/mcph/v2/users').allowed).toBe(true)
    expect(proxyRequestDecision('GET', '/v2/parties/party').allowed).toBe(true)
    expect(proxyRequestDecision('GET', '/v2/parties/participant-id').allowed).toBe(true)
    expect(proxyRequestDecision('GET', '/v2/packages').allowed).toBe(true)
    expect(proxyRequestDecision('POST', '/v2/state/active-contracts').allowed).toBe(true)
    expect(proxyRequestDecision('POST', '/kairo/v2/events/events-by-contract-id').allowed).toBe(true)
    expect(
      proxyRequestDecision('POST', '/mpch/api/json-api/v2/events/events-by-contract-id').allowed,
    ).toBe(true)
  })

  it('rejects ledger writes, including tenant-prefixed paths', () => {
    for (const path of [
      '/v2/commands/submit-and-wait',
      '/mcph/v2/interactive-submission/execute',
      '/v2/parties',
      '/v2/users',
      '/v2/users/alice/rights',
      '/v2/packages',
    ]) {
      expect(proxyRequestDecision('POST', path).allowed).toBe(false)
    }
    expect(proxyRequestDecision('DELETE', '/v2/users/alice').allowed).toBe(false)
  })

  it('allows validator scan-proxy reads and rejects other validator calls', () => {
    expect(proxyRequestDecision('GET', '/api/validator/v0/scan-proxy/dso-party-id').allowed).toBe(true)
    expect(proxyRequestDecision('GET', '/mcph/api/validator/v0/scan-proxy/amulet-rules').allowed).toBe(true)
    expect(proxyRequestDecision('POST', '/api/validator/v0/register').allowed).toBe(false)
    expect(proxyRequestDecision('GET', '/api/validator/v0/admin/users').allowed).toBe(false)
  })

  it('allows Lighthouse transaction reads and OAuth token posts', () => {
    expect(proxyRequestDecision('GET', '/api/transactions/abc').allowed).toBe(true)
    expect(proxyRequestDecision('POST', '/api/transactions/abc').allowed).toBe(false)
    expect(proxyRequestDecision('POST', '/oauth/token').allowed).toBe(true)
    expect(
      proxyRequestDecision('POST', '/kairo/auth/realms/catalyst-canton/protocol/openid-connect/token').allowed,
    ).toBe(true)
  })

  it('denies a missing or blank HTTP method', () => {
    expect(proxyWriteRejection(undefined, '/v2/commands/submit-and-wait')).toEqual({
      status: 403,
      body: { error: 'HTTP method is required' },
    })
    expect(proxyRequestDecision('', '/v2/commands/submit-and-wait')).toEqual({
      allowed: false,
      reason: 'HTTP method is required',
    })
    expect(proxyRequestDecision(null, '/v2/version')).toEqual({
      allowed: false,
      reason: 'HTTP method is required',
    })
    expect(proxyRequestDecision('   ', '/v2/version').allowed).toBe(false)
  })

  it('returns a 403 body only when the decision denies the call', () => {
    expect(proxyWriteRejection('POST', '/v2/state/active-contracts')).toBeNull()
    expect(proxyWriteRejection('POST', '/v2/commands/submit-and-wait')).toEqual({
      status: 403,
      body: { error: 'Ledger write is not allowed through the inspector proxy' },
    })
  })

  it('allows a rights POST that grants only CanReadAsAnyParty', () => {
    const grant = {
      userId: 'bHL8VuqmUgQZFesBYrr3XpIkLGfvvGcb@clients',
      identityProviderId: '',
      rights: [{ kind: { CanReadAsAnyParty: { value: {} } } }],
    }
    const path = '/mpch/api/json-api/v2/users/bHL8VuqmUgQZFesBYrr3XpIkLGfvvGcb@clients/rights'
    expect(proxyRequestDecision('POST', path, grant).allowed).toBe(true)
    expect(proxyWriteRejection('POST', path, JSON.stringify(grant))).toBeNull()
    expect(
      proxyRequestDecision('POST', path, {
        rights: [{ kind: { CanActAs: { value: { party: 'alice' } } } }],
      }).allowed,
    ).toBe(false)
    expect(
      proxyRequestDecision('POST', path, {
        rights: [
          { kind: { CanReadAsAnyParty: { value: {} } } },
          { kind: { CanActAs: { value: { party: 'alice' } } } },
        ],
      }).allowed,
    ).toBe(false)
  })

  it('allows json-api query posts and rejects json-api writes', () => {
    expect(proxyRequestDecision('GET', '/api/json-api/v2/version').allowed).toBe(true)
    expect(proxyRequestDecision('POST', '/api/json-api/v2/state/active-contracts').allowed).toBe(true)
    expect(proxyRequestDecision('POST', '/api/json-api/v2/events/events-by-contract-id').allowed).toBe(true)
    expect(proxyRequestDecision('POST', '/kairo/v2/state/active-contracts').allowed).toBe(true)
    for (const path of [
      '/api/json-api/v2/commands/submit-and-wait',
      '/api/json-api/v2/parties',
      '/api/json-api/v2/users/alice/rights',
      '/api/json-api/v2/packages',
    ]) {
      expect(proxyRequestDecision('POST', path)).toEqual({
        allowed: false,
        reason: 'Ledger write is not allowed through the inspector proxy',
      })
    }
  })
})

describe('guardProxyRequest', () => {
  it('rejects a decoded origin that is not scheme, host, and port', () => {
    for (const origin of [
      'https://inspector-ledger.example/v2/commands/submit-and-wait?',
      'https://inspector-ledger.example/api/validator/v0/register?',
      'https://inspector-ledger.example/v2/parties#',
      'https://user:pass@inspector-ledger.example',
    ]) {
      expect(guardProxyRequest('POST', origin, '/v2/state/active-contracts')).toEqual({
        ok: false,
        status: 403,
        body: { error: 'Proxy origin must be scheme, host, and port only' },
      })
    }
  })

  it('judges the pathname of the URL that will be requested', () => {
    const allowed = guardProxyRequest(
      'POST',
      'https://inspector-ledger.example',
      '/api/json-api/v2/state/active-contracts',
    )
    expect(allowed.ok).toBe(true)
    if (!allowed.ok) return
    expect(allowed.rejection).toBeNull()
    expect(allowed.url.pathname).toBe('/api/json-api/v2/state/active-contracts')
    expect(allowed.url.href).toBe(
      'https://inspector-ledger.example/api/json-api/v2/state/active-contracts',
    )

    const denied = guardProxyRequest('POST', 'https://inspector-ledger.example', '/api/json-api/v2/parties')
    expect(denied.ok).toBe(true)
    if (!denied.ok) return
    expect(denied.url.pathname).toBe('/api/json-api/v2/parties')
    expect(denied.rejection).toEqual({
      status: 403,
      body: { error: 'Ledger write is not allowed through the inspector proxy' },
    })
  })
})

describe('allowedProxyHosts', () => {
  it('always includes Lighthouse and hostnames from the allowlist and extra origins', () => {
    const hosts = allowedProxyHosts(
      'https://inspector-ledger.example, https://inspector-validator.example',
      ['https://node.example/mcph'],
    )
    expect(hosts.has('lighthouse.xyz')).toBe(true)
    expect(hosts.has('lighthouse.devnet.cantonloop.com')).toBe(true)
    expect(hosts.has('inspector-ledger.example')).toBe(true)
    expect(hosts.has('node.example')).toBe(true)
    expect(LIGHTHOUSE_PROXY_HOSTS).toContain('lighthouse.xyz')
  })

  it('matches allowed hosts and rejects localhost and unknown hosts', () => {
    const hosts = allowedProxyHosts('https://inspector-ledger.example')
    expect(isAllowedProxyHost('https://inspector-ledger.example', hosts)).toBe(true)
    expect(isAllowedProxyHost('https://evil.example', hosts)).toBe(false)
    expect(isAllowedProxyHost('http://localhost:7575', hosts)).toBe(false)
    expect(isAllowedProxyHost('not a url', hosts)).toBe(false)
  })
})
