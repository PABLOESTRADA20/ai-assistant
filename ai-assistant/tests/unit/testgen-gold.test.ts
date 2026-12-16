import { describe, expect, it } from 'vitest'
import {
  buildGoldExample,
  buildGoldManifest,
  classifyGoldFailure,
  goldAssistantContent,
  goldStaticIssue,
  goldUnsafeReason,
  parseGoldOptions,
  selectGoldCandidates,
  type GoldCandidate,
  type GoldFailure,
} from '@/app/lib/testgen-gold'
import type { GitCommitFiles } from '@/app/lib/git-history'
import { TESTGEN_SYSTEM, type TestgenExample } from '@/app/lib/testgen-dataset'

const SHA = 'a'.repeat(40)
const PARENT = 'b'.repeat(40)

const GOOD_CODE = [
  "import { describe, expect, it } from 'vitest'",
  "import { markdownToWhatsApp } from '../../app/lib/whatsapp'",
  "describe('markdownToWhatsApp', () => {",
  "  it('convierte negrita', () => {",
  "    expect(markdownToWhatsApp('**hola**')).toBe('*hola*')",
  '  })',
  '})',
].join('\n')

function candidate(overrides: Partial<GoldCandidate> = {}): GoldCandidate {
  return {
    commit: SHA,
    short: 'aaaaaaa',
    parents: [PARENT],
    parent: PARENT,
    subject: 'feat: whatsapp',
    date: '2026-11-02T10:00:00-03:00',
    productionFiles: ['app/lib/whatsapp.ts'],
    testFiles: ['tests/unit/whatsapp.test.ts'],
    ...overrides,
  }
}

function commitFiles(overrides: Partial<GitCommitFiles> = {}): GitCommitFiles {
  return {
    commit: SHA,
    short: 'aaaaaaa',
    parents: [PARENT],
    subject: 'feat: whatsapp',
    date: '2026-11-02T10:00:00-03:00',
    entries: [
      { status: 'A', path: 'tests/unit/whatsapp.test.ts' },
      { status: 'M', path: 'app/lib/whatsapp.ts' },
    ],
    ...overrides,
  }
}

describe('parseGoldOptions', () => {
  it('usa valores por defecto y acepta banderas con y sin igual', () => {
    const defaults = parseGoldOptions([])
    expect(defaults).toMatchObject({
      dryRun: false,
      limit: 25,
      outPath: 'data/lora/testgen-v2/gold.jsonl',
      append: false,
      from: null,
      to: null,
    })

    const options = parseGoldOptions([
      '--dry',
      '--limit=0',
      '--out',
      'datos/gold.jsonl',
      '--append',
      '--from',
      'abc123',
      '--to=def456',
      '--max-test-chars=9000',
    ])
    expect(options).toMatchObject({
      dryRun: true,
      limit: 0,
      outPath: 'datos/gold.jsonl',
      append: true,
      from: 'abc123',
      to: 'def456',
      maxTestChars: 9000,
    })
  })

  it('rechaza límites inválidos', () => {
    expect(() => parseGoldOptions(['--limit=-1'])).toThrow(/limit/)
    expect(() => parseGoldOptions(['--limit=2.5'])).toThrow(/limit/)
    expect(() => parseGoldOptions(['--max-test-chars=999'])).toThrow(/max-test-chars/)
  })
})

describe('selectGoldCandidates', () => {
  it('cruza commits con producción y tests unitarios nuevos', () => {
    const onlyTests = commitFiles({
      commit: 'c'.repeat(40),
      entries: [{ status: 'A', path: 'tests/unit/otro.test.ts' }],
    })
    const modifiedTest = commitFiles({
      commit: 'd'.repeat(40),
      entries: [
        { status: 'A', path: 'app/lib/nuevo.ts' },
        { status: 'M', path: 'tests/unit/existente.test.ts' },
      ],
    })
    const candidates = selectGoldCandidates([commitFiles(), onlyTests, modifiedTest])
    expect(candidates).toHaveLength(1)
    expect(candidates[0]).toMatchObject({
      commit: SHA,
      testFiles: ['tests/unit/whatsapp.test.ts'],
      productionFiles: ['app/lib/whatsapp.ts'],
    })
  })
})

describe('filtros estáticos del test real', () => {
  it('acepta un test Vitest seguro con aserciones en tests/unit', () => {
    expect(goldStaticIssue(GOOD_CODE, 'tests/unit/whatsapp.test.ts', 7_000)).toBeNull()
    expect(goldUnsafeReason(GOOD_CODE)).toBeNull()
  })

  it('clasifica cada motivo de rechazo', () => {
    const path = 'tests/unit/whatsapp.test.ts'
    expect(goldStaticIssue('', path, 7_000)).toBe('empty-code')
    expect(goldStaticIssue('x'.repeat(20), path, 10)).toBe('too-long')
    expect(goldStaticIssue(GOOD_CODE, 'tests/integration/x.test.ts', 7_000)).toBe('invalid-path')
    expect(goldStaticIssue(`${GOOD_CODE}\n\`\`\``, path, 7_000)).toBe('code-fence')
    expect(goldStaticIssue(`${GOOD_CODE}\nfetch('https://x.test')`, path, 7_000)).toBe(
      'unsafe-pattern',
    )
    expect(goldStaticIssue("import { it } from 'node:test'\nexpect(1).toBe(1)", path, 7_000)).toBe(
      'not-vitest',
    )
    expect(goldStaticIssue("import { it } from 'vitest'\nit('x', () => {})", path, 7_000)).toBe(
      'no-assertions',
    )
    expect(goldUnsafeReason('const c = new PrismaClient()')).toBe('PrismaClient')
    expect(goldUnsafeReason('process.env.GROQ_API_KEY')).toBe('GROQ_API_KEY')
  })
})

describe('clasificación de fallos de ejecución', () => {
  it('separa fallos de entorno de fallos del test', () => {
    expect(
      classifyGoldFailure({
        exitCode: 1,
        stdout: "Error: Cannot find module 'dependencia-vieja'",
        stderr: '',
      }),
    ).toBe('environment')
    expect(
      classifyGoldFailure({ exitCode: 1, stdout: '', stderr: 'No test files found' }),
    ).toBe('environment')
    expect(
      classifyGoldFailure({
        exitCode: 1,
        stdout: 'FAIL tests/unit/x.test.ts > AssertionError: expected 1 to be 2',
        stderr: '',
      }),
    ).toBe('test-failed')
  })
})

describe('buildGoldExample', () => {
  it('arma un ejemplo ReAct con el test real y sin filtrarlo en el prompt', () => {
    const uniqueTestMarker = 'marca-unica-del-test-real'
    const built = buildGoldExample({
      candidate: candidate(),
      testPath: 'tests/unit/whatsapp.test.ts',
      code: `${GOOD_CODE}\n// ${uniqueTestMarker}\n// contacto ana@ejemplo.com`,
      productionDiff: [
        'diff --git a/app/lib/whatsapp.ts b/app/lib/whatsapp.ts',
        '+export function markdownToWhatsApp(md: string) {',
        '+  return md.replace(/\\*\\*(.+?)\\*\\*/g, "*$1*")',
        '+}',
        '+// ana@ejemplo.com',
      ].join('\n'),
      existingTests: ['tests/unit/otro.test.ts'],
      now: () => new Date('2026-12-16T12:00:00.000Z'),
    })

    expect(built.example).toMatchObject({
      group: `commit:${SHA}`,
      source: 'gold',
      split: 'train',
      verdict: 'ci-passed',
      score: 5,
    })
    expect(built.example.id).toMatch(/^gold-[0-9a-f]+$/)
    expect(built.example.messages[0]).toEqual({ role: 'system', content: TESTGEN_SYSTEM })
    expect(built.example.messages[1].role).toBe('user')
    expect(built.example.messages[1].content).toContain('app/lib/whatsapp.ts')
    expect(built.example.messages[1].content).not.toContain(uniqueTestMarker)
    expect(built.example.messages[1].content).not.toContain('tests/unit/whatsapp.test.ts')
    expect(built.example.messages[1].content).not.toContain('ana@ejemplo.com')
    expect(built.example.messages[1].content).toContain('<email>')
    expect(built.example.messages[2].content).toContain('tests/unit/whatsapp.test.ts')
    expect(built.example.messages[2].content).toContain('expect(markdownToWhatsApp')
    expect(built.example.messages[2].content).toContain('<email>')
    expect(built.example.messages[2].content).not.toContain('ana@ejemplo.com')
    expect(built.example.meta).toMatchObject({
      commit: SHA,
      parent: PARENT,
      testPath: 'tests/unit/whatsapp.test.ts',
      verified: true,
      verifiedAt: '2026-12-16T12:00:00.000Z',
      productionFiles: ['app/lib/whatsapp.ts'],
    })
    // La redacción del diff de entrada se cuenta; la del test real también se
    // guarda tal cual en `assistant` (será re-anonimizada por el dataset).
    expect(built.redactions).toBeGreaterThan(0)
    expect(built.byKind.email).toBeGreaterThanOrEqual(2)
  })

  it('genera un id estable por commit y path', () => {
    const input = {
      candidate: candidate(),
      testPath: 'tests/unit/whatsapp.test.ts',
      code: GOOD_CODE,
      productionDiff: 'diff',
      existingTests: [],
    }
    expect(buildGoldExample(input).example.id).toBe(buildGoldExample(input).example.id)
    expect(
      buildGoldExample({ ...input, testPath: 'tests/unit/otro.test.ts' }).example.id,
    ).not.toBe(buildGoldExample(input).example.id)
  })
})

describe('goldAssistantContent', () => {
  it('usa el formato ReAct con ARCHIVO y bloque cerrado', () => {
    const content = goldAssistantContent({
      testPath: 'tests/unit/whatsapp.test.ts',
      code: GOOD_CODE,
      shortCommit: 'aaaaaaa',
      productionFiles: ['app/lib/whatsapp.ts'],
      verification: 'vitest en verde',
    })
    for (const step of ['Pensamiento:', 'Acción:', 'Observación:', 'Respuesta:']) {
      expect(content).toContain(step)
    }
    expect(content).toContain('ARCHIVO: tests/unit/whatsapp.test.ts')
    expect(content.startsWith('Pensamiento:')).toBe(true)
    expect(content.endsWith('```')).toBe(true)
  })
})

describe('buildGoldManifest', () => {
  it('resume fuentes, salida, fallos por motivo y privacidad', () => {
    const example: TestgenExample = {
      id: 'gold-1',
      group: `commit:${SHA}`,
      source: 'gold',
      split: 'train',
      verdict: 'ci-passed',
      score: 5,
      messages: [{ role: 'user', content: 'x' }],
      meta: {
        commit: SHA,
        testPath: 'tests/unit/whatsapp.test.ts',
        productionFiles: ['app/lib/whatsapp.ts'],
        verified: true,
      },
    }
    const failures: GoldFailure[] = [
      { commit: SHA, short: 'aaaaaaa', testPath: 'a', reason: 'static', detail: 'too-long' },
      { commit: SHA, short: 'aaaaaaa', testPath: 'b', reason: 'environment', detail: 'missing' },
      { commit: SHA, short: 'aaaaaaa', testPath: 'c', reason: 'test-failed', detail: 'assert' },
      { commit: SHA, short: 'aaaaaaa', testPath: 'd', reason: 'error', detail: 'boom' },
    ]
    const manifest = buildGoldManifest({
      generatedAt: '2026-12-16T12:00:00.000Z',
      outPath: 'data/lora/testgen-v2/gold.jsonl',
      commits: 10,
      candidates: 8,
      tests: 12,
      examples: [example],
      failures,
      redactions: 3,
      byKind: { email: 3 },
    })

    expect(manifest).toMatchObject({
      version: 1,
      generatedAt: '2026-12-16T12:00:00.000Z',
      source: { kind: 'git-history', commits: 10, candidates: 8, tests: 12 },
      output: { path: 'data/lora/testgen-v2/gold.jsonl', examples: 1, groups: 1, redactions: 3 },
      failures: {
        total: 4,
        byReason: { static: 1, environment: 1, 'test-failed': 1, error: 1 },
      },
      privacy: { scrubbed: true, publicUploadForbidden: true },
    })
    expect((manifest.examples as Array<Record<string, unknown>>)[0]).toMatchObject({
      id: 'gold-1',
      group: `commit:${SHA}`,
      testPath: 'tests/unit/whatsapp.test.ts',
    })
  })
})
