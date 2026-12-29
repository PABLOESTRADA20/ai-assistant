/**
 * Estado del dataset de tests y progreso contra la compuerta B.
 *
 *   npm run pilot:status
 *   npm run pilot:status -- --gold=data/lora/mine/gold.jsonl
 *
 * Solo lee JSONL locales y calcula el reporte en memoria: no escribe nada, no
 * llama a Groq y no toca la BD. Es el comando para decidir si ya se puede pasar
 * a entrenamiento o si falta acopio.
 */

import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import type { PilotEvalRecord, PilotTrace } from '../../app/lib/pilot-traces'
import {
  auditTestgenExamples,
  buildTestgenV2Dataset,
  gateProgress,
  parseJsonl,
  parseOptions,
  type LastProcessed,
  type TestgenExample,
} from '../../app/lib/testgen-dataset'

const options = parseOptions(process.argv.slice(2), { v2: true })

function readJsonl<T>(path: string): T[] {
  const absolute = resolve(path)
  if (!existsSync(absolute)) return []
  return parseJsonl<T>(readFileSync(absolute, 'utf8'), path)
}

const traces = readJsonl<PilotTrace>(options.tracesPath)
const evals = readJsonl<PilotEvalRecord>(options.evalsPath)
const gold = readJsonl<TestgenExample>(options.goldPath)
const { examples, report, manifest } = buildTestgenV2Dataset({
  gold,
  traces,
  evals,
  options,
})
const audit = auditTestgenExamples(examples, {
  requireTestSplit: options.testPercent > 0,
})
const gate = gateProgress(report, audit)
const last = manifest.lastProcessed as LastProcessed | null

console.log('Estado del dataset de tests (v2)')
console.log(
  `Trazas: ${report.traces} (${report.testGenerationTraces} test-generation, ` +
    `${report.withoutEval} sin evaluar, ${report.wrongVerdict} con veredicto no real)`,
)
console.log(
  `Línea base del generador: ${report.baseline.passed}/${report.baseline.total} ` +
    `ci-passed (${(report.baseline.rate * 100).toFixed(1)}%)`,
)
console.log(
  `Fuentes: ${report.bySource.gold} gold / ${report.bySource.pilot} pilot ` +
    `(${report.examples} ejemplos, ${report.groups} grupos)`,
)
console.log(
  `Veredictos: ${report.byVerdict['ci-passed']} ci-passed / ` +
    `${report.byVerdict['ci-failed']} ci-failed`,
)
console.log(
  `Splits: ${report.train} train (${report.groupsBySplit.train} grupos) / ` +
    `${report.valid} valid (${report.groupsBySplit.valid} grupos) / ` +
    `${report.test} test (${report.groupsBySplit.test} grupos)`,
)
console.log(`Auditoría: ${audit.length ? audit.join(', ') : 'sin incidencias'}`)
console.log(
  `Gate B: ${gate.ready ? 'LISTO' : 'BLOQUEADO'} — ` +
    `${gate.examples.current}/${gate.examples.required} ejemplos; ` +
    `${gate.passed.current}/${gate.passed.required} ci-passed; ` +
    `${gate.validPlusTest.current}/${gate.validPlusTest.required} valid+test; ` +
    `${gate.groups.current}/${gate.groups.required} grupos; ` +
    `auditoría ${gate.audit.ok ? 'OK' : 'con incidencias'}.`,
)
console.log(
  last
    ? `Último commit procesado: ${last.ref ?? last.commit ?? '(sin ref)'} ` +
        `(${last.source}, ${last.ts})`
    : 'Último commit procesado: ninguno',
)
