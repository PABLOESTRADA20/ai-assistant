import {
  isMemoryCategory,
  isMemoryType,
  MEMORY_CATEGORIES,
  MEMORY_CONTENT_MAX,
  MEMORY_CATEGORY_VALUES,
  MEMORY_TYPE_VALUES,
  MEMORY_TYPES,
  normalizeMemoryTags,
} from './memory-meta'

const GROQ_API = 'https://api.groq.com/openai/v1/chat/completions'

export interface ExtractedMemory {
  type: string
  category: string
  content: string
  importance: number
  confidence?: number
  tags?: string[]
}

const SYSTEM_PROMPT = `Eres el sistema de memoria de ARIA. Extraes del mensaje del usuario únicamente información PERMANENTE y valiosa de recordar a largo plazo: preferencias, hábitos, datos personales, hechos sobre su entorno y eventos importantes.

Reglas:
- Devuelve SIEMPRE un JSON válido con la forma {"facts": [...]}.
- Cada objeto dentro de "facts": {"type": "${MEMORY_TYPE_VALUES.join('"|"')}", "category": "${MEMORY_CATEGORY_VALUES.join('"|"')}", "content": string, "importance": 0-1, "tags": [string]}
- content en el mismo idioma del usuario, en 3ª persona referida al usuario ("al usuario le gusta..."), y como máximo ${MEMORY_CONTENT_MAX} caracteres.
- importance: 0.9 para preferencias explícitas ("me gusta", "prefiero", "no me gusta"), 0.7 hechos/hábitos, 0.5 eventos menores.
- Si el usuario pide explícitamente recordar, guardar o anotar algo ("recordá que...", "guardá en memoria...", "no olvides..."), SÍ debes extraerlo: guarda el hecho, no la orden (por ejemplo, "al usuario le gusta X", no "recordar que al usuario le gusta X").
- No extraigas comandos, preguntas o información trivial/efímera (qué plan quiere, qué hora es), salvo el pedido explícito anterior. Máximo 5 hechos.
- Si nada merece recordarse, devuelve {"facts": []}.`

/**
 * Extrae el JSON de la respuesta del modelo: bloque de código si lo hay, o el
 * primer objeto/array que aparezca tras texto explicativo.
 */
function sanitizeJson(text: string): string {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/)
  if (fenced) return fenced[1].trim()
  const trimmed = text.trim()
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return trimmed
  const objStart = trimmed.indexOf('{')
  const arrStart = trimmed.indexOf('[')
  const start =
    objStart >= 0 && (arrStart < 0 || objStart < arrStart) ? objStart : arrStart
  if (start < 0) return trimmed
  const close = trimmed[start] === '{' ? '}' : ']'
  const end = trimmed.lastIndexOf(close)
  return end > start ? trimmed.slice(start, end + 1) : trimmed
}

/** Puntuación finita acotada a [0, 1]; si no es número, usa el valor por defecto. */
function clampScore(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.max(0, Math.min(1, value))
}

function sanitizeExtracted(raw: unknown[]): ExtractedMemory[] {
  const out: ExtractedMemory[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const o = item as Record<string, unknown>
    const rawContent = typeof o.content === 'string' ? o.content.trim() : ''
    if (!rawContent) continue
    out.push({
      type: isMemoryType(o.type) ? o.type : MEMORY_TYPES.longTerm,
      category: isMemoryCategory(o.category) ? o.category : MEMORY_CATEGORIES.fact,
      content: rawContent.slice(0, MEMORY_CONTENT_MAX),
      importance: clampScore(o.importance, 0.5),
      confidence: clampScore(o.confidence, 0.6),
      tags: normalizeMemoryTags(o.tags),
    })
  }
  return out.slice(0, 5)
}

export async function extractMemories(apiKey: string, userContent: string): Promise<ExtractedMemory[]> {
  if (!apiKey || !userContent?.trim()) return []

  const res = await fetch(GROQ_API, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'openai/gpt-oss-20b',
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userContent.slice(0, 4000) },
      ],
      response_format: { type: 'json_object' },
      max_tokens: 600,
      temperature: 0.2,
    }),
  })

  if (!res.ok) return []
  const data = await res.json()
  const text = data.choices?.[0]?.message?.content
  if (!text) return []

  let parsed: unknown
  try {
    parsed = JSON.parse(sanitizeJson(text))
  } catch {
    return []
  }
  const facts =
    Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object'
        ? (parsed as { facts?: unknown }).facts
        : undefined
  return sanitizeExtracted(Array.isArray(facts) ? facts : [])
}

/** Quita el imperativo inicial ("recordá que", "guardá en memoria que"...). */
function stripMemoryCommand(text: string): string {
  const stripped = text
    .replace(
      /^\s*(?:por favor\s+)?(?:recuerda|record[aá]|acordate|no olvides|memoriz[aá]|guard[aá](?:\s+en\s+(?:la\s+)?memoria)?|anot[aá])\s+(?:que\s+)?/i,
      '',
    )
    .trim()
  return stripped || text
}

export function heuristicExtract(userContent: string): ExtractedMemory[] {
  const text = userContent.trim()
  if (!text) return []

  const out: ExtractedMemory[] = []
  const rules: {
    re: RegExp
    category: string
    importance: number
    confidence?: number
    stripCommand?: boolean
  }[] = [
    { re: /(me gusta|me encanta|prefiero|mi favorit(o|a))/i, category: 'preference', importance: 0.9 },
    { re: /(no me gusta|detesto|odio|tengo alergia a)/i, category: 'preference', importance: 0.85 },
    { re: /(uso |utilizo |trabajo con |trabajo en |mi (editor|stack|ide|sistema|proyecto|teléfono|empresa|puesto))/i, category: 'fact', importance: 0.75 },
    { re: /(estoy aprendiendo|quiero aprender|me estoy formando en)/i, category: 'skill', importance: 0.8 },
    {
      re: /(recuerda|record[aá]|acordate|no olvides|memoriz[aá]|guard[aá](?:\s+en\s+(?:la\s+)?memoria)?|anot[aá])\s+(?:que\s+)?/i,
      category: 'fact',
      importance: 0.9,
      confidence: 0.8,
      stripCommand: true,
    },
  ]

  for (const rule of rules) {
    if (rule.re.test(text)) {
      out.push({
        type: 'long_term',
        category: rule.category,
        content: (rule.stripCommand ? stripMemoryCommand(text) : text).slice(0, 220),
        importance: rule.importance,
        confidence: rule.confidence ?? 0.5,
        tags: [rule.category],
      })
    }
  }
  return out
}