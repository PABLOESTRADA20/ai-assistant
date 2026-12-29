/**
 * Recolector de tests reales del historial git (fuente `gold` del dataset v2).
 *
 * La parte pura vive aquí: selecciona commits que agregaron tests unitarios
 * junto con código de producción, valida el test antes de ejecutarlo y arma el
 * ejemplo de chat con el test real como respuesta. El script `pilot:gold` pone
 * la parte peligrosa: crea un worktree del commit y ejecuta Vitest.
 *
 * Un test `gold` solo se convierte en ejemplo si pasó en el árbol del commit
 * que lo agregó. Nada de esto llama a la red ni a la base de datos.
 */

import { buildTestGenerationPrompt } from './pilot-tasks'
import { scrubText, type ScrubKind } from './scrub'
import { hash32, TESTGEN_SYSTEM, type TestgenExample } from './testgen-dataset'
import {
  addedUnitTestFilesOf,
  isUnitTestFile,
  selectProductionCommits,
  type GitCommitFiles,
  type ProductionCommit,
} from './git-history'

export interface GoldOptions {
  dryRun: boolean
  /** 0 = todos los candidatos; por defecto un lote chico para no colgar el equipo. */
  limit: number
  outPath: string
  append: boolean
  from: string | null
  to: string | null
  maxTestChars: number
}

export const GOLD_DEFAULTS: GoldOptions = {
  dryRun: false,
  limit: 25,
  outPath: 'data/lora/testgen-v2/gold.jsonl',
  append: false,
  from: null,
  to: null,
  maxTestChars: 7_000,
}

function arg(argv: string[], name: string): string | true | undefined {
  const flag = `--${name}`
  const index = argv.indexOf(flag)
  if (index === -1) {
    const prefixed = argv.find((item) => item.startsWith(`${flag}=`))
    return prefixed ? prefixed.slice(flag.length + 1) : undefined
  }
  const next = argv[index + 1]
  if (!next || next.startsWith('--')) return true
  return next
}

function has(argv: string[], name: string): boolean {
  return argv.includes(`--${name}`) || argv.some((item) => item.startsWith(`--${name}=`))
}

function stringOption(argv: string[], name: string, fallback: string): string {
  const value = arg(argv, name)
  return typeof value === 'string' && value.trim() ? value.trim() : fallback
}

function nullableOption(argv: string[], name: string): string | null {
  const value = arg(argv, name)
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function numberOption(argv: string[], name: string, fallback: number): number {
  const value = arg(argv, name)
  if (typeof value !== 'string') return fallback
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

/** Parseo de banderas del CLI, sin depender de `process.argv`. */
export function parseGoldOptions(
  argv: string[],
  overrides: Partial<GoldOptions> = {},
): GoldOptions {
  const options: GoldOptions = {
    ...GOLD_DEFAULTS,
    dryRun: has(argv, 'dry') || has(argv, 'dry-run'),
    limit: numberOption(argv, 'limit', GOLD_DEFAULTS.limit),
    outPath: stringOption(argv, 'out', GOLD_DEFAULTS.outPath),
    append: has(argv, 'append'),
    from: nullableOption(argv, 'from'),
    to: nullableOption(argv, 'to'),
    maxTestChars: numberOption(argv, 'max-test-chars', GOLD_DEFAULTS.maxTestChars),
    ...overrides,
  }

  if (!Number.isInteger(options.limit) || options.limit < 0) {
    throw new Error('--limit debe ser un entero >= 0 (0 = todos)')
  }
  if (options.maxTestChars < 1_000) {
    throw new Error('--max-test-chars debe ser >= 1000')
  }
  return options
}

export interface GoldCandidate extends ProductionCommit {
  /** Tests unitarios nuevos que agregó el mismo commit. */
  testFiles: string[]
}

/**
 * Cruza commits con cambios de producción y tests unitarios nuevos.
 * Los commits que solo tocan tests, docs o dependencias quedan fuera.
 */
export function selectGoldCandidates(commits: GitCommitFiles[]): GoldCandidate[] {
  const byCommit = new Map(commits.map((commit) => [commit.commit.toLowerCase(), commit]))
  const candidates: GoldCandidate[] = []

  for (const production of selectProductionCommits(commits)) {
    const source = byCommit.get(production.commit.toLowerCase())
    if (!source) continue
    const testFiles = addedUnitTestFilesOf(source.entries)
    if (!testFiles.length) continue
    candidates.push({ ...production, testFiles })
  }

  return candidates
}

const GOLD_DENIED: Array<[RegExp, string]> = [
  [/\bfetch\s*\(/, 'fetch'],
  [/\baxios\b/, 'axios'],
  [/\bPrismaClient\b/, 'PrismaClient'],
  [/\bDATABASE_URL\b/, 'DATABASE_URL'],
  [/\bGROQ_API_KEY\b/, 'GROQ_API_KEY'],
]

/** Patrones que no queremos enseñar aunque el test haya pasado en su momento. */
export function goldUnsafeReason(code: string): string | null {
  return GOLD_DENIED.find(([pattern]) => pattern.test(code))?.[1] ?? null
}

export type GoldStaticIssue =
  | 'empty-code'
  | 'too-long'
  | 'invalid-path'
  | 'unsafe-pattern'
  | 'not-vitest'
  | 'no-assertions'
  | 'code-fence'

/** Puerta estática previa a ejecutar el test: barata y sin efectos secundarios. */
export function goldStaticIssue(
  code: string,
  path: string,
  maxChars: number,
): GoldStaticIssue | null {
  if (!code.trim()) return 'empty-code'
  if (code.length > maxChars) return 'too-long'
  if (!isUnitTestFile(path) || path.includes('..')) return 'invalid-path'
  if (code.includes('```')) return 'code-fence'
  if (goldUnsafeReason(code)) return 'unsafe-pattern'
  if (!/from\s+['"]vitest['"]/.test(code)) return 'not-vitest'
  if (!/\bexpect\s*\(/.test(code)) return 'no-assertions'
  return null
}

export interface GoldAssistantInput {
  testPath: string
  code: string
  shortCommit: string
  productionFiles: string[]
  verification: string
}

/** Respuesta ReAct con el test real, en el mismo formato que el piloto. */
export function goldAssistantContent(input: GoldAssistantInput): string {
  const files = input.productionFiles.slice(0, 6).join(', ') || 'los archivos del cambio'
  const code = input.code.replace(/\r\n?/g, '\n').trimEnd()

  return [
    `Pensamiento: El commit ${input.shortCommit} cambia ${files}. El test real agregado cubre ese comportamiento y pasó en su árbol original.`,
    'Acción: contrastar el test con el diff de producción y comprobar que no dependa de red, BD real ni secretos.',
    `Observación: ${input.verification}.`,
    'Pensamiento: el test usa Vitest, tiene aserciones y vive dentro de tests/unit/.',
    'Acción: entregar el test real en el formato exacto exigido.',
    'Observación: path válido y bloque de código cerrado.',
    'Respuesta:',
    `ARCHIVO: ${input.testPath}`,
    '```ts',
    code,
    '```',
  ].join('\n')
}

export interface GoldExampleInput {
  candidate: GoldCandidate
  testPath: string
  code: string
  productionDiff: string
  existingTests: string[]
  now?: () => Date
}

export interface GoldExampleResult {
  example: TestgenExample
  redactions: number
  byKind: Partial<Record<ScrubKind, number>>
}

function mergeCounts(
  into: Partial<Record<ScrubKind, number>>,
  from: Partial<Record<ScrubKind, number>>,
): void {
  for (const [key, count] of Object.entries(from)) {
    const kind = key as ScrubKind
    into[kind] = (into[kind] ?? 0) + (count ?? 0)
  }
}

/**
 * Arma un ejemplo `gold` ya anonimizado. El prompt solo recibe el diff de
 * producción y los tests que existían en el padre: el test nuevo no se filtra.
 */
export function buildGoldExample(input: GoldExampleInput): GoldExampleResult {
  const prompt = buildTestGenerationPrompt({
    diff: input.productionDiff,
    changedFiles: input.candidate.productionFiles,
    systemPrompt: TESTGEN_SYSTEM,
    existingTests: input.existingTests,
  })
  const assistant = goldAssistantContent({
    testPath: input.testPath,
    code: input.code,
    shortCommit: input.candidate.short,
    productionFiles: input.candidate.productionFiles,
    verification: 'vitest en verde en el árbol del commit',
  })

  const cleanPrompt = scrubText(prompt)
  const cleanAssistant = scrubText(assistant)
  const byKind: Partial<Record<ScrubKind, number>> = {}
  mergeCounts(byKind, cleanPrompt.byKind)
  mergeCounts(byKind, cleanAssistant.byKind)

  return {
    example: {
      id: `gold-${hash32(`${input.candidate.commit}:${input.testPath}`).toString(16)}`,
      group: `commit:${input.candidate.commit.toLowerCase()}`,
      source: 'gold',
      split: 'train',
      verdict: 'ci-passed',
      score: 5,
      messages: [
        { role: 'system', content: TESTGEN_SYSTEM },
        { role: 'user', content: cleanPrompt.text },
        { role: 'assistant', content: cleanAssistant.text },
      ],
      meta: {
        commit: input.candidate.commit,
        shortCommit: input.candidate.short,
        parent: input.candidate.parent,
        commitDate: input.candidate.date,
        testPath: input.testPath,
        productionFiles: input.candidate.productionFiles,
        verified: true,
        verifiedAt: (input.now ?? (() => new Date()))().toISOString(),
        verification: 'vitest en verde en el árbol del commit',
      },
    },
    redactions: cleanPrompt.redactions + cleanAssistant.redactions,
    byKind,
  }
}

export type GoldFailureReason = 'static' | 'environment' | 'test-failed' | 'error'

export interface GoldFailure {
  commit: string
  short: string
  testPath: string
  reason: GoldFailureReason
  detail: string
}

/**
 * Distingue un fallo del test de un fallo de entorno (dependencias viejas,
 * configuraciones históricas). El plan pide no contar esos últimos como
 * fracaso del modelo.
 */
export function classifyGoldFailure(result: {
  exitCode: number
  stdout: string
  stderr: string
}): 'environment' | 'test-failed' {
  const text = `${result.stdout}\n${result.stderr}`
  return /Cannot find module|Failed to load|ERR_MODULE_NOT_FOUND|No test files found|Cannot find package|Unknown file extension|Vite config/i.test(
    text,
  )
    ? 'environment'
    : 'test-failed'
}

export interface GoldManifestInput {
  generatedAt: string
  outPath: string
  commits: number
  candidates: number
  tests: number
  examples: TestgenExample[]
  failures: GoldFailure[]
  redactions: number
  byKind: Partial<Record<ScrubKind, number>>
}

/** Manifest auditable del lote de oro; no contiene el texto de los tests. */
export function buildGoldManifest(input: GoldManifestInput): Record<string, unknown> {
  const groups = new Set(input.examples.map((example) => example.group))
  const failuresByReason: Record<GoldFailureReason, number> = {
    static: 0,
    environment: 0,
    'test-failed': 0,
    error: 0,
  }
  for (const failure of input.failures) failuresByReason[failure.reason]++

  return {
    version: 1,
    generatedAt: input.generatedAt,
    source: {
      kind: 'git-history',
      commits: input.commits,
      candidates: input.candidates,
      tests: input.tests,
    },
    output: {
      path: input.outPath,
      examples: input.examples.length,
      groups: groups.size,
      redactions: input.redactions,
      byKind: input.byKind,
    },
    failures: {
      total: input.failures.length,
      byReason: failuresByReason,
      items: input.failures,
    },
    privacy: {
      scrubbed: true,
      publicUploadForbidden: true,
    },
    examples: input.examples.map((example) => ({
      id: example.id,
      group: example.group,
      verdict: example.verdict,
      testPath: example.meta?.testPath ?? null,
      commit: example.meta?.commit ?? null,
      productionFiles: example.meta?.productionFiles ?? [],
    })),
  }
}
