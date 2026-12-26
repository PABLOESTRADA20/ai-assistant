import { afterEach, describe, expect, it, vi } from 'vitest'
import { extractMemories, heuristicExtract } from '@/app/lib/memory-extract'

/**
 * Tests unitarios del extractor de memorias.
 *
 * `heuristicExtract` es la red de seguridad cuando Groq falla o no devuelve
 * JSON: convierte un mensaje en hechos con categoría e importancia.
 */
describe('heuristicExtract', () => {
  it('detecta preferencias explícitas (importance 0.9)', () => {
    const out = heuristicExtract('Me gusta mucho programar en Python por las noches')
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ type: 'long_term', category: 'preference', importance: 0.9 })
    expect(out[0].content).toContain('Me gusta')
    expect(out[0].tags).toEqual(['preference'])
  })

  it('detecta disgustos con importance 0.85', () => {
    const out = heuristicExtract('Odio las reuniones largas de los lunes')
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ category: 'preference', importance: 0.85 })
  })

  it('detecta datos del entorno (herramientas de trabajo)', () => {
    const out = heuristicExtract('Trabajo con Docker y Kubernetes todo el día')
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ category: 'fact', importance: 0.75 })
  })

  it('detecta aprendizaje en curso', () => {
    const out = heuristicExtract('Quiero aprender Rust este año')
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ category: 'skill', importance: 0.8 })
  })

  it('detecta instrucciones de recordar y guarda el hecho, no la orden', () => {
    const out = heuristicExtract('Recuerda que mi cumpleaños es en junio')
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ category: 'fact', importance: 0.9 })
    expect(out[0].content).toBe('mi cumpleaños es en junio')
  })

  it('reconoce "guardá en memoria" y variantes con voseo', () => {
    const cases: [string, string][] = [
      ['Guardá en memoria que uso VS Code', 'uso VS Code'],
      ['Anotá que prefiero las reuniones por la tarde', 'prefiero las reuniones por la tarde'],
      ['No olvides que vivo en Madrid', 'vivo en Madrid'],
      ['Memorizá que mi stack es Next.js', 'mi stack es Next.js'],
    ]
    for (const [phrase, expected] of cases) {
      const out = heuristicExtract(phrase)
      expect(out.length, phrase).toBeGreaterThan(0)
      expect(
        out.some((m) => m.content === expected),
        `${phrase} → ${JSON.stringify(out.map((m) => m.content))}`,
      ).toBe(true)
    }
  })

  it('devuelve [] ante mensajes triviales o vacíos', () => {
    expect(heuristicExtract('¿Qué hora es?')).toEqual([])
    expect(heuristicExtract('hola, ¿cómo estás?')).toEqual([])
    expect(heuristicExtract('   ')).toEqual([])
    expect(heuristicExtract('')).toEqual([])
  })

  it('puede extraer varios hechos de un solo mensaje', () => {
    const out = heuristicExtract('Me gusta el té y estoy aprendiendo TypeScript')
    expect(out).toHaveLength(2)
    expect(out.map((m) => m.category).sort()).toEqual(['preference', 'skill'])
  })

  it('trunca el contenido a 220 caracteres', () => {
    const out = heuristicExtract(`Me gusta ${'x'.repeat(300)}`)
    expect(out).toHaveLength(1)
    expect(out[0].content.length).toBe(220)
  })

  it('siempre devuelve importance/confidence dentro de [0, 1]', () => {
    const out = heuristicExtract('Prefiero el tema oscuro')
    expect(out[0].importance).toBeGreaterThanOrEqual(0)
    expect(out[0].importance).toBeLessThanOrEqual(1)
    expect(out[0].confidence).toBeGreaterThanOrEqual(0)
    expect(out[0].confidence).toBeLessThanOrEqual(1)
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function mockGroq(content: string, ok = true) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok,
    json: async () => ({ choices: [{ message: { content } }] }),
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('extractMemories', () => {
  it('devuelve [] sin clave o sin texto (sin tocar la red)', async () => {
    expect(await extractMemories('', 'hola')).toEqual([])
    expect(await extractMemories('gsk_develop', '   ')).toEqual([])
    expect(await extractMemories('gsk_develop', '')).toEqual([])
  })

  it('pide JSON objeto con facts y sanitiza tipo, categoría, puntuaciones y etiquetas', async () => {
    const fetchMock = mockGroq(
      JSON.stringify({
        facts: [
          {
            type: 'factual',
            category: 'preference',
            content: '  al usuario le gusta el café  ',
            importance: 0.9,
            confidence: 0.8,
            tags: [' café ', '', 'café', 'bebida', 3],
          },
          {
            type: 'inventado',
            category: 'inventada',
            content: 'al usuario usa Neovim',
            importance: 7,
            confidence: -2,
            tags: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'],
          },
          { content: '   ' },
          42,
        ],
      }),
    )

    const facts = await extractMemories('gsk_test', 'Me gusta el café y uso Neovim')

    expect(facts).toEqual([
      {
        type: 'factual',
        category: 'preference',
        content: 'al usuario le gusta el café',
        importance: 0.9,
        confidence: 0.8,
        tags: ['café', 'bebida'],
      },
      {
        type: 'long_term',
        category: 'fact',
        content: 'al usuario usa Neovim',
        importance: 1,
        confidence: 0,
        tags: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'],
      },
    ])

    const [, init] = fetchMock.mock.calls[0]
    const body = JSON.parse(init.body)
    expect(body.response_format).toEqual({ type: 'json_object' })
    const system = body.messages[0].content
    expect(system).toContain('{"facts": [...]}')
    expect(system).toContain('{"facts": []}')
    expect(system).toContain('long_term')
    expect(system).toContain('preference')
  })

  it('acepta un array legado con cerca markdown y trunca al tope de contenido', async () => {
    mockGroq(
      '```json\n' +
        JSON.stringify([
          {
            type: 'semantic',
            category: 'skill',
            content: 'x'.repeat(2500),
          },
        ]) +
        '\n```',
    )

    const facts = await extractMemories('gsk_test', 'texto')

    expect(facts).toHaveLength(1)
    expect(facts[0].content).toHaveLength(2000)
    expect(facts[0].type).toBe('semantic')
    expect(facts[0].category).toBe('skill')
  })

  it('devuelve [] si falla la petición o la respuesta no es JSON válido', async () => {
    mockGroq('no es json', false)
    expect(await extractMemories('gsk_test', 'texto')).toEqual([])

    mockGroq('{roto')
    expect(await extractMemories('gsk_test', 'texto')).toEqual([])

    mockGroq('{"facts":[]}')
    expect(await extractMemories('gsk_test', 'texto')).toEqual([])
  })
})
