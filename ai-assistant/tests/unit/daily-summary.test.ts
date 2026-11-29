import { describe, expect, it } from 'vitest'
import { renderDailySummary, type DailySummaryData } from '@/app/lib/daily-summary'

describe('renderDailySummary', () => {
  it('genera 7 parámetros para el template y lista los PRs', () => {
    const data: DailySummaryData = {
      repos: [
        {
          repo: 'owner/repo',
          changes: [
            {
              number: 42,
              title: 'fix: arranque',
              url: 'https://example.test/pr/42',
              author: 'pablo',
              createdAt: '2026-11-29T00:00:00Z',
              updatedAt: '2026-11-29T00:00:00Z',
              draft: false,
              ci: 'success',
            },
          ],
        },
      ],
      pending: [{ title: 'Chat', question: '¿Seguimos con la Fase 9?', updatedAt: new Date() }],
      commitments: [{ content: 'Revisar el PR 42', due: '2026-11-30' }],
    }

    const rendered = renderDailySummary(data)

    expect(rendered.templateParams).toHaveLength(7)
    expect(rendered.templateParams[1]).toBe('1')
    expect(rendered.fullText).toContain('#42 fix: arranque')
    expect(rendered.fullText).toContain('¿Seguimos con la Fase 9?')
    expect(rendered.fullText).toContain('Revisar el PR 42 (para 2026-11-30)')
  })

  it('muestra mensaje de todo al día cuando no hay datos', () => {
    const data: DailySummaryData = { repos: [], pending: [], commitments: [] }
    const rendered = renderDailySummary(data)

    expect(rendered.templateParams[1]).toBe('0')
    expect(rendered.fullText).toContain('Todo al día')
  })
})
