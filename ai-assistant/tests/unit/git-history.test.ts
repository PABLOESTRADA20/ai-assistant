import { describe, expect, it } from 'vitest'
import {
  addedUnitTestFilesOf,
  isProductionFile,
  isTestPath,
  isUnitTestFile,
  normalizePath,
  parseGitLog,
  parseNameStatus,
  productionFilesOf,
  selectProductionCommits,
  stripPrefix,
  type GitCommitFiles,
  type NameStatusEntry,
} from '@/app/lib/git-history'

const SHA = 'a'.repeat(40)
const PARENT = 'b'.repeat(40)

function entry(status: string, path: string, extra: Partial<NameStatusEntry> = {}): NameStatusEntry {
  return { status, path, ...extra }
}

function commit(overrides: Partial<GitCommitFiles> = {}): GitCommitFiles {
  return {
    commit: SHA,
    short: 'aaaaaaa',
    parents: [PARENT],
    subject: 'feat: algo',
    date: '2026-12-01T10:00:00-03:00',
    entries: [
      entry('A', 'tests/unit/foo.test.ts'),
      entry('M', 'app/lib/foo.ts'),
    ],
    ...overrides,
  }
}

describe('parseNameStatus', () => {
  it('interpreta altas, cambios, renombres y copias', () => {
    const entries = parseNameStatus(
      [
        'A\tapp/lib/a.ts',
        'M\tapp/lib/b.ts',
        'R100\tapp/lib/old.ts\tapp/lib/new.ts',
        'C75\tapp/lib/base.ts\tapp/lib/copy.ts',
        'A\tapp\\lib\\win.ts',
        '',
        'basura',
      ].join('\n'),
    )

    expect(entries).toEqual([
      { status: 'A', path: 'app/lib/a.ts' },
      { status: 'M', path: 'app/lib/b.ts' },
      { status: 'R', path: 'app/lib/new.ts', oldPath: 'app/lib/old.ts', score: 100 },
      { status: 'C', path: 'app/lib/copy.ts', oldPath: 'app/lib/base.ts', score: 75 },
      { status: 'A', path: 'app/lib/win.ts' },
    ])
  })
})

describe('paths', () => {
  it('normaliza separadores y quita el prefijo del proyecto', () => {
    expect(normalizePath('.\\app\\lib\\foo.ts')).toBe('app/lib/foo.ts')
    expect(stripPrefix('ai-assistant/tests/unit/foo.test.ts', 'ai-assistant/')).toBe(
      'tests/unit/foo.test.ts',
    )
    expect(stripPrefix('ai-assistantx/tests/foo.test.ts', 'ai-assistant/')).toBe(
      'ai-assistantx/tests/foo.test.ts',
    )
    expect(stripPrefix('app/lib/foo.ts', '')).toBe('app/lib/foo.ts')
  })

  it('distingue tests unitarios, tests generales y código de producción', () => {
    expect(isUnitTestFile('tests/unit/foo.test.ts')).toBe(true)
    expect(isUnitTestFile('tests/unit/sub/foo.test.ts')).toBe(true)
    expect(isUnitTestFile('tests/unit/foo.spec.ts')).toBe(false)
    expect(isUnitTestFile('tests/integration/foo.test.ts')).toBe(false)

    expect(isTestPath('tests/unit/foo.test.ts')).toBe(true)
    expect(isTestPath('app/__tests__/foo.ts')).toBe(true)
    expect(isTestPath('app/lib/foo.spec.tsx')).toBe(true)
    expect(isTestPath('app/lib/foo.ts')).toBe(false)

    expect(isProductionFile('app/lib/foo.ts')).toBe(true)
    expect(isProductionFile('scripts/build.ts')).toBe(true)
    expect(isProductionFile('prisma/schema.prisma')).toBe(true)
    expect(isProductionFile('app/lib/foo.test.ts')).toBe(false)
    expect(isProductionFile('docs/README.md')).toBe(false)
    expect(isProductionFile('package.json')).toBe(false)
  })
})

describe('filtros de commits', () => {
  it('extrae solo archivos de producción y tests unitarios agregados', () => {
    const entries = [
      entry('A', 'tests/unit/foo.test.ts'),
      entry('M', 'tests/unit/existing.test.ts'),
      entry('M', 'app/lib/foo.ts'),
      entry('A', 'app/lib/bar.ts'),
      entry('D', 'app/lib/old.ts'),
      entry('M', 'package.json'),
      entry('A', 'docs/nota.md'),
    ]
    expect(productionFilesOf(entries)).toEqual(['app/lib/foo.ts', 'app/lib/bar.ts'])
    expect(addedUnitTestFilesOf(entries)).toEqual(['tests/unit/foo.test.ts'])
  })

  it('descarta merges, commits raíz, duplicados y commits sin producción', () => {
    const onlyTests = commit({
      commit: 'c'.repeat(40),
      entries: [entry('A', 'tests/unit/solo.test.ts')],
    })
    const onlyDocs = commit({
      commit: 'd'.repeat(40),
      entries: [
        entry('A', 'tests/unit/docs.test.ts'),
        entry('M', 'README.md'),
      ],
    })
    const merge = commit({ commit: 'e'.repeat(40), parents: [PARENT, 'f'.repeat(40)] })
    const root = commit({ commit: '1'.repeat(40), parents: [] })
    const duplicate = commit({ commit: SHA.toUpperCase(), short: 'aaaaaaa' })

    const selected = selectProductionCommits([commit(), duplicate, onlyTests, onlyDocs, merge, root])

    expect(selected).toHaveLength(1)
    expect(selected[0]).toMatchObject({
      commit: SHA,
      parent: PARENT,
      productionFiles: ['app/lib/foo.ts'],
    })
  })
})

describe('parseGitLog', () => {
  it('separa registros, campos y padres múltiples', () => {
    const output = [
      `${SHA}\x00aaaaaaa\x00${PARENT} ${'c'.repeat(40)}\x002026-12-01T10:00:00-03:00\x00feat: algo nuevo\x1e`,
      `\n${'d'.repeat(40)}\x00ddddddd\x00\x002026-12-02T10:00:00-03:00\x00root\x1e`,
      '\nbasura sin campos\x1e',
    ].join('')

    expect(parseGitLog(output)).toEqual([
      {
        commit: SHA,
        short: 'aaaaaaa',
        parents: [PARENT, 'c'.repeat(40)],
        date: '2026-12-01T10:00:00-03:00',
        subject: 'feat: algo nuevo',
      },
      {
        commit: 'd'.repeat(40),
        short: 'ddddddd',
        parents: [],
        date: '2026-12-02T10:00:00-03:00',
        subject: 'root',
      },
    ])
  })
})
