/**
 * Lote reanudable de candidatos históricos para el piloto (FASE 1).
 *
 * La parte pura selecciona commits con cambios de producción, descarta los que
 * ya tienen traza y arma el `meta` con el commit completo y su padre. El script
 * `pilot:batch` pone la red (Groq) y el git; los tests no llaman a nada de eso.
 *
 * Solo se colecta `test-generation`: el resumidor de PR no aporta al dataset
 * del generador de tests y gastaría cuota.
 */

import {
  DEFAULT_PILOT_MAX_TOKENS,
  DEFAULT_PILOT_MODEL,
  DEFAULT_PILOT_RETRIES,
} from './pilot-llm'
import type { PilotTrace } from './pilot-traces'
import {
  selectProductionCommits,
  type GitCommitFiles,
  type ProductionCommit,
} from './git-history'

export interface BatchOptions {
  dryRun: boolean
  live: boolean
  limit: number
  model: string
  maxTokens: number
  retries: number
  from: string | null
  to: string | null
  refs: string[]
  task: 'test-generation'
  outPath: string
  /** Genera además una variante enfocada en cada archivo de producción. */
  perFile: boolean
}

export const BATCH_DEFAULTS: BatchOptions = {
  dryRun: false,
  live: false,
  limit: 10,
  model: DEFAULT_PILOT_MODEL,
  maxTokens: DEFAULT_PILOT_MAX_TOKENS,
  retries: DEFAULT_PILOT_RETRIES,
  from: null,
  to: null,
  refs: [],
  task: 'test-generation',
  outPath: 'data/traces/pilot.jsonl',
  perFile: false,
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

function refsOption(argv: string[]): string[] {
  const raw = [arg(argv, 'refs'), arg(argv, 'ref')]
    .flatMap((value) => (typeof value === 'string' ? value.split(',') : []))
    .map((value) => value.trim())
    .filter(Boolean)
  return [...new Set(raw)]
}

/** Parseo de banderas del CLI. Lanza si se pide una tarea fuera de alcance. */
export function parseBatchOptions(
  argv: string[],
  overrides: Partial<BatchOptions> = {},
): BatchOptions {
  const task = stringOption(argv, 'task', BATCH_DEFAULTS.task)
  if (task !== 'test-generation') {
    throw new Error('pilot:batch solo soporta --task=test-generation')
  }

  const options: BatchOptions = {
    ...BATCH_DEFAULTS,
    dryRun: has(argv, 'dry') || has(argv, 'dry-run'),
    live: has(argv, 'live'),
    limit: numberOption(argv, 'limit', BATCH_DEFAULTS.limit),
    model: stringOption(argv, 'model', BATCH_DEFAULTS.model),
    maxTokens: numberOption(argv, 'max-tokens', BATCH_DEFAULTS.maxTokens),
    retries: numberOption(argv, 'retries', BATCH_DEFAULTS.retries),
    from: nullableOption(argv, 'from'),
    to: nullableOption(argv, 'to'),
    refs: refsOption(argv),
    task,
    outPath: stringOption(argv, 'out', BATCH_DEFAULTS.outPath),
    perFile: has(argv, 'per-file'),
    ...overrides,
  }

  if (!Number.isInteger(options.limit) || options.limit < 1) {
    throw new Error('--limit debe ser un entero >= 1')
  }
  if (options.limit > 50) throw new Error('--limit no puede superar 50 en una corrida')
  if (!Number.isInteger(options.maxTokens) || options.maxTokens < 100) {
    throw new Error('--max-tokens debe ser un entero >= 100')
  }
  if (!Number.isInteger(options.retries) || options.retries < 0 || options.retries > 5) {
    throw new Error('--retries debe ser un entero entre 0 y 5')
  }
  return options
}

export type BatchCandidate = ProductionCommit

/** Candidatos con cambios de producción; los tests/docs/deps no cuentan. */
export function selectBatchCandidates(commits: GitCommitFiles[]): BatchCandidate[] {
  return selectProductionCommits(commits)
}

/**
 * Refs ya procesadas por el piloto. Se miran `meta.ref` y `meta.commit`, no
 * `baseCommit`: el padre de otra traza no significa que este diff ya se vio.
 */
export function processedBatchRefs(traces: PilotTrace[]): Set<string> {
  const refs = new Set<string>()
  for (const trace of traces) {
    if (trace.task !== 'test-generation') continue
    for (const key of ['ref', 'commit'] as const) {
      const value = trace.meta?.[key]
      if (typeof value !== 'string') continue
      const normalized = value.trim().toLowerCase()
      if (/^[0-9a-f]{7,40}$/.test(normalized)) refs.add(normalized)
    }
  }
  return refs
}

export function isBatchProcessed(candidate: BatchCandidate, refs: Set<string>): boolean {
  return refs.has(candidate.commit.toLowerCase()) || refs.has(candidate.short.toLowerCase())
}

export interface BatchQueue {
  candidates: BatchCandidate[]
  pending: BatchCandidate[]
  selected: BatchCandidate[]
  skipped: number
}

/** Cola determinista: saltea procesados y corta por `limit` sin tocar la red. */
export function selectBatchQueue(
  candidates: BatchCandidate[],
  processed: Set<string>,
  limit: number,
): BatchQueue {
  const pending = candidates.filter((candidate) => !isBatchProcessed(candidate, processed))
  return {
    candidates,
    pending,
    selected: pending.slice(0, limit),
    skipped: candidates.length - pending.length,
  }
}

export type BatchVariant = 'full' | 'file'

/**
 * Una propuesta concreta: el diff completo del commit o una variante enfocada
 * en un archivo de producción. Las variantes comparten commit, grupo y árbol
 * base, y se evalúan por separado.
 */
export interface BatchWorkItem {
  candidate: BatchCandidate
  variant: BatchVariant
  /** Archivos de producción incluidos en el diff y el prompt. */
  files: string[]
  /** Archivo enfocado, o null cuando la variante usa todo el diff. */
  focusFile: string | null
}

export function batchVariantKey(item: Pick<BatchWorkItem, 'variant' | 'focusFile'>): string {
  return item.variant === 'file' && item.focusFile ? `file:${item.focusFile}` : 'full'
}

function traceVariantKey(trace: PilotTrace): string {
  const variant = trace.meta?.variant
  if (variant === 'file') {
    const focus = trace.meta?.focusFile
    if (typeof focus === 'string' && focus.trim()) return `file:${focus.trim()}`
  }
  return 'full'
}

/**
 * Variantes ya procesadas por commit. Las trazas anteriores a `--per-file` no
 * traen `meta.variant` y cuentan como variante completa.
 */
export function processedBatchVariants(traces: PilotTrace[]): Map<string, Set<string>> {
  const processed = new Map<string, Set<string>>()
  for (const trace of traces) {
    if (trace.task !== 'test-generation') continue
    const variant = traceVariantKey(trace)
    for (const key of ['ref', 'commit'] as const) {
      const value = trace.meta?.[key]
      if (typeof value !== 'string') continue
      const normalized = value.trim().toLowerCase()
      if (!/^[0-9a-f]{7,40}$/.test(normalized)) continue
      const set = processed.get(normalized) ?? new Set<string>()
      set.add(variant)
      processed.set(normalized, set)
    }
  }
  return processed
}

function processedFor(
  candidate: BatchCandidate,
  processed: Map<string, Set<string>>,
): Array<Set<string> | undefined> {
  return [
    processed.get(candidate.commit.toLowerCase()),
    processed.get(candidate.short.toLowerCase()),
  ]
}

export function isBatchVariantProcessed(
  candidate: BatchCandidate,
  variantKey: string,
  processed: Map<string, Set<string>>,
): boolean {
  return processedFor(candidate, processed).some((set) => set?.has(variantKey))
}

/** Variantes planificadas para un commit según si se pide `--per-file`. */
export function batchWorkItems(candidate: BatchCandidate, perFile: boolean): BatchWorkItem[] {
  const full: BatchWorkItem = {
    candidate,
    variant: 'full',
    files: candidate.productionFiles,
    focusFile: null,
  }
  if (!perFile || candidate.productionFiles.length <= 1) return [full]

  return [
    full,
    ...candidate.productionFiles.map((file): BatchWorkItem => ({
      candidate,
      variant: 'file',
      files: [file],
      focusFile: file,
    })),
  ]
}

export interface BatchVariantQueue {
  candidates: BatchCandidate[]
  /** Variantes pendientes de todos los commits, en orden determinista. */
  pending: BatchWorkItem[]
  selected: BatchWorkItem[]
  /** Commits sin ninguna variante pendiente. */
  processedCommits: number
  pendingCommits: number
}

/**
 * Cola de variantes: reanuda por commit + variante (no por commit a secas), así
 * un commit ya procesado en modo completo todavía puede aportar variantes por
 * archivo. `limit` cuenta llamadas al generador, no commits.
 */
export function selectBatchVariantQueue(
  candidates: BatchCandidate[],
  traces: PilotTrace[],
  limit: number,
  perFile: boolean,
): BatchVariantQueue {
  const processed = processedBatchVariants(traces)
  const pending: BatchWorkItem[] = []
  let processedCommits = 0

  for (const candidate of candidates) {
    const items = batchWorkItems(candidate, perFile).filter(
      (item) => !isBatchVariantProcessed(candidate, batchVariantKey(item), processed),
    )
    if (!items.length) processedCommits += 1
    pending.push(...items)
  }

  return {
    candidates,
    pending,
    selected: pending.slice(0, limit),
    processedCommits,
    pendingCommits: new Set(pending.map((item) => item.candidate.commit)).size,
  }
}

/**
 * Metadatos que hacen que la traza se pueda evaluar en su commit base.
 *
 * `baseCommit` es el árbol donde el test propuesto debe correr: el commit que
 * introdujo el cambio de producción (`candidate.commit`), no su padre. El
 * padre solo se usa para reconstruir el diff de entrada.
 */
export function batchMeta(
  candidate: BatchCandidate,
  model: string,
  variant?: Pick<BatchWorkItem, 'variant' | 'focusFile'>,
): Record<string, unknown> {
  return {
    mode: 'batch',
    source: 'git-history',
    model,
    ref: candidate.short,
    commit: candidate.commit,
    baseCommit: candidate.commit,
    parent: candidate.parent,
    commitDate: candidate.date,
    subject: candidate.subject,
    ...(variant
      ? {
          variant: variant.variant,
          ...(variant.variant === 'file' && variant.focusFile
            ? { focusFile: variant.focusFile }
            : {}),
        }
      : {}),
  }
}
