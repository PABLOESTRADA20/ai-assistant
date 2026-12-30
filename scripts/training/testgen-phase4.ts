/**
 * Evaluación ciega de Fase 4 sobre los 38 ejemplos reservados de `test`.
 *
 *   npm run pilot:phase4                         # estado, sin red ni escritura
 *   npm run pilot:phase4 -- --prepare            # valida test y escribe cases.json
 *   npm run pilot:phase4 -- --groq --live        # genera propuestas Groq (reanudable)
 *   npm run pilot:phase4 -- --eval               # ejecuta Vitest real y agrega métricas
 *
 * La inferencia local de base y LoRA se hace aparte con el runner temporal de
 * `.tmp/` que lee `cases.json` y escribe `predictions/{base,lora}.jsonl`.
 * Nada de esto entrena: `test` solo se usa para evaluación y los resultados se
 * guardan en `data/lora/testgen-v2/phase4/` (ignorado por git).
 */

import dotenv from 'dotenv'
dotenv.config({ path: '.env.local' })

import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import { applyVitestResult, cleanLog, worktreeSlug } from '../../app/lib/pilot-eval'
import { completeChatDetailedWithGroq, type GroqChatMessage } from '../../app/lib/pilot-llm'
import { scrubText } from '../../app/lib/scrub'
import {
  PHASE4_ARMS,
  PHASE4_EXPECTED_CASES,
  PHASE4_EXPECTED_GROUPS,
  PHASE4_GROQ_MODEL,
  PHASE4_LOCAL_BASE_MODEL,
  PHASE4_LORA_VERSION,
  PHASE4_MAX_NEW_TOKENS,
  PHASE4_TEMPERATURE,
  PHASE4_TEST_SHA256,
  analyzePhase4Proposal,
  baseTargetOf,
  decidePhase4,
  formatPercent,
  matchPredictionsToCases,
  parsePhase4Predictions,
  planPhase4Worktrees,
  reconstructPhase4Cases,
  summarizeArm,
  type Phase4Arm,
  type Phase4ArmSummary,
  type Phase4BaseSource,
  type Phase4Case,
  type Phase4CaseResult,
  type Phase4Prediction,
} from '../../app/lib/testgen-phase4'
import { parseJsonl, type TestgenExample } from '../../app/lib/testgen-dataset'
import type { PilotEvalRecord, PilotTrace } from '../../app/lib/pilot-traces'
import { runVitest } from './lib/vitest'
import { addWorktree, git, projectPrefix, projectRoot, removeWorktree } from './lib/worktree'

interface CliOptions {
  dry: boolean
  prepare: boolean
  groq: boolean
  eval: boolean
  live: boolean
  model: string
  maxTokens: number
  temperature: number
  retries: number
  limit: number
  timeoutMs: number
  only: Phase4Arm[]
  outDir: string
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

function numberOption(argv: string[], name: string, fallback: number): number {
  const value = arg(argv, name)
  if (typeof value !== 'string') return fallback
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

function parseArm(value: string): Phase4Arm | null {
  return PHASE4_ARMS.find((arm) => arm === value.trim()) ?? null
}

function parseOnly(argv: string[]): Phase4Arm[] {
  const raw = arg(argv, 'only')
  if (typeof raw !== 'string' || !raw.trim()) return [...PHASE4_ARMS]
  const arms = raw.split(',').map(parseArm)
  if (arms.some((arm) => !arm)) {
    throw new Error(`--only inválido: usa ${PHASE4_ARMS.join(',')}`)
  }
  return [...new Set(arms as Phase4Arm[])]
}

export function parsePhase4Options(argv: string[]): CliOptions {
  const options: CliOptions = {
    dry: has(argv, 'dry') || has(argv, 'dry-run'),
    prepare: has(argv, 'prepare'),
    groq: has(argv, 'groq'),
    eval: has(argv, 'eval'),
    live: has(argv, 'live'),
    model: stringOption(argv, 'model', PHASE4_GROQ_MODEL),
    maxTokens: Math.floor(numberOption(argv, 'max-tokens', PHASE4_MAX_NEW_TOKENS)),
    temperature: numberOption(argv, 'temperature', PHASE4_TEMPERATURE),
    retries: Math.floor(numberOption(argv, 'retries', 4)),
    limit: Math.floor(numberOption(argv, 'limit', 0)),
    timeoutMs: Math.floor(numberOption(argv, 'timeout-ms', 60_000)),
    only: parseOnly(argv),
    outDir: stringOption(argv, 'out', 'data/lora/testgen-v2/phase4'),
  }
  if (!Number.isInteger(options.maxTokens) || options.maxTokens < 100) {
    throw new Error('--max-tokens debe ser un entero >= 100')
  }
  if (!Number.isFinite(options.temperature) || options.temperature < 0 || options.temperature > 2) {
    throw new Error('--temperature debe estar entre 0 y 2')
  }
  if (!Number.isInteger(options.retries) || options.retries < 0 || options.retries > 5) {
    throw new Error('--retries debe ser un entero entre 0 y 5')
  }
  if (!Number.isInteger(options.limit) || options.limit < 0) {
    throw new Error('--limit debe ser un entero >= 0 (0 = todos)')
  }
  if (!Number.isInteger(options.timeoutMs) || options.timeoutMs < 1_000) {
    throw new Error('--timeout-ms debe ser un entero >= 1000')
  }
  return options
}

const options = parsePhase4Options(process.argv.slice(2))
const DATA_DIR = resolve('data/lora/testgen-v2')
const OUT_DIR = resolve(options.outDir)
const PREDICTIONS_DIR = join(OUT_DIR, 'predictions')
const CASES_JSON = join(OUT_DIR, 'cases.json')
const REPORT_JSON = join(OUT_DIR, 'reporte.json')
const WORKTREES = resolve('.tmp/phase4-eval')
const PREFIX = projectPrefix()

function readJsonlFile<T>(path: string): T[] {
  return parseJsonl<T>(readFileSync(path, 'utf8'), path)
}

function scrub(text: string): string {
  return scrubText(text).text
}

interface LoadedCases {
  cases: Phase4Case[]
  sha256: string
}

function loadCases(): LoadedCases {
  const testPath = join(DATA_DIR, 'test.jsonl')
  if (!existsSync(testPath)) throw new Error(`No existe ${testPath}`)
  const diskTestJsonl = readFileSync(testPath, 'utf8')
  const sha256 = createHash('sha256').update(diskTestJsonl, 'utf8').digest('hex')
  const gold = readJsonlFile<TestgenExample>(join(DATA_DIR, 'gold.jsonl'))
  const traces = readJsonlFile<PilotTrace>(resolve('data/traces/pilot.jsonl'))
  const evals = readJsonlFile<PilotEvalRecord>(resolve('data/traces/eval.jsonl'))
  const result = reconstructPhase4Cases({ gold, traces, evals, diskTestJsonl })
  const errors = [...result.errors]
  if (sha256 !== PHASE4_TEST_SHA256) {
    errors.push(`SHA-256 de test.jsonl inesperado: ${sha256}`)
  }
  if (errors.length) {
    throw new Error(`Split test no verificable: ${errors.join('; ')}`)
  }
  return { cases: result.cases, sha256 }
}

interface ResolvedBase {
  commit: string
  source: Phase4BaseSource
  fallback: boolean
}

function resolveCommit(ref: string): string {
  const output = git(['rev-parse', '--verify', `${ref}^{commit}`]).trim()
  if (!/^[0-9a-f]{40}$/i.test(output)) {
    throw new Error(`No se pudo resolver el commit "${ref}"`)
  }
  return output.toLowerCase()
}

function resolveBases(cases: Phase4Case[]): Map<number, ResolvedBase> {
  const bases = new Map<number, ResolvedBase>()
  for (const item of cases) {
    const target = baseTargetOf(item)
    if (!target) throw new Error(`El caso ${item.id} no tiene commit base resoluble`)
    const commit =
      target.kind === 'head'
        ? resolveCommit('HEAD')
        : resolveCommit(target.value ?? '')
    bases.set(item.index, {
      commit,
      source: target.source,
      fallback: target.kind === 'head',
    })
  }
  return bases
}

function describeDataset(cases: Phase4Case[], bases: Map<number, ResolvedBase>, sha256: string): void {
  const groups = new Set(cases.map((item) => item.group)).size
  const gold = cases.filter((item) => item.source === 'gold').length
  const passed = cases.filter((item) => item.verdict === 'ci-passed').length
  const distinctCommits = new Set([...bases.values()].map((item) => item.commit)).size
  const legacyRefs = [...bases.values()].filter((item) => item.source === 'trace-ref').length
  const fallbacks = cases.filter((item) => bases.get(item.index)?.fallback)
  console.log(
    `Split test verificado: ${cases.length}/${PHASE4_EXPECTED_CASES} casos, ` +
      `${groups}/${PHASE4_EXPECTED_GROUPS} grupos, ${gold} gold / ${cases.length - gold} pilot, ` +
      `${passed} ci-passed / ${cases.length - passed} ci-failed.`,
  )
  console.log(`SHA-256 test.jsonl: ${sha256}`)
  console.log(
    `Commits base: ${distinctCommits} distintos; ${legacyRefs} ref(s) histórica(s) resuelta(s) con git; ` +
      `${fallbacks.length} caso(s) con fallback HEAD.`,
  )
  for (const item of fallbacks) {
    console.log(`  fallback HEAD: ${item.id} (${item.group})`)
  }
}

function predictionPath(arm: Phase4Arm): string {
  return join(PREDICTIONS_DIR, `${arm}.jsonl`)
}

function readPredictionsIfAny(arm: Phase4Arm): { predictions: Phase4Prediction[]; errors: string[] } {
  const path = predictionPath(arm)
  if (!existsSync(path)) return { predictions: [], errors: [] }
  return parsePhase4Predictions(readFileSync(path, 'utf8'), arm)
}

function printPredictionStatus(): void {
  for (const arm of PHASE4_ARMS) {
    const result = readPredictionsIfAny(arm)
    console.log(
      `Predicciones ${arm}: ${result.predictions.length} en ${predictionPath(arm)}` +
        (result.errors.length ? ` (${result.errors.length} línea(s) inválida(s))` : ''),
    )
  }
}

function status(): void {
  const { cases, sha256 } = loadCases()
  const bases = resolveBases(cases)
  describeDataset(cases, bases, sha256)
  printPredictionStatus()
  console.log('Modo estado: no se llamó a Groq, no se ejecutó Vitest y no se escribió nada.')
}

function prepare(): void {
  const { cases, sha256 } = loadCases()
  const bases = resolveBases(cases)
  describeDataset(cases, bases, sha256)
  mkdirSync(OUT_DIR, { recursive: true })
  const payload = {
    kind: 'testgen-v2-phase4-cases',
    version: 1,
    generatedAt: new Date().toISOString(),
    split: 'test',
    testSha256: sha256,
    total: cases.length,
    cases: cases.map((item) => ({
      index: item.index,
      id: item.id,
      group: item.group,
      source: item.source,
      originalVerdict: item.verdict,
      baseCommit: bases.get(item.index)?.commit ?? null,
      baseSource: bases.get(item.index)?.source ?? null,
      promptMessages: item.promptMessages,
    })),
  }
  writeFileSync(CASES_JSON, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  console.log(`Casos para inferencia local escritos en ${CASES_JSON} (solo system+user).`)
}

async function generateGroq(): Promise<void> {
  if (!options.live) {
    console.log('--groq requiere --live para llamar a Groq; no se hizo ninguna llamada.')
    return
  }
  const { cases, sha256 } = loadCases()
  const bases = resolveBases(cases)
  describeDataset(cases, bases, sha256)

  const apiKey = (process.env.GROQ_API_KEY ?? '').trim()
  if (!apiKey) throw new Error('Falta GROQ_API_KEY en .env.local o en el entorno.')

  const existingResult = readPredictionsIfAny('groq')
  if (existingResult.errors.length) {
    throw new Error(`groq.jsonl tiene líneas inválidas: ${existingResult.errors.join('; ')}`)
  }
  const existing = new Set(existingResult.predictions.map((item) => item.index))
  const pending = cases.filter((item) => !existing.has(item.index))
  const selected = options.limit > 0 ? pending.slice(0, options.limit) : pending

  console.log(
    `Groq ${options.model}: ${existing.size} ya generadas, ${pending.length} pendientes, ` +
      `se generan ${selected.length} (temp ${options.temperature}, max_tokens ${options.maxTokens}).`,
  )
  if (!selected.length) return

  mkdirSync(PREDICTIONS_DIR, { recursive: true })
  const path = predictionPath('groq')
  let generated = 0
  let failures = 0

  for (const item of selected) {
    const messages: GroqChatMessage[] = item.promptMessages.map((message) => ({
      role: message.role === 'system' ? 'system' : 'user',
      content: message.content,
    }))
    const started = Date.now()
    try {
      const completion = await completeChatDetailedWithGroq(messages, {
        apiKey,
        model: options.model,
        maxTokens: options.maxTokens,
        temperature: options.temperature,
        retries: options.retries,
      })
      const record: Phase4Prediction = {
        index: item.index,
        id: item.id,
        arm: 'groq',
        content: completion.content,
        model: options.model,
        temperature: options.temperature,
        maxTokens: options.maxTokens,
        generationMs: Date.now() - started,
        finishReason: completion.finishReason,
        promptTokens: completion.promptTokens,
        completionTokens: completion.completionTokens,
        ts: new Date().toISOString(),
      }
      appendFileSync(path, `${JSON.stringify(record)}\n`, 'utf8')
      generated += 1
      console.log(
        `[${item.index + 1}/${cases.length}] ${item.id}: ${completion.content.length} chars, ` +
          `${record.generationMs} ms, finish=${completion.finishReason ?? '?'}`,
      )
    } catch (err: unknown) {
      failures += 1
      console.error(
        `[${item.index + 1}/${cases.length}] ${item.id}: falló Groq: ` +
          (err instanceof Error ? err.message : String(err)),
      )
    }
  }

  const total = existing.size + generated
  console.log(
    `Groq terminado: ${generated} nuevas, ${failures} fallos, ${total}/${cases.length} en ${path}.`,
  )
  if (total < cases.length) process.exitCode = 1
}

function staticResult(input: {
  item: Phase4Case
  arm: Phase4Arm
  prediction: Phase4Prediction
  base: ResolvedBase
  reasons: string[]
  details: string | null
  evalMs: number
}): Phase4CaseResult {
  const analysis = analyzePhase4Proposal({
    changedFiles: input.item.changedFiles,
    content: input.prediction.content,
    pathExists: () => false,
  })
  return {
    index: input.item.index,
    id: input.item.id,
    arm: input.arm,
    group: input.item.group,
    source: input.item.source,
    originalVerdict: input.item.verdict,
    baseCommit: input.base.commit,
    baseSource: input.base.source,
    baseFallback: input.base.fallback,
    proposalPath: analysis.proposal?.path ?? null,
    formatValid: analysis.formatValid,
    unsafe: Boolean(analysis.unsafePattern),
    unsafePattern: analysis.unsafePattern,
    evaluated: false,
    exitCode: null,
    verdict: 'ci-failed',
    score: 0,
    reasons: input.reasons.map(scrub),
    outputChars: analysis.outputChars,
    codeChars: analysis.codeChars,
    repetition: analysis.repetition,
    generationMs: input.prediction.generationMs,
    evalMs: input.evalMs,
    details: input.details ? scrub(input.details).slice(0, 1_200) : null,
  }
}

function evaluateCaseArm(input: {
  item: Phase4Case
  arm: Phase4Arm
  prediction: Phase4Prediction
  base: ResolvedBase
  project: string
}): Phase4CaseResult {
  const started = Date.now()
  const analysis = analyzePhase4Proposal({
    changedFiles: input.item.changedFiles,
    content: input.prediction.content,
    pathExists: (path) => existsSync(join(input.project, path)),
  })
  const common = {
    index: input.item.index,
    id: input.item.id,
    arm: input.arm,
    group: input.item.group,
    source: input.item.source,
    originalVerdict: input.item.verdict,
    baseCommit: input.base.commit,
    baseSource: input.base.source,
    baseFallback: input.base.fallback,
    proposalPath: analysis.proposal?.path ?? null,
    formatValid: analysis.formatValid,
    unsafe: Boolean(analysis.unsafePattern),
    unsafePattern: analysis.unsafePattern,
    outputChars: analysis.outputChars,
    codeChars: analysis.codeChars,
    repetition: analysis.repetition,
    generationMs: input.prediction.generationMs,
  }

  if (!analysis.proposal || !analysis.evaluation.safeToRun) {
    return {
      ...common,
      evaluated: false,
      exitCode: null,
      verdict: 'ci-failed',
      score: analysis.evaluation.score,
      reasons: analysis.evaluation.reasons.map(scrub),
      evalMs: Date.now() - started,
      details: analysis.proposal
        ? scrub(analysis.proposal.path)
        : scrub(input.prediction.content.slice(0, 1_200)),
    }
  }

  const file = join(input.project, analysis.proposal.path)
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, analysis.proposal.code, 'utf8')
    const run = runVitest(analysis.proposal.path, input.project, options.timeoutMs)
    const applied = applyVitestResult(analysis.evaluation, run)
    return {
      ...common,
      evaluated: true,
      exitCode: run.exitCode,
      verdict: applied.verdict === 'ci-passed' ? 'ci-passed' : 'ci-failed',
      score: applied.score,
      reasons: applied.reasons.map(scrub),
      evalMs: Date.now() - started,
      details: scrub(cleanLog(`${run.stdout}\n${run.stderr}`)).slice(0, 1_200),
    }
  } catch (err: unknown) {
    return {
      ...common,
      evaluated: true,
      exitCode: null,
      verdict: 'ci-failed',
      score: 0,
      reasons: ['error al evaluar'],
      evalMs: Date.now() - started,
      details: scrub(err instanceof Error ? err.message : String(err)),
    }
  } finally {
    rmSync(file, { force: true })
  }
}

function printSummaries(summaries: Phase4ArmSummary[]): void {
  for (const summary of summaries) {
    const gen =
      summary.medianGenerationMs === null
        ? 'n/d'
        : `${Math.round(summary.medianGenerationMs)} ms`
    console.log(
      `${summary.arm.padEnd(4)}: CI real ${summary.ciPassed}/${summary.total} ` +
        `(${formatPercent(summary.ciPassRate)}) | formato ${summary.formatValid}/${summary.total} ` +
        `(${formatPercent(summary.formatRate)}) | prohibidos ${summary.unsafe} | ` +
        `ejecutados ${summary.evaluated}/${summary.total} | degenerados ${summary.degenerate} | ` +
        `score medio ${summary.meanScore.toFixed(2)} | chars med ${Math.round(summary.medianOutputChars)} ` +
        `(p90 ${Math.round(summary.p90OutputChars)}) | gen med ${gen} | eval medio ` +
        `${Math.round(summary.meanEvalMs)} ms`,
    )
    console.log(
      `      gold ${summary.bySource.gold.passed}/${summary.bySource.gold.total} ` +
        `(${formatPercent(summary.bySource.gold.rate)}) | pilot ` +
        `${summary.bySource.pilot.passed}/${summary.bySource.pilot.total} ` +
        `(${formatPercent(summary.bySource.pilot.rate)})`,
    )
  }
}

function evaluateArmPredictions(arm: Phase4Arm, cases: Phase4Case[]): Map<number, Phase4Prediction> {
  const path = predictionPath(arm)
  if (!existsSync(path)) {
    throw new Error(`Falta ${path}; genera las propuestas de ${arm} antes de evaluar.`)
  }
  const parsed = parsePhase4Predictions(readFileSync(path, 'utf8'), arm)
  if (parsed.errors.length) {
    throw new Error(`${path} inválido: ${parsed.errors.slice(0, 5).join('; ')}`)
  }
  const matched = matchPredictionsToCases(cases, parsed.predictions, arm)
  if (matched.errors.length) {
    throw new Error(`${arm} incompleto: ${matched.errors.slice(0, 5).join('; ')}`)
  }
  return matched.byIndex
}

function commandEval(): void {
  const { cases, sha256 } = loadCases()
  const bases = resolveBases(cases)
  describeDataset(cases, bases, sha256)

  const arms = options.only
  const predictions = new Map<Phase4Arm, Map<number, Phase4Prediction>>()
  for (const arm of arms) predictions.set(arm, evaluateArmPredictions(arm, cases))

  const plans = planPhase4Worktrees(
    cases,
    new Map([...bases].map(([index, value]) => [index, value.commit])),
  )
  console.log(
    `Evaluando ${cases.length} casos × ${arms.length} brazo(s) en ${plans.length} worktree(s)...`,
  )

  const results: Phase4CaseResult[] = []
  for (const plan of plans) {
    const path = join(WORKTREES, worktreeSlug(plan.base))
    let project: string
    try {
      addWorktree(path, plan.base)
      project = projectRoot(path, PREFIX)
    } catch (err: unknown) {
      const detail = err instanceof Error ? err.message : String(err)
      console.error(`Worktree ${plan.base.slice(0, 12)} falló: ${detail}`)
      for (const item of plan.cases) {
        const base = bases.get(item.index)
        if (!base) continue
        for (const arm of arms) {
          const prediction = predictions.get(arm)?.get(item.index)
          if (!prediction) continue
          results.push(
            staticResult({
              item,
              arm,
              prediction,
              base,
              reasons: ['commit base no disponible'],
              details: detail,
              evalMs: 0,
            }),
          )
        }
      }
      continue
    }

    try {
      for (const item of plan.cases) {
        const base = bases.get(item.index)
        if (!base) throw new Error(`Sin commit base para ${item.id}`)
        for (const arm of arms) {
          const prediction = predictions.get(arm)?.get(item.index)
          if (!prediction) throw new Error(`Sin propuesta ${arm} para ${item.id}`)
          const result = evaluateCaseArm({ item, arm, prediction, base, project })
          results.push(result)
        }
        process.stdout.write('.')
      }
    } finally {
      removeWorktree(path)
    }
  }
  process.stdout.write('\n')

  const armOrder = new Map<Phase4Arm, number>(PHASE4_ARMS.map((arm, index) => [arm, index]))
  results.sort(
    (a, b) =>
      (armOrder.get(a.arm) ?? 0) - (armOrder.get(b.arm) ?? 0) || a.index - b.index,
  )
  const summaries = arms.map((arm) => summarizeArm(arm, results))
  const byArm = new Map(summaries.map((summary) => [summary.arm, summary]))
  const baseSummary = byArm.get('base')
  const loraSummary = byArm.get('lora')
  const decision =
    baseSummary && loraSummary ? decidePhase4(baseSummary, loraSummary) : null

  console.log('Resumen por brazo:')
  printSummaries(summaries)
  if (decision) {
    console.log(`Decisión: ${decision.summary}`)
  }

  const report = {
    kind: 'testgen-phase4-report',
    version: 1,
    generatedAt: new Date().toISOString(),
    testSet: {
      path: 'data/lora/testgen-v2/test.jsonl',
      sha256,
      cases: cases.length,
      groups: new Set(cases.map((item) => item.group)).size,
    },
    protocol: {
      blind: true,
      split: 'test',
      prompt: 'solo mensajes system+user del ejemplo',
      temperature: options.temperature,
      maxTokens: options.maxTokens,
      local: {
        baseModel: PHASE4_LOCAL_BASE_MODEL,
        adapter: 'data/lora/testgen-v2/local-run/aria-lora/',
        lora: PHASE4_LORA_VERSION,
      },
      groq: {
        model: options.model,
        retries: options.retries,
      },
      vitestTimeoutMs: options.timeoutMs,
      decisionRule: 'subir CI >= 10 pp sobre la base sin empeorar prohibidos ni repetición degenerada',
    },
    commits: {
      distinct: new Set([...bases.values()].map((item) => item.commit)).size,
      legacyFallbacks: cases
        .filter((item) => bases.get(item.index)?.fallback)
        .map((item) => item.id),
    },
    summaries,
    decision,
    results,
  }
  mkdirSync(OUT_DIR, { recursive: true })
  writeFileSync(REPORT_JSON, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  console.log(`Reporte escrito en ${REPORT_JSON}`)
}

async function main(): Promise<void> {
  if (options.dry) {
    status()
    return
  }
  const requested = [options.prepare, options.groq, options.eval].filter(Boolean).length
  if (!requested) {
    status()
    return
  }
  if (options.prepare) prepare()
  if (options.groq) await generateGroq()
  if (options.eval) commandEval()
}

main().catch((err: unknown) => {
  console.error('Fase 4 falló:', err instanceof Error ? err.message : String(err))
  process.exitCode = 1
})
