import { describe, expect, it } from 'vitest'
import {
  batchMeta,
  batchVariantKey,
  batchWorkItems,
  isBatchProcessed,
  isBatchVariantProcessed,
  parseBatchOptions,
  processedBatchRefs,
  processedBatchVariants,
  selectBatchCandidates,
  selectBatchQueue,
  selectBatchVariantQueue,
} from '@/app/lib/pilot-batch'
import type { GitCommitFiles, ProductionCommit } from '@/app/lib/git-history'
import type { PilotTrace } from '@/app/lib/pilot-traces'

const SHA = 'a'.repeat(40)
const PARENT = 'b'.repeat(40)

function commit(overrides: Partial<GitCommitFiles> = {}): GitCommitFiles {
  return {
    commit: SHA,
    short: 'aaaaaaa',
    parents: [PARENT],
    subject: 'feat: cambio',
    date: '2026-12-01T10:00:00-03:00',
    entries: [{ status: 'M', path: 'app/lib/foo.ts' }],
    ...overrides,
  }
}

function production(overrides: Partial<ProductionCommit> = {}): ProductionCommit {
  return {
    commit: SHA,
    short: 'aaaaaaa',
    parents: [PARENT],
    parent: PARENT,
    subject: 'feat: cambio',
    date: '2026-12-01T10:00:00-03:00',
    productionFiles: ['app/lib/foo.ts'],
    ...overrides,
  }
}

function trace(overrides: Partial<PilotTrace> = {}): PilotTrace {
  return {
    id: 'traza-1',
    ts: '2026-12-01T10:00:00.000Z',
    task: 'test-generation',
    repo: 'owner/repo',
    prompt: 'prompt',
    tools: [],
    output: 'salida',
    verdict: null,
    score: null,
    redactions: 0,
    byKind: {},
    truncated: false,
    meta: { mode: 'batch' },
    ...overrides,
  }
}

describe('parseBatchOptions', () => {
  it('usa valores seguros por defecto: sin red y solo test-generation', () => {
    const options = parseBatchOptions([])
    expect(options).toMatchObject({
      dryRun: false,
      live: false,
      limit: 10,
      task: 'test-generation',
      outPath: 'data/traces/pilot.jsonl',
      refs: [],
      from: null,
      to: null,
      perFile: false,
    })
  })

  it('activa variantes por archivo solo con --per-file', () => {
    expect(parseBatchOptions(['--per-file']).perFile).toBe(true)
    expect(parseBatchOptions(['--dry', '--per-file', '--limit=5'])).toMatchObject({
      dryRun: true,
      perFile: true,
      limit: 5,
    })
  })

  it('acepta banderas de ejecución, rango, refs y modelo', () => {
    const options = parseBatchOptions([
      '--dry',
      '--live',
      '--limit=25',
      '--model=llama-3.1-8b-instant',
      '--max-tokens=900',
      '--retries=2',
      '--from=abc123',
      '--to',
      'def456',
      '--refs=abc123,def456',
      '--ref',
      'ghi789,abc123',
      '--out=datos/trazas.jsonl',
      '--task=test-generation',
    ])
    expect(options).toMatchObject({
      dryRun: true,
      live: true,
      limit: 25,
      model: 'llama-3.1-8b-instant',
      maxTokens: 900,
      retries: 2,
      from: 'abc123',
      to: 'def456',
      refs: ['abc123', 'def456', 'ghi789'],
      outPath: 'datos/trazas.jsonl',
    })
  })

  it('no permite otras tareas ni límites fuera de rango', () => {
    expect(() => parseBatchOptions(['--task=pr-summary'])).toThrow(/test-generation/)
    expect(() => parseBatchOptions(['--limit=0'])).toThrow(/limit/)
    expect(() => parseBatchOptions(['--limit=51'])).toThrow(/50/)
    expect(() => parseBatchOptions(['--max-tokens=99'])).toThrow(/max-tokens/)
    expect(() => parseBatchOptions(['--retries=6'])).toThrow(/retries/)
  })
})

describe('selección y reanudación del lote', () => {
  it('solo candidatos con cambios de producción', () => {
    const docs = commit({ commit: 'c'.repeat(40), entries: [{ status: 'M', path: 'README.md' }] })
    const tests = commit({
      commit: 'd'.repeat(40),
      entries: [{ status: 'A', path: 'tests/unit/x.test.ts' }],
    })
    const merge = commit({ commit: 'e'.repeat(40), parents: [PARENT, 'f'.repeat(40)] })
    const selected = selectBatchCandidates([commit(), docs, tests, merge])
    expect(selected.map((item) => item.commit)).toEqual([SHA])
    expect(selected[0].parent).toBe(PARENT)
  })

  it('reconoce refs procesadas por ref o commit, solo en test-generation', () => {
    const refs = processedBatchRefs([
      trace({ meta: { ref: 'aaaaaaa' } }),
      trace({ meta: { commit: SHA.toUpperCase() } }),
      trace({ task: 'pr-summary', meta: { ref: 'bbbbbbb' } }),
      trace({ meta: { baseCommit: 'ccccccc' } }),
      trace({ meta: { ref: 'no-es-sha' } }),
    ])

    expect(refs).toEqual(new Set(['aaaaaaa', SHA]))
    expect(isBatchProcessed(production(), refs)).toBe(true)
    expect(
      isBatchProcessed(production({ commit: 'c'.repeat(40), short: 'ccccccc' }), refs),
    ).toBe(false)
  })

  it('saltea procesados, corta por limit y reporta cuántos saltó', () => {
    const candidates = [
      production({ commit: 'a'.repeat(40), short: 'aaaaaaa' }),
      production({ commit: 'b'.repeat(40), short: 'bbbbbbb' }),
      production({ commit: 'c'.repeat(40), short: 'ccccccc' }),
    ]
    const processed = new Set(['aaaaaaa'])
    const queue = selectBatchQueue(candidates, processed, 1)

    expect(queue.candidates).toHaveLength(3)
    expect(queue.skipped).toBe(1)
    expect(queue.pending.map((item) => item.short)).toEqual(['bbbbbbb', 'ccccccc'])
    expect(queue.selected.map((item) => item.short)).toEqual(['bbbbbbb'])
  })

  it('los metadatos apuntan al árbol del commit que introdujo el cambio', () => {
    const meta = batchMeta(production(), 'llama-3.1-8b-instant')
    expect(meta).toMatchObject({
      mode: 'batch',
      source: 'git-history',
      model: 'llama-3.1-8b-instant',
      ref: 'aaaaaaa',
      commit: SHA,
      baseCommit: SHA,
      parent: PARENT,
    })
    expect('variant' in meta).toBe(false)
  })
})

describe('variantes enfocadas por archivo', () => {
  const multi = production({
    productionFiles: ['app/lib/foo.ts', 'app/lib/bar.ts'],
  })

  it('planifica el diff completo y una variante por archivo solo si hay varios', () => {
    const items = batchWorkItems(multi, true)
    expect(items.map((item) => batchVariantKey(item))).toEqual([
      'full',
      'file:app/lib/foo.ts',
      'file:app/lib/bar.ts',
    ])
    expect(items.map((item) => item.files)).toEqual([
      ['app/lib/foo.ts', 'app/lib/bar.ts'],
      ['app/lib/foo.ts'],
      ['app/lib/bar.ts'],
    ])
    expect(batchWorkItems(multi, false)).toHaveLength(1)
    expect(batchWorkItems(production(), true).map((item) => item.variant)).toEqual(['full'])
  })

  it('reanuda por commit y variante sin confundir completo con enfocado', () => {
    const processed = processedBatchVariants([
      trace({ meta: { ref: 'aaaaaaa', commit: SHA } }),
      trace({
        meta: {
          ref: 'aaaaaaa',
          commit: SHA,
          variant: 'file',
          focusFile: 'app/lib/foo.ts',
        },
      }),
      trace({
        task: 'pr-summary',
        meta: { ref: 'aaaaaaa', variant: 'file', focusFile: 'app/lib/bar.ts' },
      }),
    ])

    expect(isBatchVariantProcessed(multi, 'full', processed)).toBe(true)
    expect(isBatchVariantProcessed(multi, 'file:app/lib/foo.ts', processed)).toBe(true)
    expect(isBatchVariantProcessed(multi, 'file:app/lib/bar.ts', processed)).toBe(false)
    expect(processed.get(SHA)).toEqual(new Set(['full', 'file:app/lib/foo.ts']))
  })

  it('la cola por defecto conserva el comportamiento de una propuesta por commit', () => {
    const candidates = [
      production({ commit: 'a'.repeat(40), short: 'aaaaaaa' }),
      production({ commit: 'b'.repeat(40), short: 'bbbbbbb' }),
    ]
    const traces = [trace({ meta: { ref: 'aaaaaaa' } })]
    const queue = selectBatchVariantQueue(candidates, traces, 1, false)

    expect(queue.processedCommits).toBe(1)
    expect(queue.pending.map((item) => item.candidate.short)).toEqual(['bbbbbbb'])
    expect(queue.selected.map((item) => item.candidate.short)).toEqual(['bbbbbbb'])
    expect(queue.selected[0].variant).toBe('full')
  })

  it('con --per-file suma variantes ya pendientes de commits procesados y corta por llamada', () => {
    const candidates = [
      production({ commit: 'a'.repeat(40), short: 'aaaaaaa', productionFiles: ['app/lib/a.ts', 'app/lib/b.ts'] }),
      production({ commit: 'b'.repeat(40), short: 'bbbbbbb', productionFiles: ['app/lib/c.ts', 'app/lib/d.ts'] }),
      production({ commit: 'c'.repeat(40), short: 'ccccccc' }),
    ]
    const traces = [
      trace({ meta: { ref: 'aaaaaaa', commit: 'a'.repeat(40) } }),
      trace({ meta: { ref: 'c'.repeat(40), commit: 'c'.repeat(40) } }),
    ]
    const queue = selectBatchVariantQueue(candidates, traces, 3, true)

    expect(queue.processedCommits).toBe(1)
    expect(queue.pending).toHaveLength(5)
    expect(queue.pendingCommits).toBe(2)
    expect(queue.selected.map((item) => [item.candidate.short, batchVariantKey(item)])).toEqual([
      ['aaaaaaa', 'file:app/lib/a.ts'],
      ['aaaaaaa', 'file:app/lib/b.ts'],
      ['bbbbbbb', 'full'],
    ])
  })

  it('marca la variante y el archivo enfocado en los metadatos', () => {
    const focused = batchMeta(production(), 'modelo', {
      variant: 'file',
      focusFile: 'app/lib/foo.ts',
    })
    expect(focused).toMatchObject({
      variant: 'file',
      focusFile: 'app/lib/foo.ts',
      baseCommit: SHA,
      commit: SHA,
    })

    const full = batchMeta(production(), 'modelo', { variant: 'full', focusFile: null })
    expect(full.variant).toBe('full')
    expect('focusFile' in full).toBe(false)
  })
})
