export declare const LIGHTHOUSE_PROXY_HOSTS: readonly ['lighthouse.xyz', 'lighthouse.devnet.cantonloop.com']

export interface ProxyAllow {
  allowed: true
}

export interface ProxyDeny {
  allowed: false
  reason: string
}

export interface ProxyWriteRejection {
  status: 403
  body: { error: string }
}

export declare function canonicalProxyPath(pathname: string): string

export declare function proxyRequestDecision(
  method: string | null | undefined,
  pathname: string,
  body?: unknown,
): ProxyAllow | ProxyDeny

export declare function proxyWriteRejection(
  method: string | null | undefined,
  pathname: string,
  body?: unknown,
): ProxyWriteRejection | null

export interface GuardedProxySuccess {
  ok: true
  url: URL
  rejection: ProxyWriteRejection | null
}

export interface GuardedProxyFailure {
  ok: false
  status: number
  body: { error: string }
}

export declare function guardProxyRequest(
  method: string | null | undefined,
  targetOrigin: string,
  restPath: string,
  extraQuery?: string,
  body?: unknown,
): GuardedProxySuccess | GuardedProxyFailure

export declare function hostnameOf(originOrUrl: string): string

export declare function allowedProxyHosts(
  allowedTargetCsv: string | undefined,
  extraOrigins?: string[],
): Set<string>

export declare function isAllowedProxyHost(targetOrigin: string, allowedHosts: Set<string>): boolean
