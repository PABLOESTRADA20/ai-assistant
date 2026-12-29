export const REQUIRED_ENV_VARS: readonly string[]
export const ENV_COPIES: ReadonlyArray<{ from: string; to: string }>

export function parseEnvContent(content: string): Record<string, string>
export function copyEnvExamples(options?: { cwd?: string }): {
  copied: Array<{ from: string; to: string }>
  existing: string[]
  missingExamples: string[]
}
export function validateEnv(env: Record<string, string | undefined>): {
  ok: boolean
  missing: string[]
  errors: string[]
  warnings: string[]
}
export function runSetup(options?: {
  cwd?: string
  env?: Record<string, string | undefined>
  log?: (message: string) => void
  error?: (message: string) => void
}): {
  ok: boolean
  missing: string[]
  errors: string[]
  warnings: string[]
}
