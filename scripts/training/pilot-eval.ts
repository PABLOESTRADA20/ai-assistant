/**
 * Evalúa las trazas del piloto y guarda los veredictos en data/traces/eval.jsonl.
 *
 *   npm run pilot:eval            # trazas del modo LLM y del batch
 *   npm run pilot:eval -- --all   # incluye el demo determinista
 *   npm run pilot:eval -- --traces=... --evals=...   # rutas alternativas
 *
 * Cada traza se ejecuta en un worktree del commit base (`meta.baseCommit`), no
 * siempre en HEAD. Las trazas viejas sin `baseCommit` conservan el
 * comportamiento anterior. Varias propuestas del mismo commit reutilizan el
 * mismo worktree. No hay red, no se consulta la BD y nunca se escribe sobre el
 * árbol de trabajo real. Los códigos peligrosos se descartan antes de ejecutar.
 */

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, appendFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import {
  applyVitestResult,
  buildEvalRecord,
  cleanLog,
  evaluatePrSummary,
  evaluateTestProposal,
  planEvalWorktrees,
  serializeEvalRecord,
  worktreeSlug,
  type ProposalEval,
} from '../../app/lib/pilot-eval'
import { parsePrSummary, parseTestProposal } from '../../app/lib/pilot-tasks'
import type { PilotEvalRecord, PilotTrace } from '../../app/lib/pilot-traces'
import { runVitest } from './lib/vitest'
import { addWorktree, projectPrefix, projectRoot, removeWorktree } from './lib/worktree'

function option(name: string, fallback: string): string {
  const flag = `--${name}`
  const argv = process.argv.slice(2)
  const index = argv.indexOf(flag)
  if (index >= 0) {
    const next = argv[index + 1]
    if (next && !next.startsWith('--')) return next
  }
  const prefixed = argv.find((item) => item.startsWith(`${flag}=`))
  return prefixed ? prefixed.slice(flag.length + 1) : fallback
}

const TRACES = resolve(option('traces', 'data/traces/pilot.jsonl'))
const EVALS = resolve(option('evals', 'data/traces/eval.jsonl'))
const WORKTREES = resolve('.tmp/pilot-eval')

/** Prefijo del proyecto dentro del repo (vacío al correr desde la raíz). */
const PREFIX = projectPrefix()

function readTraces(includeAll: boolean): PilotTrace[] {
  if (!existsSync(TRACES)) return []
  return readFileSync(TRACES, 'utf8')
    .split('\n')
    .filter(Boolean)
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as PilotTrace]
      } catch {
        return []
      }
    })
    .filter(
      (trace) =>
        includeAll || trace.meta?.mode === 'llm' || trace.meta?.mode === 'batch',
    )
}

function changedFilesOf(trace: PilotTrace): string[] {
  const value = trace.meta?.changedFiles
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

function recordEval(
  trace: PilotTrace,
  evaluation: ProposalEval,
  details?: string,
): PilotEvalRecord {
  const record = buildEvalRecord({ trace, evaluation, details })
  mkdirSync(dirname(EVALS), { recursive: true })
  appendFileSync(EVALS, serializeEvalRecord(record), 'utf8')
  return record
}

function evaluateTrace(trace: PilotTrace, project: string): PilotEvalRecord {
  const changedFiles = changedFilesOf(trace)

  if (trace.task === 'test-generation') {
    const proposal = parseTestProposal(trace.output)
    if (!proposal) {
      return recordEval(
        trace,
        { score: 0, reasons: ['formato inválido'], safeToRun: false, verdict: 'ci-failed' },
        trace.output.slice(0, 1_200),
      )
    }

    const base = evaluateTestProposal({
      proposal,
      changedFiles,
      pathExists: (path) => existsSync(join(project, path)),
    })

    if (!base.safeToRun) return recordEval(trace, base, proposal.path)

    const file = join(project, proposal.path)
    try {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, proposal.code, 'utf8')
      const result = runVitest(proposal.path, project)
      return recordEval(
        trace,
        applyVitestResult(base, result),
        cleanLog(`${result.stdout}\n${result.stderr}`),
      )
    } finally {
      // El worktree se reutiliza para varias trazas del mismo commit: no dejar
      // propuestas anteriores que hagan fallar `pathExists` o se mezclen.
      rmSync(file, { force: true })
    }
  }

  const proposal = parsePrSummary(trace.output)
  if (!proposal) {
    return recordEval(
      trace,
      { score: 0, reasons: ['formato inválido'], safeToRun: false, verdict: 'ci-failed' },
      trace.output.slice(0, 1_200),
    )
  }
  return recordEval(trace, evaluatePrSummary(proposal, changedFiles), trace.output.slice(0, 1_200))
}

function main(): void {
  const traces = readTraces(process.argv.includes('--all'))
  if (!traces.length) {
    console.log('No hay trazas para evaluar (usa --all para incluir el demo).')
    return
  }

  const plans = planEvalWorktrees(traces)
  const evaluated: PilotEvalRecord[] = []

  for (const plan of plans) {
    const path = join(WORKTREES, worktreeSlug(plan.base))
    let project: string

    try {
      addWorktree(path, plan.base ?? 'HEAD')
      project = projectRoot(path, PREFIX)
    } catch (err: unknown) {
      const detail = err instanceof Error ? err.message : String(err)
      for (const trace of plan.traces) {
        evaluated.push(
          recordEval(
            trace,
            {
              score: 0,
              reasons: ['commit base no disponible'],
              safeToRun: false,
              verdict: 'ci-failed',
            },
            detail,
          ),
        )
      }
      continue
    }

    try {
      for (const trace of plan.traces) {
        try {
          evaluated.push(evaluateTrace(trace, project))
        } catch (err: unknown) {
          evaluated.push(
            recordEval(
              trace,
              {
                score: 0,
                reasons: ['error al evaluar'],
                safeToRun: false,
                verdict: 'ci-failed',
              },
              err instanceof Error ? err.message : String(err),
            ),
          )
        }
      }
    } finally {
      removeWorktree(path)
    }
  }

  const passed = evaluated.filter((item) => item.verdict === 'ci-passed').length
  const failed = evaluated.filter((item) => item.verdict === 'ci-failed').length
  const review = evaluated.filter((item) => item.verdict === 'needs-review').length

  console.log(
    `Evaluadas ${evaluated.length} trazas en ${plans.length} commit(s) base: ` +
      `${passed} ci-passed, ${failed} ci-failed, ${review} needs-review. ` +
      `Veredictos en ${EVALS}.`,
  )
}

main()
