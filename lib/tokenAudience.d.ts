export interface TokenAudienceAuth {
  audience?: string
  validatorAudience?: string
}

export interface TokenAudienceRequest {
  target?: unknown
  audience?: unknown
}

export type TokenAudienceResult =
  | { ok: true; audience: string }
  | { ok: false; status: 400; error: string }

export declare function resolveTokenAudience(
  auth: TokenAudienceAuth | null | undefined,
  body: TokenAudienceRequest | null | undefined,
): TokenAudienceResult
