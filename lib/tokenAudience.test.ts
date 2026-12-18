import { describe, expect, it } from 'vitest'
import { resolveTokenAudience } from './tokenAudience.js'

const auth = {
  audience: 'https://ledger.example',
  validatorAudience: 'https://validator.example',
}

describe('resolveTokenAudience', () => {
  it('uses the stored ledger audience when target is omitted or ledger', () => {
    expect(resolveTokenAudience(auth, {})).toEqual({ ok: true, audience: 'https://ledger.example' })
    expect(resolveTokenAudience(auth, { target: 'ledger', audience: 'https://evil.example' })).toEqual({
      ok: true,
      audience: 'https://ledger.example',
    })
  })

  it('uses the stored validator audience only when target is validator', () => {
    expect(resolveTokenAudience(auth, { target: 'validator' })).toEqual({
      ok: true,
      audience: 'https://validator.example',
    })
  })

  it('rejects an unknown target and a missing validator audience', () => {
    expect(resolveTokenAudience(auth, { target: 'admin' })).toEqual({
      ok: false,
      status: 400,
      error: 'target must be "ledger" or "validator"',
    })
    expect(resolveTokenAudience({ audience: 'https://ledger.example' }, { target: 'validator' })).toEqual({
      ok: false,
      status: 400,
      error: 'Validator audience is not configured for this node',
    })
  })
})
