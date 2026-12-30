/**
 * Dataset ReAct/CoT para el generador de tests del piloto (FASE 6, continuación).
 *
 * No ejecuta código, no llama a la red y no toca la BD: recibe las trazas, sus
 * evaluaciones y los tests reales del historial (`gold`), y devuelve ejemplos de
 * chat. Lo importante aquí es la SEÑAL: cada ejemplo lleva el razonamiento que
 * llevó a aceptar o rechazar una propuesta, no solo el código final.
 *
 * El split es por GRUPO (`meta.commit`, `meta.ref` o el conjunto de archivos de
 * producción), no por ejemplo. El dataset v2 usa tres conjuntos: `train`,
 * `valid` (early stopping) y `test` (reservado, nunca se entrena con él).
 *
 * Todo vuelve a pasar por `scrubText` antes de escribirse: el dataset es local,
 * vive en `data/lora/` (ignorado) y NUNCA debe subirse a Hugging Face.
 */

import { isTestPath } from './git-history'
import { scrubText, type ScrubKind } from './scrub'
import { sliceWindow } from './truncate'
import type { PilotEvalRecord, PilotTrace } from './pilot-traces'

export type TestgenVerdict = 'ci-passed' | 'ci-failed'
export type TestgenSplit = 'train' | 'valid' | 'test'
export type TestgenSource = 'gold' | 'pilot'
export type TestgenRole = 'system' | 'user' | 'assistant'

export interface TestgenMessage {
  role: TestgenRole
  content: string
}

export interface TestgenExample {
  id: string
  group: string
  source: TestgenSource
  split: TestgenSplit
  verdict: TestgenVerdict
  score: number
  messages: TestgenMessage[]
  meta?: Record<string, unknown>
}

export interface TestgenBaseline {
  task: 'test-generation'
  passed: number
  failed: number
  total: number
  rate: number
}

export interface TestgenReport {
  traces: number
  testGenerationTraces: number
  withoutEval: number
  wrongTask: number
  wrongVerdict: number
  duplicates: number
  goldInvalid: number
  examples: number
  train: number
  valid: number
  test: number
  groups: number
  groupsBySplit: Record<TestgenSplit, number>
  bySource: Record<TestgenSource, number>
  heldOutPercent: number
  testPercent: number
  forcedHeldOut: boolean
  byVerdict: Record<TestgenVerdict, number>
  redactions: number
  byKind: Partial<Record<ScrubKind, number>>
  baseline: TestgenBaseline
}

export interface TestgenOptions {
  tracesPath: string
  evalsPath: string
  goldPath: string
  outDir: string
  heldOutPercent: number
  testPercent: number
  patience: number
  minDelta: number
  maxPromptChars: number
  maxOutputChars: number
  dryRun: boolean
  v2: boolean
}

export interface TestgenResult {
  examples: TestgenExample[]
  report: TestgenReport
  manifest: Record<string, unknown>
}

/** Compuerta B del plan: sin esto no se reabre Fase 6 ni se gasta GPU. */
export const GATE_B = {
  examples: 300,
  passed: 100,
  validPlusTest: 75,
  groups: 30,
} as const

export const TESTGEN_SYSTEM = [
  'Eres ARIA, un asistente para programadores. Propones UN test unitario nuevo con Vitest.',
  'Razonas en voz alta antes de responder y usas exactamente este formato:',
  'Pensamiento: ...',
  'Acción: ...',
  'Observación: ...',
  '(repite los pasos que hagan falta y termina con "Respuesta:")',
  'Respuesta:',
  'ARCHIVO: tests/unit/piloto-generado-<nombre>.test.ts',
  '```ts',
  '...código del test...',
  '```',
  'Reglas: el path debe ser nuevo; sin red, sin BD real y sin secretos.',
  'Usa solo símbolos que aparezcan en el diff. Si el diff está truncado, no inventes firmas.',
  'Si una propuesta anterior falló, explica la corrección y no la repitas.',
].join('\n')

const DEFAULTS: TestgenOptions = {
  tracesPath: 'data/traces/pilot.jsonl',
  evalsPath: 'data/traces/eval.jsonl',
  goldPath: 'data/lora/testgen-v2/gold.jsonl',
  outDir: 'data/lora/testgen-react',
  heldOutPercent: 20,
  testPercent: 15,
  patience: 2,
  minDelta: 0.001,
  maxPromptChars: 6_000,
  maxOutputChars: 8_000,
  dryRun: false,
  v2: false,
}

/** FNV-1a de 32 bits: estable entre ejecuciones, sin randomness. */
export function hash32(value: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash >>> 0
}

/** Porcentaje estable de una clave. Determinista y sin dependencias. */
export function bucketFor(value: string): number {
  return hash32(value) % 100
}

/**
 * Grupo canónico: commit completo > ref corta > archivos de producción > traza.
 * Preferir `meta.commit` hace que una traza del batch y un ejemplo `gold` del
 * mismo commit caigan siempre en el mismo split.
 */
export function groupOf(trace: PilotTrace): string {
  const commit = trace.meta?.commit
  if (typeof commit === 'string' && /^[0-9a-f]{7,40}$/i.test(commit.trim())) {
    return `commit:${commit.trim().toLowerCase()}`
  }
  const ref = trace.meta?.ref
  if (typeof ref === 'string' && ref.trim()) return `ref:${ref.trim()}`
  const files = trace.meta?.changedFiles
  if (Array.isArray(files) && files.length > 0) {
    const key = files
      .filter((file): file is string => typeof file === 'string')
      .map((file) => file.replace(/\\/g, '/'))
      .filter((file) => !isTestPath(file))
      .sort()
      .join('|')
    if (key) return `files:${hash32(key).toString(16)}`
  }
  return `trace:${trace.id}`
}

function arg(argv: string[], name: string): string | true | undefined {
  const flag = `--${name}`
  const i = argv.indexOf(flag)
  if (i === -1) {
    const prefixed = argv.find((item) => item.startsWith(`${flag}=`))
    return prefixed ? prefixed.slice(flag.length + 1) : undefined
  }
  const next = argv[i + 1]
  if (!next || next.startsWith('--')) return true
  return next
}

function has(argv: string[], name: string): boolean {
  return argv.includes(`--${name}`) || argv.some((item) => item.startsWith(`--${name}=`))
}

function numberOption(argv: string[], name: string, fallback: number): number {
  const value = arg(argv, name)
  if (typeof value !== 'string') return fallback
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

function stringOption(argv: string[], name: string, fallback: string): string {
  const value = arg(argv, name)
  return typeof value === 'string' && value.trim() ? value : fallback
}

/** Parse de banderas del CLI. La lógica de negocio no depende de `process.argv`. */
export function parseOptions(argv: string[], overrides: Partial<TestgenOptions> = {}): TestgenOptions {
  const options: TestgenOptions = {
    ...DEFAULTS,
    tracesPath: stringOption(argv, 'traces', DEFAULTS.tracesPath),
    evalsPath: stringOption(argv, 'evals', DEFAULTS.evalsPath),
    goldPath: stringOption(argv, 'gold', DEFAULTS.goldPath),
    outDir: stringOption(argv, 'out', DEFAULTS.outDir),
    heldOutPercent: numberOption(argv, 'held-out', DEFAULTS.heldOutPercent),
    testPercent: numberOption(argv, 'test-percent', DEFAULTS.testPercent),
    patience: numberOption(argv, 'patience', DEFAULTS.patience),
    minDelta: numberOption(argv, 'min-delta', DEFAULTS.minDelta),
    maxPromptChars: numberOption(argv, 'max-prompt-chars', DEFAULTS.maxPromptChars),
    maxOutputChars: numberOption(argv, 'max-output-chars', DEFAULTS.maxOutputChars),
    dryRun: has(argv, 'dry') || has(argv, 'dry-run'),
    v2: has(argv, 'v2'),
    ...overrides,
  }

  // v2 tiene su propio directorio para no pisar el smoke test v1 de 16 ejemplos.
  if (overrides.outDir === undefined && !has(argv, 'out')) {
    options.outDir = options.v2 ? 'data/lora/testgen-v2' : DEFAULTS.outDir
  }

  if (options.heldOutPercent < 0 || options.heldOutPercent > 100) {
    throw new Error('--held-out debe estar entre 0 y 100')
  }
  if (options.testPercent < 0 || options.testPercent > 100) {
    throw new Error('--test-percent debe estar entre 0 y 100')
  }
  if (
    (options.v2 || has(argv, 'test-percent')) &&
    options.heldOutPercent + options.testPercent > 100
  ) {
    throw new Error('--held-out + --test-percent no puede superar 100')
  }
  if (!Number.isInteger(options.patience) || options.patience < 1) {
    throw new Error('--patience debe ser un entero >= 1')
  }
  if (options.minDelta < 0) throw new Error('--min-delta no puede ser negativo')
  if (options.maxPromptChars < 200 || options.maxOutputChars < 200) {
    throw new Error('los límites de chars deben ser >= 200')
  }
  return options
}

interface Cleaned {
  text: string
  redactions: number
  byKind: Partial<Record<ScrubKind, number>>
}

/**
 * Limpia sin destruir el formato: los diffs y los bloques de código necesitan
 * sus saltos de línea. Solo normaliza CRLF, quita espacios finales y recorta
 * secuencias de más de dos saltos.
 */
function clean(input: string): Cleaned {
  const result = scrubText(input)
  const text = result.text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return { text, redactions: result.redactions, byKind: result.byKind }
}

function clip(input: string, max: number): string {
  return input.length <= max ? input : `${input.slice(0, Math.max(0, max - 1))}…`
}

function addClean(report: TestgenReport, cleaned: Cleaned): void {
  report.redactions += cleaned.redactions
  for (const [kind, count] of Object.entries(cleaned.byKind)) {
    const key = kind as ScrubKind
    report.byKind[key] = (report.byKind[key] ?? 0) + (count ?? 0)
  }
}

/** Última evaluación de cada traza: el archivo JSONL puede tener reevaluaciones. */
export function latestEvaluations(evals: PilotEvalRecord[]): Map<string, PilotEvalRecord> {
  const latest = new Map<string, PilotEvalRecord>()
  for (const record of evals) {
    const previous = latest.get(record.traceId)
    if (!previous || record.ts >= previous.ts) latest.set(record.traceId, record)
  }
  return latest
}

/**
 * Línea base del generador sobre el mismo protocolo del dataset: última
 * evaluación de cada traza `test-generation` con veredicto real.
 */
export function computeTestgenBaseline(
  traces: PilotTrace[],
  evals: PilotEvalRecord[],
): TestgenBaseline {
  const latest = latestEvaluations(evals)
  let passed = 0
  let failed = 0

  for (const trace of traces) {
    if (trace.task !== 'test-generation') continue
    const evaluation = latest.get(trace.id)
    if (!evaluation) continue
    if (evaluation.verdict === 'ci-passed') passed++
    else if (evaluation.verdict === 'ci-failed') failed++
  }

  const total = passed + failed
  return {
    task: 'test-generation',
    passed,
    failed,
    total,
    rate: total === 0 ? 0 : passed / total,
  }
}

function changedBases(trace: PilotTrace): string[] {
  const value = trace.meta?.changedFiles
  if (!Array.isArray(value)) return []
  return value
    .filter((file): file is string => typeof file === 'string')
    .map((file) => file.split('/').pop() ?? file)
    .filter(Boolean)
    .slice(0, 6)
}

/** Nombre inventado que hizo fallar vitest, si el log lo dice explícitamente. */
export function inventedSymbol(details: string | null): string | null {
  if (!details) return null
  const match = details.match(/\b([A-Za-z_$][\w$]*)\s+is not a function/i)
  return match?.[1] ?? null
}

function assistantContent(trace: PilotTrace, evaluation: PilotEvalRecord, maxOutputChars: number): Cleaned {
  const reasons = evaluation.reasons.map((reason) => clean(reason).text).filter(Boolean)
  const reasonsText = reasons.slice(0, 4).map((reason) => clip(reason, 180)).join('; ')
  const rawDetails = clean(clip(evaluation.details ?? '', 320)).text
  // El log de vitest se convierte en corrección, no en código que el modelo pueda copiar.
  const details = rawDetails.replace(
    /\b([A-Za-z_$][\w$]*)\s+is not a function/gi,
    (_match, name: string) => `${name} no existe en el cambio`,
  )
  const files = changedBases(trace).join(', ') || 'los archivos del cambio'
  const rawOutput = sliceWindow(trace.output, 0, maxOutputChars).content
  const output = clean(rawOutput).text
  const invented = inventedSymbol(evaluation.details)

  const lines =
    evaluation.verdict === 'ci-passed'
      ? [
          `Pensamiento: El diff toca ${files}. Voy a comprobar que la propuesta use símbolos reales y no dependa de red, BD ni secretos.`,
          'Acción: buscar en el diff el símbolo probado y validar que el path del test sea nuevo.',
          `Observación: la evaluación dio ci-passed (${evaluation.score}/5): ${reasonsText}.`,
          'Pensamiento: la propuesta referencia el cambio y cumple la rúbrica; la conservo.',
          'Acción: entregar el test en el formato exacto exigido.',
          'Observación: bloque cerrado y path dentro de tests/unit/.',
          'Respuesta:',
          output,
        ]
      : [
          `Pensamiento: La evaluación dio ci-failed (${evaluation.score}/5); no entrego la propuesta original tal cual.`,
          'Acción: contrastar cada razón con el diff y con la rúbrica del generador.',
          `Observación: ${reasonsText}${details ? ` La ejecución añadió: ${details}` : ''}`,
          `Pensamiento: el fallo principal es ${reasons[0] ?? 'no verificable'}. Repetir el código reforzaría el error.`,
          'Acción: reescribir el test con path nuevo en tests/unit/, Vitest, sin red/BD/secretos y solo símbolos presentes en el diff.',
          invented
            ? `Observación: ${invented} no existe en el cambio; no se importa. Si el diff está truncado, se reduce la aserción al comportamiento visible.`
            : 'Observación: corrección lista; no se inventan firmas aunque el diff esté truncado.',
          'Respuesta:',
          'No entrego la propuesta original. Aplico la corrección anterior antes de generar código.',
        ]

  const full = lines.join('\n')
  const cleaned = clean(full)
  return { ...cleaned, text: clip(cleaned.text, maxOutputChars) }
}

function emptyReport(traces: number, options: TestgenOptions): TestgenReport {
  return {
    traces,
    testGenerationTraces: 0,
    withoutEval: 0,
    wrongTask: 0,
    wrongVerdict: 0,
    duplicates: 0,
    goldInvalid: 0,
    examples: 0,
    train: 0,
    valid: 0,
    test: 0,
    groups: 0,
    groupsBySplit: { train: 0, valid: 0, test: 0 },
    bySource: { gold: 0, pilot: 0 },
    heldOutPercent: options.heldOutPercent,
    testPercent: options.testPercent,
    forcedHeldOut: false,
    byVerdict: { 'ci-passed': 0, 'ci-failed': 0 },
    redactions: 0,
    byKind: {},
    baseline: { task: 'test-generation', passed: 0, failed: 0, total: 0, rate: 0 },
  }
}

function finalizeReport(report: TestgenReport, examples: TestgenExample[]): void {
  report.examples = examples.length
  report.train = examples.filter((example) => example.split === 'train').length
  report.valid = examples.filter((example) => example.split === 'valid').length
  report.test = examples.filter((example) => example.split === 'test').length
  report.groups = new Set(examples.map((example) => example.group)).size
  report.groupsBySplit = { train: 0, valid: 0, test: 0 }
  for (const split of ['train', 'valid', 'test'] as const) {
    report.groupsBySplit[split] = new Set(
      examples.filter((example) => example.split === split).map((example) => example.group),
    ).size
  }
  report.bySource = { gold: 0, pilot: 0 }
  report.byVerdict = { 'ci-passed': 0, 'ci-failed': 0 }
  for (const example of examples) {
    report.bySource[example.source]++
    report.byVerdict[example.verdict]++
  }
}

/** Convierte trazas evaluadas en ejemplos `pilot`; no asigna split todavía. */
function collectPilotExamples(
  traces: PilotTrace[],
  evals: PilotEvalRecord[],
  options: TestgenOptions,
  report: TestgenReport,
): TestgenExample[] {
  const latest = latestEvaluations(evals)
  const seen = new Set<string>()
  const examples: TestgenExample[] = []

  for (const trace of traces) {
    if (trace.task !== 'test-generation') {
      report.wrongTask++
      continue
    }
    report.testGenerationTraces++
    const evaluation = latest.get(trace.id)
    if (!evaluation) {
      report.withoutEval++
      continue
    }
    if (evaluation.verdict !== 'ci-passed' && evaluation.verdict !== 'ci-failed') {
      report.wrongVerdict++
      continue
    }
    if (seen.has(trace.id)) {
      report.duplicates++
      continue
    }
    seen.add(trace.id)

    const prompt = clean(sliceWindow(trace.prompt, 0, options.maxPromptChars).content)
    const answer = assistantContent(trace, evaluation, options.maxOutputChars)
    addClean(report, prompt)
    addClean(report, answer)

    examples.push({
      id: `testgen-${hash32(trace.id).toString(16)}`,
      group: groupOf(trace),
      source: 'pilot',
      split: 'train',
      verdict: evaluation.verdict,
      score: evaluation.score,
      messages: [
        { role: 'system', content: TESTGEN_SYSTEM },
        { role: 'user', content: clip(prompt.text, options.maxPromptChars) },
        { role: 'assistant', content: answer.text },
      ],
      meta: trace.meta,
    })
  }

  examples.sort((a, b) => a.group.localeCompare(b.group) || a.id.localeCompare(b.id))
  return examples
}

/** Normaliza y re-anonimiza los ejemplos `gold` que vienen del recolector. */
function normalizeGoldExamples(
  gold: TestgenExample[],
  options: TestgenOptions,
  report: TestgenReport,
): TestgenExample[] {
  const seen = new Set<string>()
  const examples: TestgenExample[] = []

  for (const example of gold) {
    if (example.source !== 'gold' || example.verdict !== 'ci-passed') {
      report.goldInvalid++
      continue
    }
    if (!example.id || !example.group || seen.has(example.id)) {
      report.duplicates++
      continue
    }
    seen.add(example.id)

    const messages = example.messages.map((message) => {
      const cleaned = clean(message.content)
      addClean(report, cleaned)
      const max = message.role === 'assistant' ? options.maxOutputChars : options.maxPromptChars
      return { role: message.role, content: clip(cleaned.text, max) }
    })

    examples.push({ ...example, source: 'gold', split: 'train', messages })
  }

  return examples
}

/**
 * Si una traza vieja solo tiene `ref` corta y hay un `gold` del mismo commit,
 * ambas fuentes comparten grupo. Sin esto, el mismo commit podría caer en
 * `train` y `test` y filtrar el set reservado.
 */
function unifyGroups(pilot: TestgenExample[], gold: TestgenExample[]): void {
  const shortToGroup = new Map<string, string>()
  const ambiguous = new Set<string>()

  for (const example of gold) {
    const short = example.meta?.shortCommit
    if (typeof short !== 'string' || !short.trim()) continue
    const key = short.trim().toLowerCase()
    const existing = shortToGroup.get(key)
    if (existing && existing !== example.group) ambiguous.add(key)
    else shortToGroup.set(key, example.group)
  }

  for (const key of ambiguous) shortToGroup.delete(key)

  for (const example of pilot) {
    if (!example.group.startsWith('ref:')) continue
    const target = shortToGroup.get(example.group.slice(4).toLowerCase())
    if (target) example.group = target
  }
}

export interface SplitAssignmentInput {
  groups: string[]
  sizes: Map<string, number>
  /** Estratos por grupo, p. ej. `pilot:ci-passed` o `gold:ci-passed`. */
  strata: Map<string, Set<string>>
  heldOutPercent: number
  testPercent: number
}

export interface SplitAssignment {
  byGroup: Map<string, TestgenSplit>
  forced: boolean
}

/**
 * Split determinista de tres vías por grupo. Fuerza al menos un grupo en
 * `valid` y `test` cuando hay suficientes, y cubre los veredictos en `valid`
 * (early stopping) y `test` si queda algún grupo de `train` disponible.
 */
export function assignThreeWaySplits(input: SplitAssignmentInput): SplitAssignment {
  const sorted = [...input.groups].sort(
    (a, b) => bucketFor(a) - bucketFor(b) || a.localeCompare(b),
  )
  const byGroup = new Map<string, TestgenSplit>()
  const testCut = input.testPercent
  const validCut = input.testPercent + input.heldOutPercent

  for (const group of sorted) {
    const bucket = bucketFor(group)
    byGroup.set(group, bucket < testCut ? 'test' : bucket < validCut ? 'valid' : 'train')
  }

  let forced = false
  const count = (split: TestgenSplit): number =>
    [...byGroup.values()].filter((value) => value === split).length

  const desiredTest =
    input.testPercent > 0 ? Math.max(1, Math.ceil((sorted.length * input.testPercent) / 100)) : 0
  const desiredValid =
    input.heldOutPercent > 0
      ? Math.max(1, Math.ceil((sorted.length * input.heldOutPercent) / 100))
      : 0
  // Si sobra algún grupo, `train` nunca debe quedar vacío por un ajuste forzado.
  const minTrain = sorted.length > desiredTest + desiredValid ? 1 : 0
  const minimumFor = (split: TestgenSplit): number =>
    split === 'test' ? desiredTest : split === 'valid' ? desiredValid : minTrain

  const pick = (source: TestgenSplit, predicate?: (group: string) => boolean): string | undefined =>
    sorted
      .filter(
        (group) =>
          byGroup.get(group) === source && (!predicate || predicate(group)),
      )
      .sort(
        (a, b) =>
          (input.sizes.get(a) ?? 0) - (input.sizes.get(b) ?? 0) ||
          bucketFor(a) - bucketFor(b) ||
          a.localeCompare(b),
      )[0]

  const moveTo = (
    split: TestgenSplit,
    predicate?: (group: string) => boolean,
    allowFallback = true,
  ): boolean => {
    if (split === 'test' && desiredTest === 0) return false
    if (split === 'valid' && desiredValid === 0) return false
    const sources: TestgenSplit[] =
      split === 'test'
        ? allowFallback
          ? ['train', 'valid']
          : ['train']
        : allowFallback
          ? ['train', 'test']
          : ['train']

    for (const source of sources) {
      const inSource = sorted.filter((group) => byGroup.get(group) === source)
      if (inSource.length <= minimumFor(source)) continue
      const candidate = pick(source, predicate)
      if (!candidate) continue
      byGroup.set(candidate, split)
      forced = true
      return true
    }
    return false
  }

  while (count('test') < desiredTest && moveTo('test')) {
    // Forzar el tamaño mínimo del set reservado.
  }
  while (count('valid') < desiredValid && moveTo('valid')) {
    // Forzar el tamaño mínimo de validación.
  }

  const allVerdicts = new Set<string>()
  for (const strata of input.strata.values()) {
    for (const stratum of strata) {
      const verdict = stratum.split(':').pop()
      if (verdict) allVerdicts.add(verdict)
    }
  }

  const verdictsIn = (split: TestgenSplit): Set<string> => {
    const verdicts = new Set<string>()
    for (const [group, assigned] of byGroup) {
      if (assigned !== split) continue
      for (const stratum of input.strata.get(group) ?? []) {
        const verdict = stratum.split(':').pop()
        if (verdict) verdicts.add(verdict)
      }
    }
    return verdicts
  }

  const hasVerdict = (group: string, verdict: string): boolean =>
    [...(input.strata.get(group) ?? [])].some((stratum) => stratum.endsWith(`:${verdict}`))

  // `valid` es el que usa early stopping: ahí sí o sí deben estar los veredictos.
  if (desiredValid > 0) {
    for (const verdict of allVerdicts) {
      if (verdictsIn('valid').has(verdict)) continue
      moveTo('valid', (group) => hasVerdict(group, verdict))
    }
  }

  // `test` también conviene que cubra ambos veredictos, pero sin vaciar train.
  if (desiredTest > 0) {
    for (const verdict of allVerdicts) {
      if (verdictsIn('test').has(verdict)) continue
      moveTo('test', (group) => hasVerdict(group, verdict), false)
    }
  }

  return { byGroup, forced }
}

/**
 * Dataset v1 (solo piloto, dos splits). Se mantiene para el smoke test de
 * regresión de los 16 ejemplos y para no romper `pilot:dataset`.
 */
export function buildTestgenDataset(
  traces: PilotTrace[],
  evals: PilotEvalRecord[],
  options: TestgenOptions = parseOptions([]),
): TestgenResult {
  const report = emptyReport(traces.length, options)
  report.testPercent = 0
  const examples = collectPilotExamples(traces, evals, options, report)

  const groups = [...new Set(examples.map((example) => example.group))]
  const groupVerdicts = new Map<string, Set<TestgenVerdict>>()
  const groupSizes = new Map<string, number>()
  for (const example of examples) {
    const verdicts = groupVerdicts.get(example.group) ?? new Set<TestgenVerdict>()
    verdicts.add(example.verdict)
    groupVerdicts.set(example.group, verdicts)
    groupSizes.set(example.group, (groupSizes.get(example.group) ?? 0) + 1)
  }

  const sortedGroups = [...groups].sort(
    (a, b) => bucketFor(a) - bucketFor(b) || a.localeCompare(b),
  )
  const desiredGroups =
    options.heldOutPercent === 0
      ? 0
      : Math.max(1, Math.ceil((groups.length * options.heldOutPercent) / 100))
  const verdictKinds = [...new Set(examples.map((example) => example.verdict))]
  const heldOut = new Set(
    options.heldOutPercent === 100
      ? sortedGroups
      : sortedGroups.filter((group) => bucketFor(group) < options.heldOutPercent),
  )
  const initialHeldOut = new Set(heldOut)

  if (options.heldOutPercent > 0) {
    for (const group of sortedGroups) {
      if (heldOut.size >= desiredGroups) break
      heldOut.add(group)
    }

    const coveredVerdicts = (): Set<TestgenVerdict> => {
      const covered = new Set<TestgenVerdict>()
      for (const group of heldOut) {
        for (const verdict of groupVerdicts.get(group) ?? []) covered.add(verdict)
      }
      return covered
    }
    const cap = Math.min(groups.length, Math.max(desiredGroups, verdictKinds.length))
    while (coveredVerdicts().size < verdictKinds.length && heldOut.size < cap) {
      const missing = verdictKinds.filter((verdict) => !coveredVerdicts().has(verdict))
      const candidate = sortedGroups
        .filter(
          (group) =>
            !heldOut.has(group) &&
            [...(groupVerdicts.get(group) ?? [])].some((verdict) => missing.includes(verdict)),
        )
        .sort(
          (a, b) =>
            (groupSizes.get(a) ?? 0) - (groupSizes.get(b) ?? 0) ||
            bucketFor(a) - bucketFor(b) ||
            a.localeCompare(b),
        )[0]
      if (!candidate) break
      heldOut.add(candidate)
    }
  }

  for (const example of examples) {
    example.split = heldOut.has(example.group) ? 'valid' : 'train'
  }
  report.forcedHeldOut = heldOut.size !== initialHeldOut.size

  finalizeReport(report, examples)
  report.baseline = computeTestgenBaseline(traces, evals)

  return {
    examples,
    report,
    manifest: {
      version: 1,
      source: { traces: options.tracesPath, evals: options.evalsPath },
      format: 'chat',
      split: {
        strategy: 'group-hash',
        groupField: 'meta.commit|meta.ref',
        heldOutPercent: options.heldOutPercent,
      },
      earlyStopping: {
        monitor: 'valid_loss',
        mode: 'min',
        patience: options.patience,
        minDelta: options.minDelta,
      },
      privacy: {
        scrubbed: true,
        publicUploadForbidden: true,
      },
      baseline: report.baseline,
      report,
      examples: examples.map(({ id, group, source, split, verdict, score }) => ({
        id,
        group,
        source,
        split,
        verdict,
        score,
      })),
    },
  }
}

export interface TestgenV2Input {
  gold?: TestgenExample[]
  traces: PilotTrace[]
  evals: PilotEvalRecord[]
  options?: TestgenOptions
}

/**
 * Dataset v2: `gold` + trazas del piloto evaluadas, split de tres vías y
 * manifest con línea base, compuerta B y auditoría.
 */
export function buildTestgenV2Dataset(input: TestgenV2Input): TestgenResult {
  const options = input.options ?? parseOptions([])
  const report = emptyReport(input.traces.length, options)
  const pilot = collectPilotExamples(input.traces, input.evals, options, report)
  const gold = normalizeGoldExamples(input.gold ?? [], options, report)
  unifyGroups(pilot, gold)

  const examples = [...pilot, ...gold].sort(
    (a, b) => a.group.localeCompare(b.group) || a.id.localeCompare(b.id),
  )

  const sizes = new Map<string, number>()
  const strata = new Map<string, Set<string>>()
  for (const example of examples) {
    sizes.set(example.group, (sizes.get(example.group) ?? 0) + 1)
    const set = strata.get(example.group) ?? new Set<string>()
    set.add(`${example.source}:${example.verdict}`)
    strata.set(example.group, set)
  }

  const assignment = assignThreeWaySplits({
    groups: [...sizes.keys()],
    sizes,
    strata,
    heldOutPercent: options.heldOutPercent,
    testPercent: options.testPercent,
  })
  for (const example of examples) {
    example.split = assignment.byGroup.get(example.group) ?? 'train'
  }
  report.forcedHeldOut = assignment.forced

  finalizeReport(report, examples)
  report.baseline = computeTestgenBaseline(input.traces, input.evals)

  const audit = auditTestgenExamples(examples, {
    requireTestSplit: options.testPercent > 0,
  })
  const gate = gateProgress(report, audit)
  const last = lastProcessed(input.traces, gold)

  return {
    examples,
    report,
    manifest: {
      version: 2,
      source: {
        gold: options.goldPath,
        traces: options.tracesPath,
        evals: options.evalsPath,
      },
      format: 'chat',
      split: {
        strategy: 'group-hash-3way',
        groupField: 'meta.commit|meta.ref|production-files',
        heldOutPercent: options.heldOutPercent,
        testPercent: options.testPercent,
        testReserved: true,
      },
      earlyStopping: {
        monitor: 'valid_loss',
        mode: 'min',
        patience: options.patience,
        minDelta: options.minDelta,
      },
      privacy: {
        scrubbed: true,
        publicUploadForbidden: true,
      },
      baseline: report.baseline,
      gate,
      lastProcessed: last,
      audit,
      report,
      examples: examples.map(({ id, group, source, split, verdict, score }) => ({
        id,
        group,
        source,
        split,
        verdict,
        score,
      })),
    },
  }
}

/** JSONL de entrenamiento: solo `messages`, como el resto de datasets del repo. */
export function serializeTestgenJsonl(examples: TestgenExample[]): string {
  return examples.map((example) => `${JSON.stringify({ messages: example.messages })}\n`).join('')
}

/** JSONL completo (con grupo, fuente y veredicto) para auditar `gold.jsonl`. */
export function serializeTestgenRecords(examples: TestgenExample[]): string {
  return examples.map((example) => `${JSON.stringify(example)}\n`).join('')
}

/** Parse tolerante a líneas vacías; cualquier línea rota se reporta con su número. */
export function parseJsonl<T>(contents: string, source: string): T[] {
  return contents
    .split(/\r?\n/)
    .map((line, index) => ({ line: line.trim(), number: index + 1 }))
    .filter(({ line }) => Boolean(line))
    .map(({ line, number }) => {
      try {
        return JSON.parse(line) as T
      } catch {
        throw new Error(`${source}:${number} no es JSON válido`)
      }
    })
}

export type TestgenAuditCode =
  | 'empty-dataset'
  | 'empty-answer'
  | 'group-leak'
  | 'missing-verdict-in-valid'
  | 'unscrubbed-secret'
  | 'known-bad-symbol'
  | 'invalid-test-path'
  | 'duplicate-id'
  | 'unverified-gold'
  | 'gold-not-passed'
  | 'empty-test-split'

export interface TestgenAuditOptions {
  requireTestSplit?: boolean
}

/** Quita literales de texto para no confundir un fixture con una llamada real. */
function stripStringLiterals(text: string): string {
  return text.replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, '""')
}

/**
 * Puerta de calidad del dataset. Se ejecuta en el CLI y en los tests para que un
 * cambio futuro no reintroduzca fugas entre splits, secretos ni el fallo de #19.
 */
export function auditTestgenExamples(
  examples: TestgenExample[],
  options: TestgenAuditOptions = {},
): TestgenAuditCode[] {
  const issues = new Set<TestgenAuditCode>()
  if (examples.length === 0) {
    issues.add('empty-dataset')
    return [...issues]
  }

  const byGroup = new Map<string, Set<TestgenSplit>>()
  const allVerdicts = new Set<TestgenVerdict>()
  const validVerdicts = new Set<TestgenVerdict>()
  const ids = new Set<string>()

  for (const example of examples) {
    if (ids.has(example.id)) issues.add('duplicate-id')
    ids.add(example.id)

    const splits = byGroup.get(example.group) ?? new Set<TestgenSplit>()
    splits.add(example.split)
    byGroup.set(example.group, splits)
    allVerdicts.add(example.verdict)
    if (example.split === 'valid') validVerdicts.add(example.verdict)

    if (example.source === 'gold') {
      if (example.verdict !== 'ci-passed') issues.add('gold-not-passed')
      if (example.meta?.verified !== true) issues.add('unverified-gold')
    }

    const answer = example.messages.find((message) => message.role === 'assistant')?.content ?? ''
    if (!answer.trim()) issues.add('empty-answer')
    // `scrubText` es idempotente en el texto: volver a aplicarlo a una ruta ya
    // anonimizada cuenta una redacción pero no cambia nada. Solo nos interesa
    // que el contenido *cambie*, porque eso significa que había dato sin limpiar.
    for (const message of example.messages) {
      if (message.role === 'system') continue
      if (scrubText(message.content).text !== message.content) issues.add('unscrubbed-secret')
    }
    if (/\bevaluatePilot\s*\(/.test(stripStringLiterals(answer))) {
      issues.add('known-bad-symbol')
    }

    const path = answer.match(/ARCHIVO:\s*(\S+\.test\.ts)/)?.[1]
    if (path && (!path.startsWith('tests/unit/') || path.includes('..'))) {
      issues.add('invalid-test-path')
    }
  }

  if ([...byGroup.values()].some((splits) => splits.size > 1)) issues.add('group-leak')
  if (
    examples.some((example) => example.split === 'valid') &&
    allVerdicts.size > 1 &&
    validVerdicts.size < allVerdicts.size
  ) {
    issues.add('missing-verdict-in-valid')
  }
  if (options.requireTestSplit && !examples.some((example) => example.split === 'test')) {
    issues.add('empty-test-split')
  }

  return [...issues].sort()
}

export interface GateCheck {
  current: number
  required: number
  ok: boolean
}

export interface GateProgress {
  ready: boolean
  examples: GateCheck
  passed: GateCheck
  validPlusTest: GateCheck
  groups: GateCheck
  audit: GateCheck
  issues: TestgenAuditCode[]
}

/** Progreso contra la compuerta B; el manifest y `pilot:status` lo comparten. */
export function gateProgress(report: TestgenReport, audit: TestgenAuditCode[]): GateProgress {
  const examples: GateCheck = {
    current: report.examples,
    required: GATE_B.examples,
    ok: report.examples >= GATE_B.examples,
  }
  const passed: GateCheck = {
    current: report.byVerdict['ci-passed'],
    required: GATE_B.passed,
    ok: report.byVerdict['ci-passed'] >= GATE_B.passed,
  }
  const validPlusTest: GateCheck = {
    current: report.valid + report.test,
    required: GATE_B.validPlusTest,
    ok: report.valid + report.test >= GATE_B.validPlusTest,
  }
  const groups: GateCheck = {
    current: report.groups,
    required: GATE_B.groups,
    ok: report.groups >= GATE_B.groups,
  }
  const auditCheck: GateCheck = {
    current: audit.length,
    required: 0,
    ok: audit.length === 0,
  }

  return {
    ready: examples.ok && passed.ok && validPlusTest.ok && groups.ok && auditCheck.ok,
    examples,
    passed,
    validPlusTest,
    groups,
    audit: auditCheck,
    issues: audit,
  }
}

export interface LastProcessed {
  source: TestgenSource
  ref: string | null
  commit: string | null
  ts: string
}

/** Último commit procesado por cualquiera de las dos fuentes, para el reporte. */
export function lastProcessed(
  traces: PilotTrace[],
  gold: TestgenExample[],
): LastProcessed | null {
  let latest: LastProcessed | null = null
  let latestTime = Number.NEGATIVE_INFINITY

  const consider = (candidate: LastProcessed): void => {
    const time = Date.parse(candidate.ts)
    if (!Number.isFinite(time) || time <= latestTime) return
    latest = candidate
    latestTime = time
  }

  for (const trace of traces) {
    if (trace.task !== 'test-generation') continue
    consider({
      source: 'pilot',
      ref: typeof trace.meta?.ref === 'string' ? trace.meta.ref : null,
      commit: typeof trace.meta?.commit === 'string' ? trace.meta.commit : null,
      ts: trace.ts,
    })
  }

  for (const example of gold) {
    const commit = example.meta?.commit
    const date = example.meta?.commitDate
    if (typeof commit !== 'string' || typeof date !== 'string') continue
    consider({
      source: 'gold',
      ref: typeof example.meta?.shortCommit === 'string' ? example.meta.shortCommit : null,
      commit,
      ts: date,
    })
  }

  return latest
}
