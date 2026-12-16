import { describe, expect, it } from 'vitest'
import {
  batchMeta,
  isBatchProcessed,
  parseBatchOptions,
  processedBatchRefs,
  selectBatchCandidates,
  selectBatchQueue,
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
  })
})
