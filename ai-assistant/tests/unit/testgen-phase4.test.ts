import { describe, expect, it } from 'vitest'
import {
  PHASE4_ARMS,
  analyzePhase4Proposal,
  baseTargetOf,
  caseChangedFiles,
  decidePhase4,
  matchPredictionsToCases,
  parsePhase4Predictions,
  planPhase4Worktrees,
  reconstructPhase4Cases,
  repetitionStats,
  summarizeArm,
  type Phase4Case,
  type Phase4CaseResult,
  type Phase4Prediction,
} from '@/app/lib/testgen-phase4'
import {
  TESTGEN_SYSTEM,
  buildTestgenV2Dataset,
  parseOptions,
  serializeTestgenJsonl,
  type TestgenExample,
} from '@/app/lib/testgen-dataset'

const SAFE_CODE = [
  "import { describe, expect, it } from 'vitest'",
  "import { pilotTaskLabel } from '../../app/lib/pilot-llm'",
  "describe('pilot-llm', () => {",
  "  it('etiqueta la tarea', () => {",
  "    expect(pilotTaskLabel('pr-summary')).toBe('resumidor de PR')",
  '  })',
  '})',
].join('\n')

function safeOutput(): string {
  return ['Respuesta:', 'ARCHIVO: tests/unit/piloto-fase4.test.ts', '```ts', SAFE_CODE, '```'].join(
    '\n',
  )
}

function goldExample(index: number): TestgenExample {
  const short = `b${index.toString(16).padStart(6, '0')}`
  const full = `${short}${'0'.repeat(40 - short.length)}`.slice(0, 40)
  return {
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
}

function phaseCase(overrides: Partial<Phase4Case> = {}): Phase4Case {
  return {
    index: 0,
    id: 'testgen-abc',
    group: 'commit:aaa',
    source: 'pilot',
    verdict: 'ci-failed',
    score: 2,
    meta: { baseCommit: 'a'.repeat(40), changedFiles: ['app/lib/pilot-llm.ts'] },
    changedFiles: ['app/lib/pilot-llm.ts'],
    promptMessages: [
      { role: 'system', content: TESTGEN_SYSTEM },
      { role: 'user', content: 'prompt' },
    ],
    assistantChars: 100,
    ...overrides,
  }
}

function prediction(index: number, arm: Phase4Prediction['arm'], content = safeOutput()): Phase4Prediction {
  return {
    index,
    id: `testgen-${index}`,
    arm,
    content,
    model: 'modelo',
    temperature: 0.2,
    maxTokens: 3000,
    generationMs: 100,
    ts: '2026-12-19T00:00:00.000Z',
  }
}

function caseResult(overrides: Partial<Phase4CaseResult> = {}): Phase4CaseResult {
  return {
    index: 0,
    id: 'testgen-0',
    arm: 'base',
    group: 'commit:aaa',
    source: 'pilot',
    originalVerdict: 'ci-failed',
    baseCommit: 'a'.repeat(40),
    baseSource: 'baseCommit',
    baseFallback: false,
    proposalPath: 'tests/unit/piloto-fase4.test.ts',
    formatValid: true,
    unsafe: false,
    unsafePattern: null,
    evaluated: true,
    exitCode: 0,
    verdict: 'ci-passed',
    score: 5,
    reasons: ['vitest en verde'],
    outputChars: 300,
    codeChars: 250,
    repetition: repetitionStats(safeOutput()),
    generationMs: 1000,
    evalMs: 2000,
    details: null,
    ...overrides,
  }
}

describe('reconstructPhase4Cases', () => {
  it('reconstruye el split test y exige que el JSONL coincida exactamente', () => {
    const gold = [0, 1, 2, 3].map(goldExample)
    const options = parseOptions([], { v2: true })
    const first = buildTestgenV2Dataset({ gold, traces: [], evals: [], options })
    const test = first.examples.filter((example) => example.split === 'test')
    const disk = serializeTestgenJsonl(test)

    const result = reconstructPhase4Cases(
      { gold, traces: [], evals: [], diskTestJsonl: disk },
      { cases: test.length, groups: new Set(test.map((example) => example.group)).size },
    )

    expect(result.errors).toEqual([])
    expect(result.serializedMatches).toBe(true)
    expect(result.cases).toHaveLength(test.length)
    expect(result.cases[0].promptMessages.map((message) => message.role)).toEqual([
      'system',
      'user',
    ])
    expect(result.cases[0].promptMessages.some((message) => message.role === 'assistant')).toBe(
      false,
    )

    const tampered = reconstructPhase4Cases(
      { gold, traces: [], evals: [], diskTestJsonl: disk.replace('produccion', 'otro') },
      { cases: test.length, groups: new Set(test.map((example) => example.group)).size },
    )
    expect(tampered.errors.some((error) => error.includes('no coincide'))).toBe(true)
  })
})

describe('baseTargetOf', () => {
  it('prefiere baseCommit, luego el commit de gold/traza y por último la ref histórica', () => {
    const base = 'a'.repeat(40)
    expect(baseTargetOf(phaseCase({ meta: { baseCommit: base } }))).toEqual({
      source: 'baseCommit',
      kind: 'commit',
      value: base,
    })
    expect(
      baseTargetOf(
        phaseCase({
          source: 'gold',
          meta: { commit: 'b'.repeat(40), productionFiles: ['app/lib/foo.ts'] },
        }),
      ),
    ).toEqual({ source: 'gold-commit', kind: 'commit', value: 'b'.repeat(40) })
    expect(
      baseTargetOf(phaseCase({ meta: { commit: 'c'.repeat(40) } })),
    ).toEqual({ source: 'trace-commit', kind: 'commit', value: 'c'.repeat(40) })
    expect(baseTargetOf(phaseCase({ meta: { ref: 'a6e4a97' } }))).toEqual({
      source: 'trace-ref',
      kind: 'ref',
      value: 'a6e4a97',
    })
    expect(baseTargetOf(phaseCase({ meta: {} }))).toEqual({
      source: 'legacy-head',
      kind: 'head',
      value: null,
    })
    expect(baseTargetOf(phaseCase({ source: 'gold', meta: {} }))).toBeNull()
  })

  it('toma productionFiles en gold y changedFiles en pilot', () => {
    expect(
      caseChangedFiles({
        source: 'gold',
        meta: { productionFiles: ['app/lib/a.ts', 'app/lib/b.ts'] },
      }),
    ).toEqual(['app/lib/a.ts', 'app/lib/b.ts'])
    expect(
      caseChangedFiles({ source: 'pilot', meta: { changedFiles: ['app/lib/c.ts', 4] } }),
    ).toEqual(['app/lib/c.ts'])
    expect(caseChangedFiles({ source: 'pilot', meta: {} })).toEqual([])
  })
})

describe('planPhase4Worktrees', () => {
  it('reutiliza un worktree por commit base y conserva el orden de aparición', () => {
    const cases = [phaseCase({ index: 0, id: 'a' }), phaseCase({ index: 1, id: 'b' }), phaseCase({ index: 2, id: 'c' })]
    const bases = new Map([
      [0, 'sha-1'],
      [1, 'sha-2'],
      [2, 'sha-1'],
    ])
    const plans = planPhase4Worktrees(cases, bases)
    expect(plans.map((plan) => ({ base: plan.base, ids: plan.cases.map((item) => item.id) }))).toEqual([
      { base: 'sha-1', ids: ['a', 'c'] },
      { base: 'sha-2', ids: ['b'] },
    ])
  })
})

describe('repetitionStats', () => {
  it('no marca código normal y sí detecta bucles repetidos', () => {
    expect(repetitionStats(safeOutput()).degenerate).toBe(false)
    const looped = Array.from({ length: 12 }, () => 'Pensamiento: repito la misma frase').join('\n')
    const stats = repetitionStats(looped)
    expect(stats.degenerate).toBe(true)
    expect(stats.duplicateLines).toBe(11)
    expect(stats.maxLineRepeats).toBe(12)
  })

  it('detecta repetición de n-gramas aunque cambien las líneas', () => {
    const repeated = 'uno dos tres cuatro cinco seis siete ocho '.repeat(12)
    const stats = repetitionStats(repeated)
    expect(stats.maxNgramRepeats).toBeGreaterThan(4)
    expect(stats.degenerate).toBe(true)
  })
})

describe('analyzePhase4Proposal', () => {
  it('acepta una propuesta segura en formato y la pasa a la rúbrica', () => {
    const result = analyzePhase4Proposal({
      changedFiles: ['app/lib/pilot-llm.ts'],
      content: safeOutput(),
      pathExists: () => false,
    })
    expect(result.formatValid).toBe(true)
    expect(result.unsafePattern).toBeNull()
    expect(result.evaluation.score).toBe(5)
    expect(result.evaluation.safeToRun).toBe(true)
  })

  it('marca código peligroso y no lo considera seguro de ejecutar', () => {
    const dangerous = safeOutput().replace(
      SAFE_CODE,
      `${SAFE_CODE}\nfetch('https://ejemplo.test')`,
    )
    const result = analyzePhase4Proposal({
      changedFiles: ['app/lib/pilot-llm.ts'],
      content: dangerous,
      pathExists: () => false,
    })
    expect(result.formatValid).toBe(true)
    expect(result.unsafePattern).not.toBeNull()
    expect(result.evaluation.safeToRun).toBe(false)
  })

  it('un formato inválido falla con 0 y no ejecuta', () => {
    const result = analyzePhase4Proposal({
      changedFiles: [],
      content: 'sin bloque de código',
      pathExists: () => false,
    })
    expect(result.formatValid).toBe(false)
    expect(result.evaluation).toEqual({
      score: 0,
      reasons: ['formato inválido'],
      safeToRun: false,
      verdict: 'ci-failed',
    })
  })
})

describe('predicciones', () => {
  it('parsea JSONL, reporta líneas rotas y filtra por brazo', () => {
    const valid = JSON.stringify(prediction(0, 'lora'))
    const parsed = parsePhase4Predictions(`${valid}\n{roto\n\n${JSON.stringify(prediction(1, 'base'))}\n`, 'lora')
    expect(parsed.predictions).toHaveLength(1)
    expect(parsed.predictions[0].arm).toBe('lora')
    expect(parsed.errors).toHaveLength(2)
  })

  it('exige una propuesta por caso, sin duplicados ni ids cambiados', () => {
    const cases = [phaseCase({ index: 0, id: 'testgen-0' }), phaseCase({ index: 1, id: 'testgen-1' })]
    const ok = matchPredictionsToCases(
      cases,
      [prediction(0, 'base'), prediction(1, 'base')],
      'base',
    )
    expect(ok.errors).toEqual([])
    expect(ok.byIndex.size).toBe(2)

    const bad = matchPredictionsToCases(
      cases,
      [prediction(0, 'base'), prediction(0, 'base'), { ...prediction(1, 'base'), id: 'otro' }],
      'base',
    )
    expect(bad.errors.some((error) => error.includes('duplicado'))).toBe(true)
    expect(bad.errors.some((error) => error.includes('no coincide'))).toBe(true)
    expect(bad.errors.some((error) => error.includes('falta'))).toBe(true)
  })
})

describe('métricas y decisión', () => {
  it('agrega tasa de CI, formato, seguridad, repetición y fuente', () => {
    const results: Phase4CaseResult[] = [
      caseResult({ index: 0, source: 'gold', verdict: 'ci-passed' }),
      caseResult({ index: 1, source: 'pilot', verdict: 'ci-failed', score: 2, evaluated: false, unsafe: true }),
      caseResult({
        index: 2,
        arm: 'lora',
        verdict: 'ci-passed',
        repetition: repetitionStats('repite\n'.repeat(8)),
      }),
    ]
    const base = summarizeArm('base', results)
    expect(base.total).toBe(2)
    expect(base.ciPassRate).toBe(0.5)
    expect(base.formatRate).toBe(1)
    expect(base.unsafe).toBe(1)
    expect(base.bySource.gold.passed).toBe(1)
    expect(base.bySource.pilot.total).toBe(1)

    const lora = summarizeArm('lora', results)
    expect(lora.total).toBe(1)
    expect(lora.ciPassRate).toBe(1)
    expect(lora.degenerate).toBe(1)
  })

  it('promueve LoRA solo con +10 pp, seguridad y repetición sin empeorar', () => {
    const make = (arm: 'base' | 'lora', passed: number, extras: Partial<Phase4CaseResult> = {}): Phase4CaseResult[] =>
      Array.from({ length: 10 }, (_, index) =>
        caseResult({
          index,
          arm,
          verdict: index < passed ? 'ci-passed' : 'ci-failed',
          ...extras,
        }),
      )
    const base = summarizeArm('base', make('base', 2))
    const good = summarizeArm('lora', make('lora', 3))
    expect(decidePhase4(base, good).promote).toBe(true)

    const unsafe = summarizeArm('lora', make('lora', 3, { unsafe: true }))
    expect(decidePhase4(base, unsafe).promote).toBe(false)
    expect(decidePhase4(base, unsafe).criteria.safetyOk).toBe(false)

    const low = summarizeArm('lora', make('lora', 2))
    expect(decidePhase4(base, low).promote).toBe(false)
  })

  it('los tres brazos están declarados en orden estable', () => {
    expect(PHASE4_ARMS).toEqual(['base', 'lora', 'groq'])
  })
})
