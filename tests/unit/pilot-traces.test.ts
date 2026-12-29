import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/app/lib/scrub', () => ({
  scrubText: vi.fn((text: string) => {
    const matches = text.match(/SECRETO/g) ?? []
    return {
      text: text.replace(/SECRETO/g, '<clave>'),
      redactions: matches.length,
      byKind: matches.length ? { 'api-key': matches.length } : {},
    }
  }),
}))

import { scrubText } from '@/app/lib/scrub'
import { createTraceLogger, type PilotTrace } from '@/app/lib/pilot-traces'

const scrub = vi.mocked(scrubText)

function sink() {
  const lines: string[] = []
  return { lines, append: (line: string) => lines.push(line) }
}

function parse(line: string): PilotTrace {
  return JSON.parse(line) as PilotTrace
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('createTraceLogger', () => {
  it('anonimiza prompt, salida y herramientas antes de escribir JSONL', () => {
    const out = sink()
    const trace = createTraceLogger(out).record({
      task: 'test-generation',
      prompt: 'usuario SECRETO',
      output: 'respuesta SECRETO',
      tools: [{ name: 'git_diff', result: 'token SECRETO' }],
      verdict: 'needs-review',
    })

    expect(out.lines).toHaveLength(1)
    expect(out.lines[0].endsWith('\n')).toBe(true)
    const saved = parse(out.lines[0])
    expect(saved).toEqual(trace)
    expect(saved.prompt).toBe('usuario <clave>')
    expect(saved.output).toBe('respuesta <clave>')
    expect(saved.tools[0].result).toBe('token <clave>')
    expect(saved.redactions).toBe(3)
    expect(saved.byKind['api-key']).toBe(3)
    expect(out.lines[0]).not.toContain('SECRETO')
    expect(scrub).toHaveBeenCalled()
  })

  it('también limpia los metadatos anidados', () => {
    const out = sink()
    const trace = createTraceLogger(out).record({
      task: 'pr-summary',
      prompt: 'prompt',
      output: 'salida',
      meta: { token: 'SECRETO', nested: { clave: 'SECRETO' } },
    })

    expect(trace.meta).toEqual({ token: '<clave>', nested: { clave: '<clave>' } })
    expect(trace.redactions).toBe(2)
    expect(out.lines[0]).not.toContain('SECRETO')
  })

  it('veredicto y score ausentes o inválidos quedan como null', () => {
    const logger = createTraceLogger(sink())
    const sinVeredicto = logger.record({
      task: 'pr-summary',
      prompt: 'a',
      output: 'b',
    })
    const conNan = logger.record({
      task: 'pr-summary',
      prompt: 'a',
      output: 'b',
      score: Number.NaN,
    })

    expect(sinVeredicto.verdict).toBeNull()
    expect(sinVeredicto.score).toBeNull()
    expect(conNan.score).toBeNull()
  })

  it('recorta campos enormes y marca la traza como truncada', () => {
    const trace = createTraceLogger(sink()).record({
      task: 'pr-summary',
      prompt: 'a'.repeat(25_000),
      output: 'b',
    })

    expect(trace.prompt).toHaveLength(20_000)
    expect(trace.truncated).toBe(true)
  })

  it('suma las anonimizaciones hechas antes de enviar el prompt', () => {
    const trace = createTraceLogger(sink()).record({
      task: 'pr-summary',
      prompt: 'ya limpio',
      output: 'b',
      extraRedactions: 2,
      extraByKind: { email: 1, 'api-key': 1 },
    })

    expect(trace.redactions).toBe(2)
    expect(trace.byKind.email).toBe(1)
    expect(trace.byKind['api-key']).toBe(1)
    expect(scrub).toHaveBeenCalled()
  })

  it('usa el reloj inyectado para la marca de tiempo y el id', () => {
    const now = () => new Date('2026-11-19T10:20:30.000Z')
    const trace = createTraceLogger(sink()).record({
      task: 'pr-summary',
      prompt: 'a',
      output: 'b',
      now,
    })

    expect(trace.ts).toBe('2026-11-19T10:20:30.000Z')
    expect(trace.id).toContain('2026-11-19T10:20:30.000Z')
    expect(trace.id).toContain('pr-summary')
  })

  it('conserva los SHA de commit en los metadatos sin pasarlos por el anonimizador', () => {
    const full = 'a'.repeat(40)
    const short = 'ABCDEF1'
    const out = sink()
    const trace = createTraceLogger(out).record({
      task: 'test-generation',
      prompt: 'prompt',
      output: 'salida',
      meta: {
        mode: 'batch',
        ref: short,
        commit: full,
        baseCommit: full,
        parent: full,
        headCommit: short,
        note: 'SECRETO',
      },
    })

    expect(trace.meta).toEqual({
      mode: 'batch',
      note: '<clave>',
      ref: short,
      commit: full,
      baseCommit: full,
      parent: full,
      headCommit: short,
    })
    expect(trace.redactions).toBe(1)
    for (const [value] of scrub.mock.calls) {
      expect(value).not.toContain(full)
    }
    expect(out.lines[0]).toContain(full)
  })

  it('si un campo de commit no tiene forma de SHA se anonimiza igual', () => {
    const trace = createTraceLogger(sink()).record({
      task: 'test-generation',
      prompt: 'prompt',
      output: 'salida',
      meta: { ref: 'SECRETO', commit: 'no-es-un-sha', baseCommit: 12345 },
    })

    expect(trace.meta).toEqual({
      ref: '<clave>',
      commit: 'no-es-un-sha',
      baseCommit: 12345,
    })
    expect(trace.redactions).toBe(1)
  })
})
