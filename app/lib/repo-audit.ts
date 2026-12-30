/**
 * Evidencia compartida para la auditoría de repositorios ("ideas de mejora").
 *
 * `github_repo_audit` (y su equivalente en GitLab) devuelve en UNA llamada un
 * paquete compacto para que el modelo pueda proponer mejoras basadas en hechos
 * y no en suposiciones. Este módulo no habla con ninguna API: solo limpia el
 * árbol de archivos, detecta señales (tests, CI, Docker, linter, licencia) y
 * resume los manifiestos. Así GitHub y GitLab aplican exactamente las mismas
 * reglas y se puede testear sin red.
 */

export const AUDIT_FOCUSES = [
  'general',
  'rendimiento',
  'seguridad',
  'tests',
  'ux',
  'deuda',
  'arquitectura',
] as const

export type AuditFocus = (typeof AUDIT_FOCUSES)[number]

/**
 * Topes de la evidencia de auditoría. Se aplican en el ORIGEN (antes de meter
 * nada en el contexto del modelo): una auditoría completa pero acotada es la
 * mejor defensa contra respuestas vacías por agotamiento del TPM de Groq.
 */
export const AUDIT_LIMITS = {
  maxFiles: 120,
  maxManifests: 3,
  maxManifestChars: 1200,
  /** Páginas de 100 entradas en el árbol recursivo de GitLab. */
  gitlabMaxPages: 10,
} as const

const FOCUS_RULES: Array<[Exclude<AuditFocus, 'general'>, RegExp]> = [
  ['rendimiento', /\b(rendimiento|performance|optimiz\w*|velocidad|lento|latencia|cach[eé])\b/i],
  ['seguridad', /\b(seguridad|security|vulnerab\w*|owasp|autenticaci[oó]n|autorizaci[oó]n|secretos?|permisos?)\b/i],
  ['tests', /\b(tests?|pruebas?|testing|cobertura|coverage|qa)\b/i],
  ['ux', /\b(ux|usabilidad|accesibilidad|a11y|interfaz|experiencia de usuario)\b/i],
  ['deuda', /\b(deuda|debt|mantenimiento|limpieza|refactor\w*|legibilidad)\b/i],
  ['arquitectura', /\b(arquitectura|architecture|estructura|escalabilidad|escalab\w*|dise[nñ]o de sistema|m[oó]dulos?)\b/i],
]

/**
 * Normaliza el foco pedido por el usuario o el modelo.
 * Acepta los valores canónicos y sinónimos en español/inglés; si no reconoce
 * nada devuelve `null` (los llamadores usan `general`).
 */
export function normalizeAuditFocus(value: unknown): AuditFocus | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!text) return null
  const lower = text.toLowerCase() as AuditFocus
  if ((AUDIT_FOCUSES as readonly string[]).includes(lower)) return lower
  for (const [focus, rule] of FOCUS_RULES) {
    if (rule.test(text)) return focus
  }
  return null
}

/* ----------------------------- árbol de archivos -------------------------- */

/** Directorios generados o de terceros que no aportan a una auditoría. */
const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  '.output',
  '.svelte-kit',
  '.turbo',
  '.cache',
  '.parcel-cache',
  '.dart_tool',
  'coverage',
  'vendor',
  '.venv',
  'venv',
  '__pycache__',
  'target',
  '.gradle',
  'Pods',
  '.idea',
  '.vscode',
  'tmp',
  'temp',
])

/** Extensiones binarias que no se pueden leer como texto. */
const IGNORED_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'ico',
  'bmp',
  'woff',
  'woff2',
  'ttf',
  'otf',
  'eot',
  'mp3',
  'wav',
  'ogg',
  'mp4',
  'webm',
  'mov',
  'avi',
  'zip',
  'tar',
  'gz',
  'rar',
  '7z',
  'pdf',
  'jar',
  'class',
  'dll',
  'exe',
  'so',
  'dylib',
  'wasm',
  'snap',
])

/** Lockfiles y mapas minificados: ruido para una auditoría. */
const IGNORED_FILES = new Set([
  'package-lock.json',
  'npm-shrinkwrap.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'cargo.lock',
  'poetry.lock',
  'pipfile.lock',
  'composer.lock',
  'gemfile.lock',
  'go.sum',
  'pubspec.lock',
  'mix.lock',
])

function basename(path: string): string {
  const idx = path.lastIndexOf('/')
  return idx >= 0 ? path.slice(idx + 1) : path
}

function extensionOf(name: string): string {
  const idx = name.lastIndexOf('.')
  return idx > 0 ? name.slice(idx + 1).toLowerCase() : ''
}

function isAuditRelevantFile(path: string): boolean {
  const parts = path.split('/').filter(Boolean)
  if (parts.length === 0) return false
  // Cualquier directorio intermedio ignorado descarta el archivo.
  for (let i = 0; i < parts.length - 1; i++) {
    if (IGNORED_DIRS.has(parts[i])) return false
  }
  const name = parts[parts.length - 1]
  const lower = name.toLowerCase()
  if (IGNORED_FILES.has(lower)) return false
  if (lower.endsWith('.min.js') || lower.endsWith('.min.css') || lower.endsWith('.map')) return false
  if (IGNORED_EXTENSIONS.has(extensionOf(name))) return false
  return true
}

export interface AuditTree {
  /** Archivos (blobs) que trajo el árbol del repositorio. */
  total: number
  /** Archivos filtrados que se muestran finalmente. */
  shown: number
  truncated: boolean
  files: string[]
}

/**
 * Filtra el árbol completo (fuera dependencias, binarios y lockfiles), sin
 * recortar. El orden de entrada se conserva: la API suele listar primero la raíz.
 * Las señales y los manifiestos DEBEN calcularse sobre este listado completo:
 * si se calculan sobre `filterAuditTree` ya recortado, un repositorio grande
 * pierde README, CI, tests o manifiestos que estaban más abajo (falsos negativos).
 */
export function filterAuditPaths(paths: string[]): { total: number; files: string[] } {
  const seen = new Set<string>()
  const files: string[] = []
  let total = 0
  for (const raw of paths) {
    if (typeof raw !== 'string') continue
    const path = raw.trim().replace(/^\/+/, '')
    if (!path) continue
    total++
    if (!isAuditRelevantFile(path)) continue
    if (seen.has(path)) continue
    seen.add(path)
    files.push(path)
  }
  return { total, files }
}

/** Puntaje de representatividad para mostrar una muestra útil del árbol. */
function fileDisplayScore(path: string, focus: AuditFocus): number {
  const depth = path.split('/').filter(Boolean).length
  const name = basename(path).toLowerCase()
  let score = Math.max(0, 40 - depth * 5)
  if (depth <= 1) score += 40
  if (depth === 2) score += 15
  if (isCiPath(path)) score += 35
  if (isDockerPath(path)) score += 20
  if (isLinterPath(path)) score += 15
  if (isReadmePath(path) || isLicensePath(path)) score += 25
  if (manifestRank(basename(path)) >= 0) score += 30
  if (/^(src|app|lib|server|api|tests?|scripts|config)\//i.test(path)) score += 10

  switch (focus) {
    case 'seguridad':
      if (/(auth|login|session|token|secret|permission|acl|middleware|csp|cors|crypto|encrypt|password|oauth)/i.test(path)) score += 40
      if (/\.(env|pem|key)$/i.test(name) || name.startsWith('.env')) score += 25
      break
    case 'tests':
      if (isTestPath(path)) score += 60
      if (/(vitest|jest|playwright|cypress|pytest)/i.test(name)) score += 25
      break
    case 'rendimiento':
      if (/(perf|cache|worker|queue|stream|lazy|chunk|image|bundle)/i.test(path)) score += 35
      break
    case 'ux':
      if (/(components?|ui|pages?|app|styles?|css|a11y|accessib)/i.test(path)) score += 30
      break
    case 'arquitectura':
      if (depth <= 2) score += 20
      if (/(routes?|router|controller|service|module|domain|schema|infra)/i.test(path)) score += 25
      break
    case 'deuda':
      if (/(legacy|deprecated|todo|fixme|tmp|old)/i.test(path)) score += 25
      if (isLinterPath(path)) score += 15
      break
    case 'general':
    default:
      break
  }
  return score
}

/** Ordena para mostrar primero una muestra representativa (raíz + foco). */
export function prioritizeAuditFiles(files: string[], focus: AuditFocus): string[] {
  return files
    .map((path, index) => ({ path, index, score: fileDisplayScore(path, focus) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.path)
}

/**
 * Filtra el árbol y lo recorta a `max` archivos para mostrarlo al modelo.
 */
export function filterAuditTree(paths: string[], max: number, focus: AuditFocus = 'general'): AuditTree {
  const { total, files: filtered } = filterAuditPaths(paths)
  const limit = Math.max(0, Math.floor(max))
  const files = prioritizeAuditFiles(filtered, focus).slice(0, limit)
  return {
    total,
    shown: files.length,
    truncated: filtered.length > limit,
    files,
  }
}

/* ------------------------------- señales -------------------------------- */

export interface AuditSignal {
  count: number
  examples: string[]
}

export interface AuditSignals {
  readme: boolean
  tests: AuditSignal
  ci: AuditSignal
  docker: AuditSignal
  linter: AuditSignal
  license: AuditSignal
}

const SIGNAL_EXAMPLES = 5

function addSignal(signal: AuditSignal, path: string): void {
  signal.count++
  if (signal.examples.length < SIGNAL_EXAMPLES) signal.examples.push(path)
}

function isTestPath(path: string): boolean {
  const name = basename(path)
  if (/^(tests?|__tests__|specs?|e2e|integration|unit)\//i.test(path)) return true
  if (/\.(test|spec)\.[cm]?[jt]sx?$/i.test(name)) return true
  if (/^test_[^/]+\.py$/i.test(name)) return true
  if (/_test\.(go|py|rs)$/i.test(name)) return true
  if (/(Test|Tests|IT|Spec)\.(java|kt|scala|cs)$/.test(name)) return true
  return false
}

function isCiPath(path: string): boolean {
  return (
    /^\.github\/workflows\/.+\.ya?ml$/i.test(path) ||
    /^\.gitlab-ci\.ya?ml$/i.test(path) ||
    /^\.circleci\//i.test(path) ||
    /^Jenkinsfile$/i.test(path) ||
    /^\.travis\.ya?ml$/i.test(path) ||
    /^azure-pipelines\.ya?ml$/i.test(path) ||
    /^bitbucket-pipelines\.ya?ml$/i.test(path) ||
    /^\.buildkite\//i.test(path)
  )
}

function isDockerPath(path: string): boolean {
  const name = basename(path)
  return (
    /^(Dockerfile|Containerfile)(\..+)?$/i.test(name) ||
    /^(docker-)?compose(\..+)?\.ya?ml$/i.test(name) ||
    /^\.dockerignore$/i.test(name)
  )
}

function isLinterPath(path: string): boolean {
  const name = basename(path)
  return (
    /^eslint\.config\./i.test(name) ||
    /^\.eslintrc/i.test(name) ||
    /^\.prettierrc/i.test(name) ||
    /^prettier\.config\./i.test(name) ||
    /^biome\.jsonc?$/i.test(name) ||
    /^ruff\.toml$/i.test(name) ||
    /^\.flake8$/i.test(name) ||
    /^\.pylintrc$/i.test(name) ||
    /^\.golangci\.ya?ml$/i.test(name) ||
    /^rustfmt\.toml$/i.test(name) ||
    /^clippy\.toml$/i.test(name) ||
    /^\.stylelintrc/i.test(name) ||
    /^stylelint\.config\./i.test(name) ||
    /^\.rubocop\.ya?ml$/i.test(name) ||
    /^phpcs\.xml$/i.test(name)
  )
}

function isReadmePath(path: string): boolean {
  const name = basename(path)
  if (!/^(readme|leeme)(\.[a-z0-9]+)?$/i.test(name)) return false
  const parts = path.split('/').filter(Boolean)
  // Raíz o paquete somero de monorepo; evita docs internas (docs/, doc/).
  if (parts.length <= 2) return true
  if (parts.length === 3 && !/^(docs?|documentation|wiki|examples?)$/i.test(parts[0])) return true
  return false
}

function isLicensePath(path: string): boolean {
  const name = basename(path)
  if (!/^(licen[cs]e|copying)(\.[a-z0-9]+)?$/i.test(name)) return false
  const parts = path.split('/').filter(Boolean)
  if (parts.length <= 2) return true
  if (parts.length === 3 && !/^(docs?|documentation|wiki|examples?)$/i.test(parts[0])) return true
  return false
}

/** Detecta qué prácticas tiene (o le faltan) al repositorio según su árbol. */
export function detectRepoSignals(files: string[]): AuditSignals {
  const signals: AuditSignals = {
    readme: false,
    tests: { count: 0, examples: [] },
    ci: { count: 0, examples: [] },
    docker: { count: 0, examples: [] },
    linter: { count: 0, examples: [] },
    license: { count: 0, examples: [] },
  }
  for (const raw of files) {
    if (typeof raw !== 'string') continue
    const path = raw.trim().replace(/^\/+/, '')
    if (!path) continue
    if (isReadmePath(path)) signals.readme = true
    if (isTestPath(path)) addSignal(signals.tests, path)
    if (isCiPath(path)) addSignal(signals.ci, path)
    if (isDockerPath(path)) addSignal(signals.docker, path)
    if (isLinterPath(path)) addSignal(signals.linter, path)
    if (isLicensePath(path)) addSignal(signals.license, path)
  }
  return signals
}

/* ------------------------------ manifiestos ------------------------------ */

const MANIFEST_PRIORITY = [
  'package.json',
  'pubspec.yaml',
  'pyproject.toml',
  'requirements.txt',
  'Pipfile',
  'go.mod',
  'Cargo.toml',
  'composer.json',
  'Gemfile',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  'Makefile',
]

function manifestRank(name: string): number {
  const idx = MANIFEST_PRIORITY.indexOf(name)
  return idx >= 0 ? idx : -1
}

/**
 * Elige hasta `max` manifiestos: primero los de la raíz por prioridad y luego
 * los anidados (monorepos) ordenados por profundidad.
 */
export function pickManifests(files: string[], max: number): string[] {
  const limit = Math.max(0, Math.floor(max))
  if (limit === 0) return []
  const root: string[] = []
  const nested: { path: string; depth: number; rank: number }[] = []
  const seen = new Set<string>()
  for (const raw of files) {
    if (typeof raw !== 'string') continue
    const path = raw.trim().replace(/^\/+/, '')
    if (!path || seen.has(path)) continue
    seen.add(path)
    const name = basename(path)
    const rank = manifestRank(name)
    if (rank < 0) continue
    if (!path.includes('/')) {
      root.push(path)
    } else {
      nested.push({ path, depth: path.split('/').length, rank })
    }
  }
  root.sort((a, b) => manifestRank(a) - manifestRank(b))
  nested.sort((a, b) => a.depth - b.depth || a.rank - b.rank || a.path.localeCompare(b.path))
  return [...root, ...nested.map((n) => n.path)].slice(0, limit)
}

export interface ManifestExcerpt {
  content: string
  truncated: boolean
}

/** Lista las claves de un objeto JSON ordenadas (para no arrastrar versiones). */
function objectKeys(value: unknown): string[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return []
  return Object.keys(value as Record<string, unknown>).sort()
}

/**
 * Extracto compacto de un manifiesto. `package.json` se resume (scripts +
 * nombres de dependencias) para no gastar tokens en versiones y ruido;
 * el resto se recorta a `maxChars`.
 */
export function compactManifest(path: string, text: string, maxChars: number): ManifestExcerpt {
  const limit = Math.max(0, Math.floor(maxChars))
  let source = text.replace(/\r\n/g, '\n')
  if (basename(path) === 'package.json') {
    try {
      const pkg = JSON.parse(source) as Record<string, unknown>
      if (typeof pkg === 'object' && pkg !== null) {
        const summary: Record<string, unknown> = {}
        if (typeof pkg.name === 'string') summary.name = pkg.name
        if (typeof pkg.version === 'string') summary.version = pkg.version
        if (typeof pkg.packageManager === 'string') summary.packageManager = pkg.packageManager
        if (typeof pkg.scripts === 'object' && pkg.scripts !== null) summary.scripts = pkg.scripts
        const deps = objectKeys(pkg.dependencies)
        if (deps.length > 0) summary.dependencies = deps
        const devDeps = objectKeys(pkg.devDependencies)
        if (devDeps.length > 0) summary.devDependencies = devDeps
        if (pkg.workspaces !== undefined) summary.workspaces = pkg.workspaces
        source = JSON.stringify(summary)
      }
    } catch {
      /* package.json inválido: se devuelve el texto crudo recortado */
    }
  }
  return {
    content: source.slice(0, limit),
    truncated: source.length > limit,
  }
}

/* ------------------------- paquete de evidencia -------------------------- */

export interface AuditTreeEvidence {
  /** Blobs del árbol antes de filtrar. */
  total: number
  /** Archivos mostrados tras filtrar. */
  shown: number
  truncated: boolean
  files: string[]
}

export interface AuditEvidence {
  tree: AuditTreeEvidence
  signals: AuditSignals
  /** Rutas de manifiestos que conviene leer (ya acotadas). */
  manifests: string[]
}

/**
 * Paso puro compartido por los proveedores: del listado crudo del árbol saca
 * el árbol filtrado, las señales y las rutas de manifiestos a leer.
 */
export function auditEvidenceFromTree(
  paths: string[],
  options: { maxFiles: number; maxManifests: number; focus?: AuditFocus },
): AuditEvidence {
  // Señales y manifiestos sobre TODO el árbol filtrado; solo la lista `files`
  // que ve el modelo se recorta a `maxFiles`.
  const { total, files: filtered } = filterAuditPaths(paths)
  const limit = Math.max(0, Math.floor(options.maxFiles))
  const focus = options.focus ?? 'general'
  return {
    tree: {
      total,
      shown: Math.min(filtered.length, limit),
      truncated: filtered.length > limit,
      files: prioritizeAuditFiles(filtered, focus).slice(0, limit),
    },
    signals: detectRepoSignals(filtered),
    manifests: pickManifests(filtered, options.maxManifests),
  }
}

export interface RepoAuditManifest extends ManifestExcerpt {
  path: string
}

function focusHint(focus: AuditFocus): string {
  switch (focus) {
    case 'seguridad':
      return 'Prioriza auth/sesiones/tokens, middleware, CORS/CSP, secretos y validación de entrada; confirma con github_read_file.'
    case 'tests':
      return 'Prioriza cobertura y calidad de tests/CI; confirma con github_read_file antes de afirmar huecos.'
    case 'rendimiento':
      return 'Prioriza hot paths, consultas, caché, bundles/streaming y trabajo en background; confirma con github_read_file.'
    case 'ux':
      return 'Prioriza flujos de UI, accesibilidad, estados vacíos/errores y textos; confirma con github_read_file.'
    case 'arquitectura':
      return 'Prioriza límites de módulos, acoplamiento, rutas/servicios y puntos de extensión; confirma con github_read_file.'
    case 'deuda':
      return 'Prioriza duplicación, legacy, TODOs, complejidad y tooling faltante; confirma con github_read_file.'
    case 'general':
    default:
      return 'Revisa señales y manifiestos, luego verifica archivos concretos con github_read_file antes de proponer cambios.'
  }
}

/** Contrato de salida compartido por GitHub y GitLab (y la tool `github_repo_audit`). */
export interface RepoAuditResult {
  repo: string
  platform: 'github' | 'gitlab'
  ref: string
  focus: AuditFocus
  tree: AuditTreeEvidence & { apiTruncated?: boolean }
  signals: AuditSignals
  manifests: RepoAuditManifest[]
  note: string
  focusHint: string
  warnings?: string[]
}

/**
 * Arma el paquete de evidencia a partir de las rutas del árbol y del texto de
 * los manifiestos ya leídos (indexados por ruta). Es puro: los proveedores solo
 * se encargan de hablar con la API y pasarle datos.
 */
export function buildRepoAuditResponse(input: {
  repo: string
  platform: 'github' | 'gitlab'
  ref: string
  focus: AuditFocus
  paths: string[]
  manifestTexts: Record<string, string>
  apiTruncated?: boolean
  warnings?: string[]
  limits?: { maxFiles?: number; maxManifests?: number; maxManifestChars?: number }
}): RepoAuditResult {
  const maxFiles = input.limits?.maxFiles ?? AUDIT_LIMITS.maxFiles
  const maxManifests = input.limits?.maxManifests ?? AUDIT_LIMITS.maxManifests
  const maxManifestChars = input.limits?.maxManifestChars ?? AUDIT_LIMITS.maxManifestChars
  const evidence = auditEvidenceFromTree(input.paths, { maxFiles, maxManifests, focus: input.focus })
  const manifests: RepoAuditManifest[] = []
  for (const path of evidence.manifests) {
    const text = input.manifestTexts[path]
    if (typeof text !== 'string') continue
    const excerpt = compactManifest(path, text, maxManifestChars)
    manifests.push({ path, ...excerpt })
  }
  const warnings = [...(input.warnings ?? [])]
  const truncated = evidence.tree.truncated || input.apiTruncated
  if (truncated && !warnings.some((w) => w.includes('github_list_files'))) {
    warnings.push('Árbol recortado: usa github_list_files(prefix=...) para profundizar antes de afirmar.')
  }
  const result: RepoAuditResult = {
    repo: input.repo,
    platform: input.platform,
    ref: input.ref,
    focus: input.focus,
    tree: { ...evidence.tree, ...(input.apiTruncated ? { apiTruncated: true } : {}) },
    signals: evidence.signals,
    manifests,
    note: AUDIT_NOTE,
    focusHint: focusHint(input.focus),
  }
  if (warnings.length > 0) result.warnings = warnings
  return result
}

/** Instrucción común para que el modelo no invente evidencia. */
export const AUDIT_NOTE =
  'Paquete de solo lectura. Cada idea debe citar un archivo/línea, issue o dato de este ' +
  'paquete; usa github_read_file (start_line/end_line) para verificar antes de afirmar. ' +
  'Si falta evidencia (o no hay tests/CI/lint/licencia), dilo como hallazgo; no inventes.'
