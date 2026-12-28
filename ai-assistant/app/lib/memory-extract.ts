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

/** Límite para no dejar colgada la respuesta del chat si Groq no contesta. */
const EXTRACT_TIMEOUT_MS = 8000

export async function extractMemories(apiKey: string, userContent: string): Promise<ExtractedMemory[]> {
  if (!apiKey || !userContent?.trim()) return []

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), EXTRACT_TIMEOUT_MS)
  try {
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
      signal: controller.signal,
    })

    if (!res.ok) return []
    const data = await res.json()
    const text = data?.choices?.[0]?.message?.content
    if (typeof text !== 'string' || !text) return []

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
  } catch (err) {
    // Red caída, timeout o JSON ilegible: la extracción es opcional y quien
    // llama puede caer a la heurística.
    console.warn('Extracción de memoria falló; se continúa sin hechos del modelo:', err)
    return []
  } finally {
    clearTimeout(timer)
  }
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

/** Orden explícita de olvidar: no es un hecho que deba guardarse. */
const FORGET_COMMAND_RE =
  /^\s*(?:por favor\s+)?(?:olvid(?:a|á|ate|áte)|borr(?:a|á)|elimin(?:a|á))(?=\s|$|[.,!?])/i

/** Detección de negación de preferencia (se evalúa antes que la positiva). */
const NEGATIVE_PREFERENCE_RE = /(no me gusta|no me gustan|detesto|odio|tengo alergia a)/i

const MEMORY_COMMAND_RE =
  /^\s*(?:por favor\s+)?(?:recuerda|record[aá]|acordate|no olvides|memoriz[aá]|guard[aá](?:\s+en\s+(?:la\s+)?memoria)?|anot[aá])\s+(?:que\s+)?/i

export function heuristicExtract(userContent: string): ExtractedMemory[] {
  const raw = userContent.trim()
  if (!raw) return []
  // "Olvidá que..." pide borrar, no guardar: no debe generar hechos.
  if (FORGET_COMMAND_RE.test(raw)) return []

  // Se quita la orden inicial antes de aplicar las reglas para que
  // "Recuerda que me gusta el café" no genere dos hechos casi idénticos.
  const isCommand = MEMORY_COMMAND_RE.test(raw)
  const text = stripMemoryCommand(raw)
  if (!text) return []

  const out: ExtractedMemory[] = []
  const negated = NEGATIVE_PREFERENCE_RE.test(text)
  const rules: {
    re: RegExp
    category: string
    importance: number
    skip?: boolean
  }[] = [
    {
      re: NEGATIVE_PREFERENCE_RE,
      category: 'preference',
      importance: 0.85,
    },
    {
      re: /(me gusta|me encanta|prefiero|mi favorit(o|a))/i,
      category: 'preference',
      importance: 0.9,
      skip: negated,
    },
    {
      re: /(uso |utilizo |trabajo con |trabajo en |mi (editor|stack|ide|sistema|proyecto|teléfono|empresa|puesto))/i,
      category: 'fact',
      importance: 0.75,
    },
    {
      re: /(estoy aprendiendo|quiero aprender|me estoy formando en)/i,
      category: 'skill',
      importance: 0.8,
    },
  ]

  for (const rule of rules) {
    if (rule.skip || !rule.re.test(text)) continue
    const content = text.slice(0, 220)
    const existing = out.find((m) => m.content === content)
    if (existing) {
      // Varias reglas para el mismo texto: se conserva la categoría de la
      // primera (más específica) y se refuerza con la importancia mayor.
      existing.importance = Math.max(existing.importance, rule.importance)
      existing.confidence = Math.max(existing.confidence ?? 0, 0.5)
      continue
    }
    out.push({
      type: 'long_term',
      category: rule.category,
      content,
      importance: rule.importance,
      confidence: 0.5,
      tags: [rule.category],
    })
  }

  // Orden explícita de recordar: si las reglas de contenido ya extrajeron
  // hechos, se refuerzan (no se duplica el mismo texto); si no, se guarda el
  // texto sin la orden como hecho genérico.
  if (isCommand) {
    if (out.length === 0) {
      out.push({
        type: 'long_term',
        category: 'fact',
        content: text.slice(0, 220),
        importance: 0.9,
        confidence: 0.8,
        tags: ['fact'],
      })
    } else {
      for (const fact of out) {
        fact.importance = Math.max(fact.importance, 0.9)
        fact.confidence = Math.max(fact.confidence ?? 0, 0.8)
      }
    }
  }
  return out
}