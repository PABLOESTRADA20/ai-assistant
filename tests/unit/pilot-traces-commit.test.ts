import { describe, expect, it } from 'vitest'
import { createTraceLogger, type PilotTrace } from '@/app/lib/pilot-traces'

const FULL_SHA = '3847c0b71a958546113ee235caa6342c584ea8a9'

function sink() {
  const lines: string[] = []
  return { lines, append: (line: string) => lines.push(line) }
}

describe('createTraceLogger con scrubText real', () => {
  it('preserva el SHA completo en claves de commit y no infla redacciones', () => {
    const out = sink()
    const trace = createTraceLogger(out).record({
      task: 'test-generation',
      prompt: 'diff de producción',
      output: 'propuesta',
      meta: {
        mode: 'batch',
        ref: '3847c0b',
        commit: FULL_SHA,
        baseCommit: FULL_SHA,
        parent: 'a11a0d4f57c7a7b51a76a1aebc3846679fb19256',
        note: FULL_SHA,
      },
    })
    const saved = JSON.parse(out.lines[0]) as PilotTrace

    expect(saved.meta).toMatchObject({
      ref: '3847c0b',
      commit: FULL_SHA,
      baseCommit: FULL_SHA,
      parent: 'a11a0d4f57c7a7b51a76a1aebc3846679fb19256',
    })
    expect(saved.meta.note).toBe('<hash>')
    expect(saved.redactions).toBe(1)
    expect(saved.byKind['long-hash']).toBe(1)
    expect(trace.meta.commit).toBe(FULL_SHA)
  })
})
