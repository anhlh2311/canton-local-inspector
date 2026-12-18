export function resolveTokenAudience(auth, body) {
  const target = body?.target
  if (target === 'validator') {
    if (!auth?.validatorAudience) {
      return { ok: false, status: 400, error: 'Validator audience is not configured for this node' }
    }
    return { ok: true, audience: auth.validatorAudience }
  }
  if (target === undefined || target === null || target === '' || target === 'ledger') {
    return { ok: true, audience: auth?.audience || '' }
  }
  return { ok: false, status: 400, error: 'target must be "ledger" or "validator"' }
}
