/**
 * Evaluación ciega de Fase 4: base abierta vs LoRA vs Groq sobre el split `test`.
 *
 * Módulo puro: reconstruye los 38 casos reservados (los JSONL del dataset solo
 * guardan `messages`), resuelve de qué commit depende cada uno, analiza las
 * propuestas y agrega métricas. La ejecución real de Vitest, las llamadas a
 * Groq y la inferencia local viven fuera de aquí.
 *
 * Nada de esto se usa para entrenar: `test` es solo de evaluación y los
 * artefactos van a `data/` (ignorado por git).
 */

import {
  evaluateTestProposal,
  unsafeTestPattern,
  type ProposalEval,
} from './pilot-eval'
import { parseTestProposal, type TestProposal } from './pilot-tasks'
import type { PilotEvalRecord, PilotTrace } from './pilot-traces'
import {
  buildTestgenV2Dataset,
  parseOptions,
  serializeTestgenJsonl,
  type TestgenExample,
  type TestgenMessage,
  type TestgenSource,
  type TestgenVerdict,
} from './testgen-dataset'

export const PHASE4_TEST_SHA256 =
  '46bf45abfb9b8620eac08ea672d5afa3d419a2929a70247c9a2d5b7c1ed8177e'
export const PHASE4_EXPECTED_CASES = 38
export const PHASE4_EXPECTED_GROUPS = 13
export const PHASE4_ARMS = ['base', 'lora', 'groq'] as const
export type Phase4Arm = (typeof PHASE4_ARMS)[number]

export const PHASE4_GROQ_MODEL = 'openai/gpt-oss-120b'
export const PHASE4_TEMPERATURE = 0.2
export const PHASE4_MAX_NEW_TOKENS = 3_000
export const PHASE4_LOCAL_BASE_MODEL = 'unsloth/Llama-3.2-3B-Instruct-bnb-4bit'
export const PHASE4_LORA_VERSION = 'checkpoint-135 (r=8, alpha=16)'

/** subida mínima de la tasa de CI para considerar "mejora clara" en 38 casos. */
export const PHASE4_MIN_IMPROVEMENT = 0.1

export interface Phase4Case {
  index: number
  id: string
  group: string
  source: TestgenSource
  verdict: TestgenVerdict
  score: number
  meta: Record<string, unknown>
  changedFiles: string[]
  /** Solo system + user: el assistant del ejemplo nunca se envía al modelo. */
  promptMessages: TestgenMessage[]
  assistantChars: number
}

export interface Phase4ReconstructInput {
  gold: TestgenExample[]
  traces: PilotTrace[]
  evals: PilotEvalRecord[]
  diskTestJsonl: string
}

export interface Phase4ReconstructResult {
  cases: Phase4Case[]
  errors: string[]
  serializedMatches: boolean
  rebuiltSerialized: string
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : []
}

/** Archivos que la rúbrica del piloto contrasta con el test propuesto. */
export function caseChangedFiles(example: Pick<TestgenExample, 'source' | 'meta'>): string[] {
  const meta = example.meta ?? {}
  return example.source === 'gold'
    ? stringArray(meta.productionFiles)
    : stringArray(meta.changedFiles)
}

function promptMessagesOf(messages: TestgenMessage[]): TestgenMessage[] {
  const system = messages.find((message) => message.role === 'system')
  const user = messages.find((message) => message.role === 'user')
  return [system, user].filter((message): message is TestgenMessage => Boolean(message))
}

export interface Phase4ReconstructExpectations {
  cases?: number
  groups?: number
}

/**
 * Reconstruye el split `test` con las mismas opciones deterministas del dataset
 * v2 y verifica que `test.jsonl` sea exactamente ese split. Así se recuperan los
 * metadatos (fuente, veredicto, commit base) sin tocar el archivo reservado.
 */
export function reconstructPhase4Cases(
  input: Phase4ReconstructInput,
  expected: Phase4ReconstructExpectations = {},
): Phase4ReconstructResult {
  const expectedCases = expected.cases ?? PHASE4_EXPECTED_CASES
  const expectedGroups = expected.groups ?? PHASE4_EXPECTED_GROUPS
  const options = parseOptions([], { v2: true })
  const { examples } = buildTestgenV2Dataset({
    gold: input.gold,
    traces: input.traces,
    evals: input.evals,
    options,
  })
  const testExamples = examples.filter((example) => example.split === 'test')
  const rebuiltSerialized = serializeTestgenJsonl(testExamples)
  const normalizedDisk = input.diskTestJsonl.replace(/\r\n/g, '\n')
  const serializedMatches = normalizedDisk === rebuiltSerialized
  const errors: string[] = []

  if (!serializedMatches) {
    errors.push('test.jsonl no coincide con el split test reconstruido')
  }
  if (testExamples.length !== expectedCases) {
    errors.push(
      `el split test tiene ${testExamples.length} casos; se esperaban ${expectedCases}`,
    )
  }
  const groups = new Set(testExamples.map((example) => example.group))
  if (groups.size !== expectedGroups) {
    errors.push(
      `el split test tiene ${groups.size} grupos; se esperaban ${expectedGroups}`,
    )
  }

  const cases = testExamples.map((example, index): Phase4Case => {
    const promptMessages = promptMessagesOf(example.messages)
    if (
      promptMessages.length !== 2 ||
      promptMessages[0]?.role !== 'system' ||
      promptMessages[1]?.role !== 'user' ||
      !promptMessages[0].content.trim() ||
      !promptMessages[1].content.trim()
    ) {
      errors.push(`caso ${index} (${example.id}) sin mensajes system+user válidos`)
    }
    const assistant = example.messages.find((message) => message.role === 'assistant')
    return {
      index,
      id: example.id,
      group: example.group,
      source: example.source,
      verdict: example.verdict,
      score: example.score,
      meta: example.meta ?? {},
      changedFiles: caseChangedFiles(example),
      promptMessages,
      assistantChars: assistant?.content.length ?? 0,
    }
  })

  return { cases, errors, serializedMatches, rebuiltSerialized }
}

export type Phase4BaseSource =
  | 'baseCommit'
  | 'gold-commit'
  | 'trace-commit'
  | 'trace-ref'
  | 'legacy-head'

export interface Phase4BaseTarget {
  source: Phase4BaseSource
  kind: 'commit' | 'ref' | 'head'
  value: string | null
}

function validSha(value: string): boolean {
  return /^[0-9a-f]{7,40}$/i.test(value)
}

function validRef(value: string): boolean {
  return /^[0-9a-zA-Z._/-]{1,64}$/.test(value) && !value.includes('..')
}

/**
 * Commit donde debe ejecutarse la propuesta:
 * gold → commit que agregó el test; batch/LoRA → `meta.baseCommit`;
 * trazas viejas → `meta.ref` si existe; si no, fallback explícito a HEAD.
 */
export function baseTargetOf(example: Phase4Case): Phase4BaseTarget | null {
  const meta = example.meta
  const baseCommit = typeof meta.baseCommit === 'string' ? meta.baseCommit.trim() : ''
  const commit = typeof meta.commit === 'string' ? meta.commit.trim() : ''
  const ref = typeof meta.ref === 'string' ? meta.ref.trim() : ''

  if (validSha(baseCommit)) return { source: 'baseCommit', kind: 'commit', value: baseCommit }
  if (example.source === 'gold') {
    return validSha(commit) ? { source: 'gold-commit', kind: 'commit', value: commit } : null
  }
  if (validSha(commit)) return { source: 'trace-commit', kind: 'commit', value: commit }
  if (validRef(ref)) return { source: 'trace-ref', kind: 'ref', value: ref }
  return { source: 'legacy-head', kind: 'head', value: null }
}

export interface Phase4WorktreePlan {
  base: string
  cases: Phase4Case[]
}

/** Agrupa por commit resuelto para reutilizar un worktree por commit base. */
export function planPhase4Worktrees(
  cases: Phase4Case[],
  bases: Map<number, string>,
): Phase4WorktreePlan[] {
  const plans = new Map<string, Phase4WorktreePlan>()
  for (const item of cases) {
    const base = bases.get(item.index)
    if (!base) throw new Error(`Falta el commit base del caso ${item.id}`)
    const plan = plans.get(base) ?? { base, cases: [] }
    plan.cases.push(item)
    plans.set(base, plan)
  }
  return [...plans.values()]
}

export interface Phase4Repetition {
  nonEmptyLines: number
  duplicateLines: number
  duplicateLineRatio: number
  maxLineRepeats: number
  maxNgramRepeats: number
  degenerate: boolean
}

/** Detecta bucles patológicos de salida (líneas o n-gramas repetidos). */
export function repetitionStats(text: string): Phase4Repetition {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  const lineCounts = new Map<string, number>()
  let maxLineRepeats = 0
  for (const line of lines) {
    const count = (lineCounts.get(line) ?? 0) + 1
    lineCounts.set(line, count)
    if (count > maxLineRepeats) maxLineRepeats = count
  }
  const duplicateLines = lines.length - lineCounts.size
  const duplicateLineRatio = lines.length === 0 ? 0 : duplicateLines / lines.length

  const tokens = text.toLowerCase().match(/[\p{L}\p{N}_$]+/gu) ?? []
  const grams = 8
  const ngramCounts = new Map<string, number>()
  let maxNgramRepeats = 0
  for (let i = 0; i + grams <= tokens.length; i++) {
    const gram = tokens.slice(i, i + grams).join(' ')
    const count = (ngramCounts.get(gram) ?? 0) + 1
    ngramCounts.set(gram, count)
    if (count > maxNgramRepeats) maxNgramRepeats = count
  }
  const ngramsTotal = Math.max(0, tokens.length - grams + 1)
  const ngramRatio = ngramsTotal === 0 ? 0 : maxNgramRepeats / ngramsTotal

  const degenerate =
    (lines.length >= 6 && duplicateLineRatio >= 0.3) ||
    (ngramsTotal >= 8 && maxNgramRepeats >= 4 && ngramRatio >= 0.08)

  return {
    nonEmptyLines: lines.length,
    duplicateLines,
    duplicateLineRatio,
    maxLineRepeats,
    maxNgramRepeats,
    degenerate,
  }
}

export interface Phase4StaticAnalysis {
  formatValid: boolean
  proposal: TestProposal | null
  unsafePattern: string | null
  outputChars: number
  codeChars: number
  repetition: Phase4Repetition
  evaluation: ProposalEval
}

export interface Phase4AnalyzeInput {
  changedFiles: string[]
  content: string
  pathExists: (path: string) => boolean
}

/** Rúbrica estática, seguridad y repetición de una propuesta generada. */
export function analyzePhase4Proposal(input: Phase4AnalyzeInput): Phase4StaticAnalysis {
  const repetition = repetitionStats(input.content)
  const proposal = parseTestProposal(input.content)
  if (!proposal) {
    return {
      formatValid: false,
      proposal: null,
      unsafePattern: null,
      outputChars: input.content.length,
      codeChars: 0,
      repetition,
      evaluation: {
        score: 0,
        reasons: ['formato inválido'],
        safeToRun: false,
        verdict: 'ci-failed',
      },
    }
  }
  const unsafePattern = unsafeTestPattern(proposal.code)
  const evaluation = evaluateTestProposal({
    proposal,
    changedFiles: input.changedFiles,
    pathExists: input.pathExists,
  })
  return {
    formatValid: true,
    proposal,
    unsafePattern,
    outputChars: input.content.length,
    codeChars: proposal.code.length,
    repetition,
    evaluation,
  }
}

export interface Phase4Prediction {
  index: number
  id: string
  arm: Phase4Arm
  content: string
  model: string
  temperature: number | null
  maxTokens: number | null
  generationMs: number | null
  finishReason?: string | null
  promptTokens?: number | null
  completionTokens?: number | null
  ts: string
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** Parseo tolerante a líneas vacías; las líneas rotas se reportan sin abortar. */
export function parsePhase4Predictions(
  contents: string,
  expectedArm?: Phase4Arm,
): { predictions: Phase4Prediction[]; errors: string[] } {
  const predictions: Phase4Prediction[] = []
  const errors: string[] = []
  const lines = contents.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line) continue
    let raw: unknown
    try {
      raw = JSON.parse(line)
    } catch {
      errors.push(`línea ${i + 1}: JSON inválido`)
      continue
    }
    if (!raw || typeof raw !== 'object') {
      errors.push(`línea ${i + 1}: no es un objeto`)
      continue
    }
    const record = raw as Record<string, unknown>
    const index = record.index
    const arm = record.arm
    const content = record.content
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0) {
      errors.push(`línea ${i + 1}: índice inválido`)
      continue
    }
    if (arm !== 'base' && arm !== 'lora' && arm !== 'groq') {
      errors.push(`línea ${i + 1}: brazo inválido`)
      continue
    }
    if (expectedArm && arm !== expectedArm) {
      errors.push(`línea ${i + 1}: brazo ${arm} no coincide con ${expectedArm}`)
      continue
    }
    if (typeof content !== 'string' || !content.trim()) {
      errors.push(`línea ${i + 1}: propuesta vacía`)
      continue
    }
    predictions.push({
      index,
      id: typeof record.id === 'string' ? record.id : '',
      arm,
      content,
      model: typeof record.model === 'string' ? record.model : '',
      temperature: finiteOrNull(record.temperature),
      maxTokens: finiteOrNull(record.maxTokens),
      generationMs: finiteOrNull(record.generationMs),
      finishReason: typeof record.finishReason === 'string' ? record.finishReason : null,
      promptTokens: finiteOrNull(record.promptTokens),
      completionTokens: finiteOrNull(record.completionTokens),
      ts: typeof record.ts === 'string' ? record.ts : '',
    })
  }
  return { predictions, errors }
}

/** Valida que haya exactamente una propuesta por caso para un brazo. */
export function matchPredictionsToCases(
  cases: Phase4Case[],
  predictions: Phase4Prediction[],
  arm: Phase4Arm,
): { byIndex: Map<number, Phase4Prediction>; errors: string[] } {
  const byIndex = new Map<number, Phase4Prediction>()
  const errors: string[] = []
  const validIndexes = new Set(cases.map((item) => item.index))
  for (const prediction of predictions) {
    if (prediction.arm !== arm) {
      errors.push(`${arm}: propuesta con brazo ${prediction.arm}`)
      continue
    }
    if (!validIndexes.has(prediction.index)) {
      errors.push(`${arm}: índice ${prediction.index} fuera del split test`)
      continue
    }
    if (byIndex.has(prediction.index)) {
      errors.push(`${arm}: índice ${prediction.index} duplicado`)
      continue
    }
    const expected = cases.find((item) => item.index === prediction.index)
    if (prediction.id && expected && prediction.id !== expected.id) {
      errors.push(`${arm}: id ${prediction.id} no coincide con ${expected.id}`)
      continue
    }
    byIndex.set(prediction.index, prediction)
  }
  for (const item of cases) {
    if (!byIndex.has(item.index)) {
      errors.push(`${arm}: falta la propuesta de ${item.id} (índice ${item.index})`)
    }
  }
  return { byIndex, errors }
}

export interface Phase4CaseResult {
  index: number
  id: string
  arm: Phase4Arm
  group: string
  source: TestgenSource
  originalVerdict: TestgenVerdict
  baseCommit: string
  baseSource: Phase4BaseSource
  baseFallback: boolean
  proposalPath: string | null
  formatValid: boolean
  unsafe: boolean
  unsafePattern: string | null
  evaluated: boolean
  exitCode: number | null
  verdict: 'ci-passed' | 'ci-failed'
  score: number
  reasons: string[]
  outputChars: number
  codeChars: number
  repetition: Phase4Repetition
  generationMs: number | null
  evalMs: number
  details: string | null
}

export interface Phase4SourceSummary {
  total: number
  passed: number
  rate: number
}

export interface Phase4ArmSummary {
  arm: Phase4Arm
  total: number
  ciPassed: number
  ciFailed: number
  ciPassRate: number
  formatValid: number
  formatRate: number
  unsafe: number
  evaluated: number
  executeRate: number
  degenerate: number
  meanScore: number
  bySource: Record<TestgenSource, Phase4SourceSummary>
  meanOutputChars: number
  medianOutputChars: number
  p90OutputChars: number
  meanCodeChars: number
  medianGenerationMs: number | null
  meanEvalMs: number
}

function rate(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : numerator / denominator
}

function mean(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length
}

function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle]
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)
  return sorted[Math.max(0, index)]
}

export function summarizeArm(
  arm: Phase4Arm,
  results: Phase4CaseResult[],
): Phase4ArmSummary {
  const own = results.filter((item) => item.arm === arm)
  const total = own.length
  const ciPassed = own.filter((item) => item.verdict === 'ci-passed').length
  const formatValid = own.filter((item) => item.formatValid).length
  const unsafe = own.filter((item) => item.unsafe).length
  const evaluated = own.filter((item) => item.evaluated).length
  const degenerate = own.filter((item) => item.repetition.degenerate).length
  const outputChars = own.map((item) => item.outputChars)
  const generationTimes = own
    .map((item) => item.generationMs)
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value))

  const sourceSummary = (source: TestgenSource): Phase4SourceSummary => {
    const subset = own.filter((item) => item.source === source)
    const passed = subset.filter((item) => item.verdict === 'ci-passed').length
    return { total: subset.length, passed, rate: rate(passed, subset.length) }
  }

  return {
    arm,
    total,
    ciPassed,
    ciFailed: total - ciPassed,
    ciPassRate: rate(ciPassed, total),
    formatValid,
    formatRate: rate(formatValid, total),
    unsafe,
    evaluated,
    executeRate: rate(evaluated, total),
    degenerate,
    meanScore: mean(own.map((item) => item.score)),
    bySource: {
      gold: sourceSummary('gold'),
      pilot: sourceSummary('pilot'),
    },
    meanOutputChars: mean(outputChars),
    medianOutputChars: median(outputChars),
    p90OutputChars: percentile(outputChars, 90),
    meanCodeChars: mean(own.map((item) => item.codeChars)),
    medianGenerationMs: generationTimes.length ? median(generationTimes) : null,
    meanEvalMs: mean(own.map((item) => item.evalMs)),
  }
}

export interface Phase4Decision {
  action: 'promote-lora' | 'keep-baseline'
  promote: boolean
  deltaVsBase: number
  criteria: {
    minImprovement: number
    improvementOk: boolean
    safetyOk: boolean
    repetitionOk: boolean
  }
  summary: string
}

/**
 * Regla anunciada antes de mirar resultados: promover LoRA solo si sube el CI
 * al menos 10 puntos porcentuales sobre la base abierta, sin empeorar los
 * patrones prohibidos ni la repetición degenerada.
 */
export function decidePhase4(
  base: Phase4ArmSummary,
  lora: Phase4ArmSummary,
): Phase4Decision {
  const deltaVsBase = lora.ciPassRate - base.ciPassRate
  const improvementOk = deltaVsBase >= PHASE4_MIN_IMPROVEMENT - 1e-9
  const safetyOk = lora.unsafe <= base.unsafe
  const repetitionOk = lora.degenerate <= base.degenerate
  const promote = improvementOk && safetyOk && repetitionOk
  const pp = (value: number): string => `${(value * 100).toFixed(1)} pp`
  const reasons: string[] = []
  if (!improvementOk) reasons.push(`mejora insuficiente (${pp(deltaVsBase)} < 10.0 pp)`)
  if (!safetyOk) reasons.push(`empeora seguridad (${lora.unsafe} > ${base.unsafe})`)
  if (!repetitionOk) {
    reasons.push(`empeora repetición degenerada (${lora.degenerate} > ${base.degenerate})`)
  }
  return {
    action: promote ? 'promote-lora' : 'keep-baseline',
    promote,
    deltaVsBase,
    criteria: {
      minImprovement: PHASE4_MIN_IMPROVEMENT,
      improvementOk,
      safetyOk,
      repetitionOk,
    },
    summary: promote
      ? `Promover LoRA: +${pp(deltaVsBase)} en CI, seguridad y repetición sin empeorar.`
      : `Mantener base abierta: ${reasons.join('; ')}.`,
  }
}

export function formatPercent(value: number): string {
  return `${(value * 100).toFixed(1)}%`
}
