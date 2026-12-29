/**
 * Validación de rutas de notas del vault, sin APIs de Node.
 *
 * Vive aparte de `tools.ts` para poder testearse en unitarios y para no
 * arrastrar `fs`/`path` al bundle del Worker: la resolución final al disco
 * (`path.resolve` + `realpathSync`) se hace en `tools.ts`, que ya importa esos
 * módulos dinámicamente.
 */

export type VaultPathResult =
  | { ok: true; relativePath: string }
  | { ok: false; error: string }

const OUTSIDE_ERROR = 'Acceso denegado: fuera del vault'
const INVALID_ERROR = 'Acceso denegado: ruta inválida'

/** Nombres de dispositivo reservados en Windows (CON, NUL, COM1, LPT1...). */
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i

/**
 * Normaliza una ruta relativa de nota y garantiza que no salga del vault.
 *
 * - Rechaza rutas absolutas (POSIX, Windows, UNC y `C:relativa`).
 * - Rechaza bytes nulos y caracteres de control.
 * - Resuelve `.` y `..` internos; cualquier `..` que suba por encima de la
 *   raíz se rechaza.
 * - Rechaza `:` (unidades/ADS de Windows), segmentos terminados en punto o
 *   espacio y nombres reservados de Windows, que el SO podría interpretar
 *   distinto a lo que se ve.
 */
export function normalizeVaultRelativePath(notePath: unknown): VaultPathResult {
  if (typeof notePath !== 'string' || notePath.trim() === '') {
    return { ok: false, error: 'Ruta de nota vacía' }
  }
  if (/[\u0000-\u001f]/.test(notePath)) {
    return { ok: false, error: INVALID_ERROR }
  }
  const raw = notePath.replace(/\\/g, '/')
  if (raw.startsWith('/') || /^[a-zA-Z]:/.test(raw)) {
    return { ok: false, error: OUTSIDE_ERROR }
  }

  const segments: string[] = []
  for (const segment of raw.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      if (segments.length === 0) return { ok: false, error: OUTSIDE_ERROR }
      segments.pop()
      continue
    }
    if (segment.includes(':') || /[. ]$/.test(segment) || WINDOWS_RESERVED.test(segment)) {
      return { ok: false, error: INVALID_ERROR }
    }
    segments.push(segment)
  }
  if (segments.length === 0) return { ok: false, error: INVALID_ERROR }
  return { ok: true, relativePath: segments.join('/') }
}

/** true si la ruta normalizada es una nota Markdown (extensión `.md`, sin mayúsculas). */
export function isMarkdownNotePath(relativePath: string): boolean {
  const base = relativePath.split('/').pop() ?? ''
  return base.length > 3 && base.toLowerCase().endsWith('.md')
}

/**
 * true si `candidate` es un descendiente estricto de `root`. Compara con el
 * separador final para que `/vault-evil/x` no pase como si estuviera dentro de
 * `/vault` (bypass clásico de `startsWith(root)`).
 */
export function isPathInside(root: string, candidate: string, sep = '/'): boolean {
  if (!root || !candidate) return false
  const base = root.length > 1 ? root.replace(/[\\/]+$/, '') : root
  const prefix = base.endsWith(sep) ? base : base + sep
  return candidate.length > prefix.length && candidate.startsWith(prefix)
}
