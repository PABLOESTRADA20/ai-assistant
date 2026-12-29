/**
 * Primitivas puras para leer el historial de git (FASE 1 del plan de IA propia).
 *
 * El script de git ejecuta los comandos; este módulo solo interpreta su salida.
 * Así los filtros de "test agregado", "cambio de producción" y "commit ya
 * procesado" se pueden probar sin crear worktrees ni tocar la red.
 *
 * Los paths que reciben estas funciones ya vienen relativos al proyecto (la
 * raíz del repo tras aplanarlo), no al repositorio completo.
 */

export interface NameStatusEntry {
  /** Letra de estado de git: A, M, D, R, C, etc. */
  status: string
  /** Path nuevo (o único). */
  path: string
  /** Path anterior en renombres/copias. */
  oldPath?: string
  /** Porcentaje de similitud en renombres/copias. */
  score?: number
}

export interface GitCommitInfo {
  commit: string
  short: string
  parents: string[]
  subject: string
  date: string
}

export interface GitCommitFiles extends GitCommitInfo {
  entries: NameStatusEntry[]
}

export interface ProductionCommit extends GitCommitInfo {
  parent: string
  productionFiles: string[]
}

/** Formato de `git log` que entiende `parseGitLog` (campos NUL, commits RS). */
export const GIT_LOG_FORMAT = '%H%x00%h%x00%P%x00%cI%x00%s%x1e'

/** Normaliza separadores para comparar paths entre Windows y git. */
export function normalizePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '')
}

/** Quita el prefijo del proyecto (si lo hay) de un path del repo. */
export function stripPrefix(path: string, prefix: string): string {
  const normalized = normalizePath(path)
  const cleanPrefix = normalizePath(prefix).replace(/\/+$/, '')
  if (!cleanPrefix) return normalized
  return normalized.startsWith(`${cleanPrefix}/`)
    ? normalized.slice(cleanPrefix.length + 1)
    : normalized
}

/** Interpreta `git diff --name-status`, incluidos renombres y copias. */
export function parseNameStatus(output: string): NameStatusEntry[] {
  return output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .flatMap((line) => {
      const parts = line.split('\t')
      if (parts.length < 2) return []
      const status = parts[0].trim()
      if (!status) return []

      if (status.startsWith('R') || status.startsWith('C')) {
        if (parts.length < 3) return []
        const score = Number(status.slice(1))
        return [
          {
            status: status[0],
            path: normalizePath(parts[2]),
            oldPath: normalizePath(parts[1]),
            ...(Number.isFinite(score) ? { score } : {}),
          },
        ]
      }

      return [{ status: status[0], path: normalizePath(parts[1]) }]
    })
}

/** Cualquier path de test, no solo los unitarios: nunca entra al diff de producción. */
export function isTestPath(path: string): boolean {
  const normalized = normalizePath(path)
  return (
    /(^|\/)(?:__tests__|tests?)\//.test(normalized) ||
    /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(normalized)
  )
}

/** Archivo nuevo de tests unitarios, el único que sirve como oro. */
export function isUnitTestFile(path: string): boolean {
  const normalized = normalizePath(path)
  return /^tests\/unit\/.+\.test\.ts$/.test(normalized)
}

const PRODUCTION_PREFIXES = ['app/', 'scripts/', 'functions/', 'local-agent/', 'prisma/']
const PRODUCTION_EXTENSIONS = /\.(?:ts|tsx|mjs|js|prisma)$/

/**
 * Código de producción: las carpetas que el generador de tests puede probar.
 * Docs, dependencias, configuración y tests quedan fuera a propósito.
 */
export function isProductionFile(path: string): boolean {
  const normalized = normalizePath(path)
  if (isTestPath(normalized)) return false
  if (!PRODUCTION_PREFIXES.some((prefix) => normalized.startsWith(prefix))) return false
  return PRODUCTION_EXTENSIONS.test(normalized)
}

/** Archivos de producción tocados por un commit (sin tests ni docs). */
export function productionFilesOf(entries: NameStatusEntry[]): string[] {
  const files = entries
    .filter((entry) => /^[AMRC]/.test(entry.status) && isProductionFile(entry.path))
    .map((entry) => normalizePath(entry.path))
  return [...new Set(files)]
}

/** Tests unitarios que el commit agregó (status A). */
export function addedUnitTestFilesOf(entries: NameStatusEntry[]): string[] {
  const files = entries
    .filter((entry) => entry.status.startsWith('A') && isUnitTestFile(entry.path))
    .map((entry) => normalizePath(entry.path))
  return [...new Set(files)]
}

/**
 * Commits con cambios de producción y un único padre.
 * Los merges y los commits raíz se descartan para no duplicar diffs.
 */
export function selectProductionCommits(commits: GitCommitFiles[]): ProductionCommit[] {
  const seen = new Set<string>()
  const selected: ProductionCommit[] = []

  for (const commit of commits) {
    if (commit.parents.length !== 1) continue
    if (!/^[0-9a-f]{7,40}$/i.test(commit.commit)) continue
    const key = commit.commit.toLowerCase()
    if (seen.has(key)) continue

    const productionFiles = productionFilesOf(commit.entries)
    if (!productionFiles.length) continue

    seen.add(key)
    selected.push({
      commit: commit.commit,
      short: commit.short,
      parents: commit.parents,
      parent: commit.parents[0],
      subject: commit.subject,
      date: commit.date,
      productionFiles,
    })
  }

  return selected
}

/** Interpreta el formato `GIT_LOG_FORMAT` sin depender de separadores de línea. */
export function parseGitLog(output: string): GitCommitInfo[] {
  return output
    .split('\x1e')
    .map((record) => record.replace(/^\r?\n/, ''))
    .filter((record) => record.trim())
    .flatMap((record) => {
      const fields = record.split('\x00')
      if (fields.length < 5) return []
      const [commit, short, parents, date, subject] = fields
      return [
        {
          commit: commit.trim(),
          short: short.trim(),
          parents: parents.trim() ? parents.trim().split(/\s+/) : [],
          date: date.trim(),
          subject: subject.trim(),
        },
      ]
    })
}
