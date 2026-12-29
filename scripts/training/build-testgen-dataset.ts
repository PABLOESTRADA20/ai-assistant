/**
 * Genera el dataset del generador de tests del piloto.
 *
 *   npm run pilot:dataset -- --dry                 # smoke test v1 (solo piloto)
 *   npm run pilot:dataset:v2 -- --dry              # gold + piloto, 3 splits
 *   npm run pilot:dataset:v2 -- --out=data/lora/testgen-v2
 *
 * Lee solo archivos JSONL locales, no consulta BD ni red y no despliega nada.
 * La salida vive en `data/lora/` (ignorado por Git): NUNCA se sube a Hugging Face.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

import type { PilotEvalRecord, PilotTrace } from '../../app/lib/pilot-traces'
import {
  auditTestgenExamples,
  buildTestgenDataset,
  buildTestgenV2Dataset,
  parseJsonl,
  parseOptions,
  serializeTestgenJsonl,
  type GateProgress,
  type TestgenAuditCode,
  type TestgenExample,
} from '../../app/lib/testgen-dataset'

const options = parseOptions(process.argv.slice(2))

function readJsonl<T>(path: string): T[] {
  const absolute = resolve(path)
  if (!existsSync(absolute)) {
    console.warn(`Aviso: no existe ${path}; se usa una lista vacía.`)
    return []
  }
  return parseJsonl<T>(readFileSync(absolute, 'utf8'), path)
}

function printBaseline(report: ReturnType<typeof buildTestgenDataset>['report']): void {
  console.log(
    `Línea base del generador: ${report.baseline.passed}/${report.baseline.total} ` +
      `ci-passed (${(report.baseline.rate * 100).toFixed(1)}%).`,
  )
}

function writeDataset(
  outDir: string,
  examples: TestgenExample[],
  manifest: Record<string, unknown>,
  splits: Array<'train' | 'valid' | 'test'>,
): void {
  mkdirSync(outDir, { recursive: true })
  for (const split of splits) {
    writeFileSync(
      resolve(outDir, `${split}.jsonl`),
      serializeTestgenJsonl(examples.filter((example) => example.split === split)),
      'utf8',
    )
  }
  writeFileSync(
    resolve(outDir, 'manifest.json'),
    `${JSON.stringify({ ...manifest, generatedAt: new Date().toISOString() }, null, 2)}\n`,
    'utf8',
  )
  console.log(`Escrito en ${outDir}: ${splits.map((split) => `${split}.jsonl`).join(', ')}, manifest.json`)
}

function main(): void {
  const traces = readJsonl<PilotTrace>(options.tracesPath)
  const evals = readJsonl<PilotEvalRecord>(options.evalsPath)

  if (options.v2) {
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
    const gate = manifest.gate as GateProgress

    console.log(`Trazas leídas: ${report.traces} (${report.testGenerationTraces} test-generation)`)
    console.log(
      `Ejemplos v2: ${report.examples} ` +
        `(${report.bySource.gold} gold / ${report.bySource.pilot} pilot; ` +
        `${report.byVerdict['ci-passed']} OK / ${report.byVerdict['ci-failed']} corrección)`,
    )
    console.log(
      `Split por grupo: ${report.train} train / ${report.valid} valid / ${report.test} test ` +
        `(${report.heldOutPercent}% held-out, ${report.testPercent}% test reservado)`,
    )
    console.log(
      `Grupos: ${report.groups} (${report.groupsBySplit.train} train / ` +
        `${report.groupsBySplit.valid} valid / ${report.groupsBySplit.test} test); ` +
        `redacciones: ${report.redactions}`,
    )
    printBaseline(report)
    console.log(`Auditoría: ${audit.length ? audit.join(', ') : 'sin incidencias'}`)
    console.log(
      `Gate B: ${gate.ready ? 'LISTO' : 'BLOQUEADO'} ` +
        `(${gate.examples.current}/${gate.examples.required} ejemplos, ` +
        `${gate.passed.current}/${gate.passed.required} ci-passed, ` +
        `${gate.validPlusTest.current}/${gate.validPlusTest.required} valid+test, ` +
        `${gate.groups.current}/${gate.groups.required} grupos).`,
    )

    if (audit.length > 0) {
      throw new Error(`Dataset no apto para entrenamiento: ${audit.join(', ')}`)
    }
    if (options.dryRun) {
      console.log('Modo --dry: no se escribió ningún archivo.')
      return
    }
    writeDataset(options.outDir, examples, manifest, ['train', 'valid', 'test'])
    return
  }

  const { examples, report, manifest } = buildTestgenDataset(traces, evals, options)
  const audit: TestgenAuditCode[] = auditTestgenExamples(examples)

  console.log(`Trazas leídas: ${report.traces}`)
  console.log(
    `Ejemplos ReAct/CoT: ${report.examples} ` +
      `(${report.byVerdict['ci-passed']} OK / ${report.byVerdict['ci-failed']} corrección)`,
  )
  console.log(
    `Split por PR: ${report.train} train / ${report.valid} valid (${report.heldOutPercent}% held-out)`,
  )
  console.log(`Grupos: ${report.groups}; redacciones: ${report.redactions}`)
  printBaseline(report)
  console.log(`Auditoría: ${audit.length ? audit.join(', ') : 'sin incidencias'}`)

  if (audit.length > 0) {
    throw new Error(`Dataset no apto para entrenamiento: ${audit.join(', ')}`)
  }
  if (options.dryRun) {
    console.log('Modo --dry: no se escribió ningún archivo.')
    return
  }
  writeDataset(options.outDir, examples, manifest, ['train', 'valid'])
}

main()
