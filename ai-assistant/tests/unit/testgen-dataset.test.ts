import { describe, expect, it } from 'vitest'
import {
  assignThreeWaySplits,
  auditTestgenExamples,
  buildTestgenDataset,
  buildTestgenV2Dataset,
  bucketFor,
  gateProgress,
  groupOf,
  hash32,
  inventedSymbol,
  parseJsonl,
  parseOptions,
  serializeTestgenJsonl,
  serializeTestgenRecords,
  TESTGEN_SYSTEM,
  type TestgenExample,
  type TestgenOptions,
  type TestgenSplit,
} from '@/app/lib/testgen-dataset'
import type { PilotEvalRecord, PilotTrace } from '@/app/lib/pilot-traces'

const opts = (overrides: Partial<TestgenOptions> = {}): TestgenOptions =>
  parseOptions([], overrides)

function trace(id: string, ref: string, extra: Partial<PilotTrace> = {}): PilotTrace {
  return {
    id,
    ts: '2026-11-23T16:00:00.000Z',
    task: 'test-generation',
    repo: 'PABLOESTRADA20/ai-assistant',
    prompt: `DIFF del PR ${ref}. Clave gsk_abcdefghijklmnopqrstuvwx1234.`,
    tools: [],
    output: 'ARCHIVO: tests/unit/ejemplo.test.ts\n```ts\nexpect(true).toBe(true)\n```',
    verdict: null,
    score: null,
    redactions: 0,
    byKind: {},
    truncated: false,
    meta: { ref, mode: 'llm' },
    ...extra,
  }
}

function evalRecord(
  traceId: string,
  verdict: 'ci-passed' | 'ci-failed',
  ts: string,
  reasons: string[] = ['sin red, BD ni procesos'],
  details: string | null = null,
): PilotEvalRecord {
  return {
    id: `eval-${traceId}-${ts}`,
    traceId,
    task: 'test-generation',
    verdict,
    score: verdict === 'ci-passed' ? 5 : 3,
    reasons,
    details,
    ts,
  }
}

function fixtures() {
  const traces = [
    trace('t1', 'ref-a'),
    trace('t2', 'ref-a'),
    trace('t3', 'ref-b'),
    trace('t4', 'ref-c'),
    trace('t5', 'ref-d'),
    trace('t6', 'ref-e', { task: 'pr-summary' }),
    trace('t7', 'ref-f'),
  ]
  const evals = [
    evalRecord('t1', 'ci-failed', '2026-11-20T00:00:00.000Z', ['path inválido']),
    evalRecord('t1', 'ci-passed', '2026-11-23T00:00:00.000Z', ['vitest en verde']),
    evalRecord('t2', 'ci-passed', '2026-11-23T00:00:00.000Z'),
    evalRecord('t3', 'ci-failed', '2026-11-23T00:00:00.000Z', [
      'no referencia los archivos cambiados',
      'vitest falló',
    ], 'TypeError: evaluatePilot is not a function'),
    evalRecord('t4', 'ci-passed', '2026-11-23T00:00:00.000Z'),
    evalRecord('t5', 'ci-passed', '2026-11-23T00:00:00.000Z'),
    evalRecord('t6', 'ci-passed', '2026-11-23T00:00:00.000Z'),
  ]
  return { traces, evals }
}

function goldExample(
  index: number,
  overrides: Partial<TestgenExample> = {},
): TestgenExample {
  const short = `a${index.toString(16).padStart(6, '0')}`
  const full = `${short}${'0'.repeat(40 - short.length)}`.slice(0, 40)
  const example: TestgenExample = {
    id: `gold-${index}`,
    group: `commit:${full}`,
    source: 'gold',
    split: 'train',
    verdict: 'ci-passed',
    score: 5,
    messages: [
      { role: 'system', content: TESTGEN_SYSTEM },
      { role: 'user', content: `diff de produccion ${index}` },
      {
        role: 'assistant',
        content: [
          'Pensamiento: test real agregado en el commit.',
          'Respuesta:',
          `ARCHIVO: tests/unit/gold-${index}.test.ts`,
          '```ts',
          "import { describe, expect, it } from 'vitest'",
          `describe('gold ${index}', () => { it('ok', () => expect(${index}).toBe(${index})) })`,
          '```',
        ].join('\n'),
      },
    ],
    meta: {
      commit: full,
      shortCommit: short,
      commitDate: `2026-11-${String((index % 28) + 1).padStart(2, '0')}T10:00:00.000Z`,
      verified: true,
      verifiedAt: '2026-12-16T00:00:00.000Z',
      testPath: `tests/unit/gold-${index}.test.ts`,
      productionFiles: [`app/lib/gold-${index}.ts`],
    },
  }
  return { ...example, ...overrides }
}

describe('helpers deterministas', () => {
  it('hash y bucket son estables', () => {
    expect(hash32('ref-a')).toBe(hash32('ref-a'))
    expect(bucketFor('ref-a')).toBe(bucketFor('ref-a'))
    expect(bucketFor('ref-a')).toBeGreaterThanOrEqual(0)
    expect(bucketFor('ref-a')).toBeLessThan(100)
  })

  it('el grupo es el PR de origen, o el conjunto de archivos, nunca el repo', () => {
    const t = trace('t1', 'abc123')
    expect(groupOf(t)).toBe('ref:abc123')
    expect(groupOf({ ...t, meta: {} })).toBe('trace:t1')
    expect(groupOf({ ...t, meta: { changedFiles: ['b.ts', 'a.ts'] } })).toBe(
      `files:${hash32('a.ts|b.ts').toString(16)}`,
    )
  })

  it('extrae el símbolo inventado del log de vitest', () => {
    expect(inventedSymbol('TypeError: evaluatePilot is not a function')).toBe('evaluatePilot')
    expect(inventedSymbol('AssertionError: esperado 1')).toBeNull()
    expect(inventedSymbol(null)).toBeNull()
  })
})

describe('parseOptions', () => {
  it('acepta banderas con y sin igual', () => {
    const options = parseOptions([
      '--traces=datos/trazas.jsonl',
      '--evals',
      'datos/eval.jsonl',
      '--out',
      'datos/salida',
      '--held-out=25',
      '--patience=3',
      '--min-delta=0.01',
      '--dry',
    ])
    expect(options.tracesPath).toBe('datos/trazas.jsonl')
    expect(options.evalsPath).toBe('datos/eval.jsonl')
    expect(options.outDir).toBe('datos/salida')
    expect(options.heldOutPercent).toBe(25)
    expect(options.patience).toBe(3)
    expect(options.minDelta).toBe(0.01)
    expect(options.dryRun).toBe(true)
  })

  it('separa por defecto el directorio v2 del smoke test v1', () => {
    expect(parseOptions([]).outDir).toBe('data/lora/testgen-react')
    expect(parseOptions(['--v2']).outDir).toBe('data/lora/testgen-v2')
    expect(parseOptions(['--v2', '--out=datos/salida']).outDir).toBe('datos/salida')
    expect(parseOptions(['--v2', '--out', 'datos/salida']).outDir).toBe('datos/salida')
    expect(parseOptions([], { v2: true }).outDir).toBe('data/lora/testgen-v2')
    expect(parseOptions(['--v2'], { outDir: 'datos/override' }).outDir).toBe('datos/override')
  })

  it('rechaza valores fuera de rango', () => {
    expect(() => parseOptions(['--held-out=101'])).toThrow(/0 y 100/)
    expect(() => parseOptions(['--patience=0'])).toThrow(/>= 1/)
    expect(() => parseOptions(['--min-delta=-1'])).toThrow(/negativo/)
  })

  it('parsea JSONL y señala la línea rota', () => {
    expect(parseJsonl<{ id: string }>('{"id":"a"}\n\n{"id":"b"}\n', 'trazas.jsonl')).toEqual([
      { id: 'a' },
      { id: 'b' },
    ])
    expect(() => parseJsonl('{"id":"a"}\nroto\n', 'trazas.jsonl')).toThrow('trazas.jsonl:2')
  })
})

describe('buildTestgenDataset', () => {
  it('usa la última evaluación y descarta tareas ajenas', () => {
    const { traces, evals } = fixtures()
    const { examples, report } = buildTestgenDataset(traces, evals, opts())

    expect(report.traces).toBe(7)
    expect(report.wrongTask).toBe(1)
    expect(report.withoutEval).toBe(1)
    expect(report.examples).toBe(5)
    expect(report.byVerdict).toEqual({ 'ci-passed': 4, 'ci-failed': 1 })
    expect(examples.find((example) => example.id.endsWith(hash32('t1').toString(16)))).toMatchObject({
      verdict: 'ci-passed',
      score: 5,
    })
  })

  it('no mezcla un mismo PR entre train y valid', () => {
    const { traces, evals } = fixtures()
    const { examples } = buildTestgenDataset(traces, evals, opts({ heldOutPercent: 45 }))
    const byGroup = new Map<string, Set<string>>()

    for (const example of examples) {
      const splits = byGroup.get(example.group) ?? new Set<string>()
      splits.add(example.split)
      byGroup.set(example.group, splits)
    }
    for (const splits of byGroup.values()) expect(splits.size).toBe(1)
    expect(examples.some((example) => example.split === 'valid')).toBe(true)
    expect(examples.some((example) => example.split === 'train')).toBe(true)
  })

  it('fuerza un grupo held-out si el hash no eligió ninguno', () => {
    const { traces, evals } = fixtures()
    const { report } = buildTestgenDataset(traces, evals, opts({ heldOutPercent: 1 }))
    expect(report.valid).toBeGreaterThan(0)
    expect(report.forcedHeldOut).toBe(true)
  })

  it('con 0% no fuerza validación; con 100% todo es validación', () => {
    const { traces, evals } = fixtures()
    expect(buildTestgenDataset(traces, evals, opts({ heldOutPercent: 0 })).report.valid).toBe(0)
    expect(buildTestgenDataset(traces, evals, opts({ heldOutPercent: 100 })).report.train).toBe(0)
  })

  it('estratifica el held-out para cubrir ambos veredictos cuando es posible', () => {
    const { traces, evals } = fixtures()
    const { examples } = buildTestgenDataset(traces, evals, opts({ heldOutPercent: 20 }))
    const validVerdicts = new Set(
      examples.filter((example) => example.split === 'valid').map((example) => example.verdict),
    )
    expect(validVerdicts).toEqual(new Set(['ci-passed', 'ci-failed']))
    expect(examples.filter((example) => example.split === 'valid').length).toBeLessThanOrEqual(3)
  })

  it('respeta maxOutputChars en la respuesta del asistente', () => {
    const longTrace = trace('long', 'ref-long', { output: 'x'.repeat(2_000) })
    const { examples } = buildTestgenDataset(
      [longTrace],
      [evalRecord('long', 'ci-passed', '2026-11-25T00:00:00.000Z')],
      opts({ heldOutPercent: 0, maxOutputChars: 300 }),
    )
    expect(examples[0].messages[2].content.length).toBeLessThanOrEqual(300)
  })

  it('los ejemplos llevan ReAct y la corrección sin repetir código fallido', () => {
    const { traces, evals } = fixtures()
    const { examples } = buildTestgenDataset(traces, evals, opts({ heldOutPercent: 0 }))
    const failed = examples.find((example) => example.verdict === 'ci-failed')!
    const passed = examples.find((example) => example.verdict === 'ci-passed')!

    expect(failed.messages[0].content).toBe(TESTGEN_SYSTEM)
    for (const step of ['Pensamiento:', 'Acción:', 'Observación:', 'Respuesta:']) {
      expect(failed.messages[2].content).toContain(step)
    }
    expect(failed.messages[2].content).toContain('No entrego la propuesta original')
    expect(failed.messages[2].content).toContain('evaluatePilot no existe en el cambio')
    expect(failed.messages[2].content).not.toContain('evaluatePilot is not a function')
    expect(passed.messages[2].content).toContain('ci-passed')
    expect(passed.messages[2].content).toContain('ARCHIVO:')
  })

  it('vuelve a anonimizar y lo cuenta en el informe', () => {
    const { traces, evals } = fixtures()
    const { report, examples } = buildTestgenDataset(traces, evals, opts({ heldOutPercent: 0 }))
    expect(report.redactions).toBeGreaterThan(0)
    expect(report.byKind['api-key']).toBeGreaterThan(0)
    expect(examples[0].messages[1].content).toContain('<clave>')
    expect(examples[0].messages[1].content).not.toContain('gsk_')
  })

  it('el manifest fija early stopping sobre valid_loss', () => {
    const { traces, evals } = fixtures()
    const { manifest } = buildTestgenDataset(traces, evals, opts({ patience: 4, minDelta: 0.02 }))
    expect(manifest.earlyStopping).toEqual({
      monitor: 'valid_loss',
      mode: 'min',
      patience: 4,
      minDelta: 0.02,
    })
    expect(manifest.privacy).toEqual({ scrubbed: true, publicUploadForbidden: true })
  })

  it('serializa solo messages, igual que el dataset de chat', () => {
    const { traces, evals } = fixtures()
    const { examples } = buildTestgenDataset(traces, evals, opts({ heldOutPercent: 0 }))
    const lines = serializeTestgenJsonl(examples).trim().split('\n')
    expect(lines).toHaveLength(examples.length)
    expect(Object.keys(JSON.parse(lines[0]))).toEqual(['messages'])
  })
})

describe('auditTestgenExamples', () => {
  it('acepta el dataset generado desde los fixtures', () => {
    const { traces, evals } = fixtures()
    const { examples } = buildTestgenDataset(traces, evals, opts())
    expect(auditTestgenExamples(examples)).toEqual([])
  })

  it('rechaza un dataset vacío', () => {
    expect(auditTestgenExamples([])).toEqual(['empty-dataset'])
  })

  it('detecta fuga de un mismo grupo entre splits', () => {
    const { traces, evals } = fixtures()
    const { examples } = buildTestgenDataset(traces, evals, opts({ heldOutPercent: 0 }))
    const counts = new Map<string, number>()
    for (const example of examples) counts.set(example.group, (counts.get(example.group) ?? 0) + 1)
    const group = [...counts.entries()].find(([, total]) => total > 1)?.[0]
    expect(group).toBeTruthy()
    const firstId = examples.find((example) => example.group === group)!.id
    const leak: TestgenExample[] = examples.map((example) => ({
      ...example,
      split:
        example.group === group && example.id !== firstId
          ? ('valid' as TestgenSplit)
          : ('train' as TestgenSplit),
    }))
    expect(auditTestgenExamples(leak)).toContain('group-leak')
  })

  it('detecta secreto sin anonimizar, símbolo inventado y path fuera de tests/unit', () => {
    const { traces, evals } = fixtures()
    const { examples } = buildTestgenDataset(traces, evals, opts({ heldOutPercent: 0 }))
    const bad: TestgenExample = {
      ...examples[0],
      messages: [
        examples[0].messages[0],
        examples[0].messages[1],
        {
          role: 'assistant',
          content: 'gsk_abcdefghijklmnopqrstuvwx1234 evaluatePilot() ARCHIVO: ../mal.test.ts',
        },
      ],
    }
    const issues = auditTestgenExamples([bad])
    expect(issues).toContain('unscrubbed-secret')
    expect(issues).toContain('known-bad-symbol')
    expect(issues).toContain('invalid-test-path')
  })

  it('no marca evaluatePilot dentro de un literal de un fixture', () => {
    const { traces, evals } = fixtures()
    const { examples } = buildTestgenDataset(traces, evals, opts({ heldOutPercent: 0 }))
    const fixture: TestgenExample = {
      ...examples[0],
      messages: [
        examples[0].messages[0],
        examples[0].messages[1],
        {
          role: 'assistant',
          content: "expect(text).toContain('call evaluatePilot()')",
        },
      ],
    }
    expect(auditTestgenExamples([fixture])).not.toContain('known-bad-symbol')
  })

  it('no marca como secreto una ruta ya anonimizada', () => {
    const { traces, evals } = fixtures()
    const { examples } = buildTestgenDataset(traces, evals, opts({ heldOutPercent: 0 }))
    const cleanPath: TestgenExample = {
      ...examples[0],
      messages: [
        examples[0].messages[0],
        examples[0].messages[1],
        { role: 'assistant', content: 'ARCHIVO: C:\\Users\\<usuario>\\repo\\tests\\unit\\x.test.ts' },
      ],
    }
    expect(auditTestgenExamples([cleanPath])).not.toContain('unscrubbed-secret')
  })

  it('pide veredictos en valid cuando existen ambos tipos', () => {
    const { traces, evals } = fixtures()
    const { examples } = buildTestgenDataset(traces, evals, opts({ heldOutPercent: 0 }))
    const passedId = examples.find((example) => example.verdict === 'ci-passed')!.id
    const forced: TestgenExample[] = examples.map((example) => ({
      ...example,
      split: example.id === passedId ? ('valid' as TestgenSplit) : ('train' as TestgenSplit),
    }))
    expect(auditTestgenExamples(forced)).toContain('missing-verdict-in-valid')
  })

  it('v2 detecta gold sin verificar, gold fallido, id duplicado y test vacío', () => {
    const gold = goldExample(1)
    const unverified: TestgenExample = {
      ...gold,
      meta: { ...gold.meta, verified: false },
    }
    const badVerdict: TestgenExample = { ...gold, id: 'gold-bad', verdict: 'ci-failed' }
    const issues = auditTestgenExamples([unverified, gold, badVerdict], {
      requireTestSplit: true,
    })

    expect(issues).toContain('unverified-gold')
    expect(issues).toContain('gold-not-passed')
    expect(issues).toContain('duplicate-id')
    expect(issues).toContain('empty-test-split')
  })
})

describe('dataset v2 y compuerta B', () => {
  it('parsea opciones v2 y valida el tamaño del set reservado', () => {
    const options = parseOptions([
      '--v2',
      '--gold=datos/gold.jsonl',
      '--test-percent=10',
      '--held-out=20',
    ])
    expect(options).toMatchObject({
      v2: true,
      outDir: 'data/lora/testgen-v2',
      goldPath: 'datos/gold.jsonl',
      testPercent: 10,
      heldOutPercent: 20,
    })
    expect(() => parseOptions(['--v2', '--held-out=60', '--test-percent=50'])).toThrow(
      /superar 100/,
    )
    expect(() => parseOptions(['--test-percent=101'])).toThrow(/0 y 100/)
  })

  it('une gold y pilot con split de tres vías por grupo y sin fugas', () => {
    const traces = Array.from({ length: 10 }, (_, i) => trace(`t${i}`, `ref-${i}`))
    const evals = traces.map((item, i) =>
      evalRecord(
        item.id,
        i % 2 === 0 ? 'ci-passed' : 'ci-failed',
        '2026-11-23T00:00:00.000Z',
      ),
    )
    const gold = Array.from({ length: 6 }, (_, i) => goldExample(i))
    const { examples, report, manifest } = buildTestgenV2Dataset({
      gold,
      traces,
      evals,
      options: opts({ heldOutPercent: 20, testPercent: 20 }),
    })

    expect(report.examples).toBe(16)
    expect(report.bySource).toEqual({ gold: 6, pilot: 10 })
    expect(report.byVerdict).toEqual({ 'ci-passed': 11, 'ci-failed': 5 })
    expect(report.train).toBeGreaterThan(0)
    expect(report.valid).toBeGreaterThan(0)
    expect(report.test).toBeGreaterThan(0)
    expect(report.train + report.valid + report.test).toBe(16)
    expect(report.groups).toBe(16)
    expect(report.heldOutPercent).toBe(20)
    expect(report.testPercent).toBe(20)
    expect(report.groupsBySplit.train + report.groupsBySplit.valid + report.groupsBySplit.test).toBe(
      16,
    )

    const byGroup = new Map<string, Set<string>>()
    for (const example of examples) {
      const splits = byGroup.get(example.group) ?? new Set<string>()
      splits.add(example.split)
      byGroup.set(example.group, splits)
    }
    for (const splits of byGroup.values()) expect(splits.size).toBe(1)

    const validVerdicts = new Set(
      examples.filter((example) => example.split === 'valid').map((example) => example.verdict),
    )
    expect(validVerdicts).toEqual(new Set(['ci-passed', 'ci-failed']))
    expect(auditTestgenExamples(examples, { requireTestSplit: true })).toEqual([])
    expect(manifest).toMatchObject({
      version: 2,
      format: 'chat',
      split: { strategy: 'group-hash-3way', heldOutPercent: 20, testPercent: 20, testReserved: true },
      privacy: { scrubbed: true, publicUploadForbidden: true },
      audit: [],
      baseline: { task: 'test-generation', passed: 5, failed: 5, total: 10, rate: 0.5 },
    })
    expect((manifest.gate as { ready: boolean }).ready).toBe(false)
    expect((manifest.examples as unknown[]).length).toBe(16)
    expect(
      (manifest.examples as Array<{ source: string; split: string; verdict: string }>).every(
        (item) => item.source && item.split && item.verdict,
      ),
    ).toBe(true)
  })

  it('unifica la ref corta del piloto con el gold del mismo commit', () => {
    const short = '8d16a42'
    const full = `${short}${'0'.repeat(33)}`
    const base = goldExample(99)
    const gold = goldExample(99, {
      id: 'gold-unificado',
      group: `commit:${full}`,
      meta: { ...base.meta, commit: full, shortCommit: short },
    })
    const pilot = trace('t-unificado', short)
    const evals = [evalRecord('t-unificado', 'ci-passed', '2026-11-23T00:00:00.000Z')]
    const { examples, report } = buildTestgenV2Dataset({
      gold: [gold],
      traces: [pilot],
      evals,
      options: opts({ heldOutPercent: 50, testPercent: 50 }),
    })

    expect(report.examples).toBe(2)
    expect(report.groups).toBe(1)
    expect(new Set(examples.map((example) => example.group))).toEqual(
      new Set([`commit:${full}`]),
    )
    expect(new Set(examples.map((example) => example.split)).size).toBe(1)
  })

  it('conserva saltos de línea e indentación en diff y código', () => {
    const multiline = trace('tm', 'ref-m', {
      prompt: 'DIFF:\n@@ -1,2 +1,2 @@\n-const a = 1\n+const a = 2\n\n  return a',
    })
    const { examples } = buildTestgenDataset(
      [multiline],
      [evalRecord('tm', 'ci-passed', '2026-11-25T00:00:00.000Z')],
      opts({ heldOutPercent: 0 }),
    )
    const user = examples[0].messages[1].content
    const assistant = examples[0].messages[2].content

    expect(user).toContain('@@ -1,2 +1,2 @@\n-const a = 1\n+const a = 2')
    expect(user).toContain('\n\n  return a')
    expect(assistant).toContain('\n```ts\n')
  })

  it('mide la línea base con la última evaluación y reporta el último commit procesado', () => {
    const { traces, evals } = fixtures()
    const base = goldExample(1)
    const gold = goldExample(1, {
      meta: {
        ...base.meta,
        commitDate: '2026-12-15T16:13:50-03:00',
        shortCommit: '3847c0b',
      },
    })
    const { report, manifest } = buildTestgenV2Dataset({
      gold: [gold],
      traces,
      evals,
      options: opts({ heldOutPercent: 20, testPercent: 20 }),
    })

    expect(report.withoutEval).toBe(1)
    expect(report.baseline).toEqual({
      task: 'test-generation',
      passed: 4,
      failed: 1,
      total: 5,
      rate: 0.8,
    })
    expect(manifest.lastProcessed).toMatchObject({
      source: 'gold',
      ref: '3847c0b',
      commit: base.meta?.commit,
    })
  })

  it('la compuerta B exige todos los mínimos y la auditoría limpia', () => {
    const { traces, evals } = fixtures()
    const { report } = buildTestgenDataset(traces, evals, opts({ heldOutPercent: 0 }))
    const readyReport = {
      ...report,
      examples: 300,
      byVerdict: { 'ci-passed': 100, 'ci-failed': 200 },
      train: 225,
      valid: 50,
      test: 25,
      groups: 30,
    }

    expect(gateProgress(readyReport, []).ready).toBe(true)
    const fewExamples = gateProgress({ ...readyReport, examples: 299 }, [])
    expect(fewExamples.ready).toBe(false)
    expect(fewExamples.examples.ok).toBe(false)
    const fewPassed = gateProgress(
      { ...readyReport, byVerdict: { 'ci-passed': 99, 'ci-failed': 201 } },
      [],
    )
    expect(fewPassed.ready).toBe(false)
    const fewHeldOut = gateProgress({ ...readyReport, valid: 49, test: 25 }, [])
    expect(fewHeldOut.ready).toBe(false)
    const fewGroups = gateProgress({ ...readyReport, groups: 29 }, [])
    expect(fewGroups.ready).toBe(false)
    expect(gateProgress(readyReport, ['group-leak']).ready).toBe(false)
  })

  it('asigna tres vías deterministas y respeta porcentajes de 0', () => {
    const groups = Array.from({ length: 12 }, (_, i) => `g-${i}`)
    const input = {
      groups,
      sizes: new Map(groups.map((group) => [group, 1])),
      strata: new Map(
        groups.map((group, i) => [
          group,
          new Set([i % 3 === 0 ? 'pilot:ci-failed' : 'gold:ci-passed']),
        ]),
      ),
      heldOutPercent: 20,
      testPercent: 15,
    }
    const first = assignThreeWaySplits(input)
    const second = assignThreeWaySplits(input)
    expect([...first.byGroup.entries()]).toEqual([...second.byGroup.entries()])
    expect([...first.byGroup.values()].filter((split) => split === 'test').length).toBeGreaterThan(0)
    expect([...first.byGroup.values()].filter((split) => split === 'valid').length).toBeGreaterThan(0)
    expect([...first.byGroup.values()].filter((split) => split === 'train').length).toBeGreaterThan(0)

    const noValid = assignThreeWaySplits({ ...input, heldOutPercent: 0 })
    expect([...noValid.byGroup.values()].filter((split) => split === 'valid')).toHaveLength(0)
    const noTest = assignThreeWaySplits({ ...input, testPercent: 0 })
    expect([...noTest.byGroup.values()].filter((split) => split === 'test')).toHaveLength(0)
  })

  it('serializa registros completos para auditar gold.jsonl', () => {
    const line = serializeTestgenRecords([goldExample(1)]).trim()
    const parsed = JSON.parse(line) as TestgenExample
    expect(parsed).toMatchObject({
      source: 'gold',
      group: goldExample(1).group,
      verdict: 'ci-passed',
      score: 5,
    })
    expect(parsed.meta?.verified).toBe(true)
    expect(parsed.messages).toHaveLength(3)
  })
})
