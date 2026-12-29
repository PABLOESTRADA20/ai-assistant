/**
 * Ejecuta Vitest sobre un archivo de un worktree histórico.
 *
 * Usa el binario del proyecto actual (no instala dependencias en el worktree) y
 * el `cwd` del proyecto del commit. El worktree está dentro de `.tmp/`, debajo
 * del proyecto, para que la resolución de módulos encuentre `node_modules`.
 */

import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

import type { VitestResult } from '../../../app/lib/pilot-eval'

export function runVitest(file: string, cwd: string, timeoutMs = 120_000): VitestResult {
  const cli = resolve('node_modules/vitest/vitest.mjs')
  if (!existsSync(cli)) throw new Error(`No se encontró vitest en ${cli}.`)

  const result = spawnSync(process.execPath, [cli, 'run', file], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    timeout: timeoutMs,
    env: {
      ...process.env,
      CI: '1',
      NO_COLOR: '1',
      VITE_CONFIG_NATIVE_IGNORE_WARNING: 'true',
    },
  })

  const timedOut =
    Boolean(result.error) && (result.error as NodeJS.ErrnoException).code === 'ETIMEDOUT'
  const fallbackError = timedOut
    ? `Timeout de Vitest tras ${timeoutMs} ms`
    : result.error
      ? String(result.error)
      : ''

  return {
    exitCode: result.status ?? 1,
    stdout: result.stdout ?? '',
    stderr: result.stderr || fallbackError,
  }
}
