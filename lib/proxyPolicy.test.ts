import { describe, expect, it } from 'vitest'
import {
  LIGHTHOUSE_PROXY_HOSTS,
  allowedProxyHosts,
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
