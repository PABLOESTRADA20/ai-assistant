import { describe, expect, it } from 'vitest'
import { memoriesToJson, memoryExportFilename } from '@/app/lib/memory-export'
import type { MemoryRecord } from '@/app/types'

const memory: MemoryRecord = {
  id: '11111111-1111-4111-8111-111111111111',
  type: 'long_term',
  category: 'fact',
  content: 'al usuario le gusta el café',
  importance: 0.7,
  confidence: 0.9,
  tags: [],
  source: 'chat',
  isCompressed: false,
  createdAt: '2026-01-01T00:00:00.000Z',
}

describe('memory-export', () => {
  it('serializa solo lo visible con fecha y cantidad', () => {
    const json = JSON.parse(memoriesToJson([memory], new Date('2026-12-13T10:00:00Z')))

    expect(json).toEqual({
      exportedAt: '2026-12-13T10:00:00.000Z',
      count: 1,
      memories: [memory],
    })
  })

  it('exporta una lista vacía sin fallar', () => {
    const json = JSON.parse(memoriesToJson([]))

    expect(json.count).toBe(0)
    expect(json.memories).toEqual([])
  })

  it('genera un nombre ordenable con la fecha', () => {
    expect(memoryExportFilename(new Date('2026-12-13T23:59:59Z'))).toBe(
      'aria-memories-2026-12-13.json',
    )
  })
})
