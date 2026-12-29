export interface ContentSecurityPolicyOptions {
  dev?: boolean
  extraScriptSources?: string[]
  extraConnectSources?: string[]
}

export const BASE_SECURITY_HEADERS: Readonly<Record<string, string>>
export const LOCAL_AGENT_CONNECT_SOURCES: readonly string[]
export function buildContentSecurityPolicy(options?: ContentSecurityPolicyOptions): string
export function buildSecurityHeaders(
  options?: ContentSecurityPolicyOptions,
): Array<{ key: string; value: string }>
