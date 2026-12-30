/**
 * Metadatos de memoria compartidos entre cliente y servidor.
 *
 * Este módulo no importa Prisma a propósito: lo usan componentes de React
 * (`MemoryInspector`, `MessageBubble`) y también las rutas/herramientas del
 * servidor. Así las etiquetas y los topes viven en un solo sitio sin arrastrar
 * el cliente de base de datos al bundle del navegador.
 */

export const MEMORY_TYPES = {
  longTerm: 'long_term',
  episodic: 'episodic',
  factual: 'factual',
  procedural: 'procedural',
  semantic: 'semantic',
} as const

export const MEMORY_CATEGORIES = {
  preference: 'preference',
  knowledge: 'knowledge',
  event: 'event',
  skill: 'skill',
  fact: 'fact',
} as const

export const MEMORY_TYPE_VALUES = Object.values(MEMORY_TYPES)
export const MEMORY_CATEGORY_VALUES = Object.values(MEMORY_CATEGORIES)

export const MEMORY_TYPE_ERROR = `Tipo de memoria no válido. Usa: ${MEMORY_TYPE_VALUES.join(', ')}`
export const MEMORY_CATEGORY_ERROR = `Categoría no válida. Usa: ${MEMORY_CATEGORY_VALUES.join(', ')}`

export const MEMORY_TYPE_LABELS: Record<string, string> = {
  long_term: 'Largo plazo',
  episodic: 'Episódica',
  factual: 'Factual',
  procedural: 'Procedural',
  semantic: 'Semántica',
}

export const MEMORY_CATEGORY_LABELS: Record<string, string> = {
  preference: 'Preferencia',
  knowledge: 'Conocimiento',
  event: 'Evento',
  skill: 'Habilidad',
  fact: 'Hecho',
}

/** Tope de texto de una memoria. Debe permitir detalle útil sin volverse un documento. */
export const MEMORY_CONTENT_MAX = 4000

/** Tope de etiquetas por memoria y tope de etiquetas al normalizar. */
export const MEMORY_TAGS_MAX = 8

/** Valores por defecto al guardar desde el chat o el Inspector. */
export const MEMORY_DEFAULT_IMPORTANCE = 0.6
export const MEMORY_DEFAULT_CONFIDENCE = 0.75

export function isMemoryType(value: unknown): value is string {
  return typeof value === 'string' && (MEMORY_TYPE_VALUES as readonly string[]).includes(value)
}

export function isMemoryCategory(value: unknown): value is string {
  return typeof value === 'string' && (MEMORY_CATEGORY_VALUES as readonly string[]).includes(value)
}

/** Número finito dentro de [0, 1] (importancia, confianza). */
export function isUnitScore(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
}

/**
 * Limpia etiquetas: solo textos no vacíos, sin duplicados y como máximo 8.
 * Se usa en todas las puertas de escritura para que la API, las herramientas
 * y el núcleo guarden exactamente lo mismo.
 */
export function normalizeMemoryTags(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const tags: string[] = []
  for (const raw of value) {
    if (typeof raw !== 'string') continue
    const tag = raw.trim()
    if (!tag || tags.includes(tag)) continue
    tags.push(tag)
    if (tags.length >= MEMORY_TAGS_MAX) break
  }
  return tags
}

/** Campos mutables de una memoria que se auditan en `ChangeLog`. */
export interface MemorySnapshot {
  type: string
  category: string
  content: string
  importance: number
  confidence: number
  tags: string[]
  isCompressed: boolean
}

/** Copia solo los campos mutables de una memoria; es lo que se audita. */
export function memorySnapshot(m: MemorySnapshot): MemorySnapshot {
  return {
    type: m.type,
    category: m.category,
    content: m.content,
    importance: m.importance,
    confidence: m.confidence,
    tags: m.tags,
    // Se audita para que revert_change pueda restaurar también el archivado.
    isCompressed: m.isCompressed,
  }
}

/** Cambios válidos sobre una memoria (API PATCH y herramienta `update_memory`). */
export interface MemoryPatch {
  type?: string
  category?: string
  content?: string
  importance?: number
  confidence?: number
  tags?: string[]
  /** Archivar (true) o restaurar (false) una memoria sin borrarla. */
  isCompressed?: boolean
}

export interface MemoryPatchParse {
  patch: MemoryPatch
  error: string | null
}

/**
 * Valida y normaliza un parche de memoria. Es la única puerta de entrada para
 * PATCH `/api/memory/:id` y `update_memory`: así ambas rechazan los mismos
 * valores y guardan las mismas etiquetas limpias (sin vacíos, sin duplicados,
 * máximo 8) y el mismo contenido recortado.
 */
export function parseMemoryPatch(raw: unknown): MemoryPatchParse {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { patch: {}, error: 'El cuerpo debe ser un objeto JSON' }
  }
  const body = raw as Record<string, unknown>
  const patch: MemoryPatch = {}

  if (body.type !== undefined) {
    if (!isMemoryType(body.type)) return { patch: {}, error: MEMORY_TYPE_ERROR }
    patch.type = body.type
  }
  if (body.category !== undefined) {
    if (!isMemoryCategory(body.category)) return { patch: {}, error: MEMORY_CATEGORY_ERROR }
    patch.category = body.category
  }
  if (body.content !== undefined) {
    if (typeof body.content !== 'string' || !body.content.trim()) {
      return { patch: {}, error: 'El contenido de la memoria no puede quedar vacío' }
    }
    const content = body.content.trim()
    if (content.length > MEMORY_CONTENT_MAX) {
      return {
        patch: {},
        error: `El contenido supera el máximo de ${MEMORY_CONTENT_MAX} caracteres`,
      }
    }
    patch.content = content
  }
  if (body.importance !== undefined) {
    if (!isUnitScore(body.importance)) {
      return { patch: {}, error: 'importance debe ser un número entre 0 y 1' }
    }
    patch.importance = body.importance
  }
  if (body.confidence !== undefined) {
    if (!isUnitScore(body.confidence)) {
      return { patch: {}, error: 'confidence debe ser un número entre 0 y 1' }
    }
    patch.confidence = body.confidence
  }
  if (body.tags !== undefined) {
    if (!Array.isArray(body.tags)) {
      return { patch: {}, error: 'tags debe ser una lista de textos' }
    }
    patch.tags = normalizeMemoryTags(body.tags)
  }
  if (body.isCompressed !== undefined) {
    if (typeof body.isCompressed !== 'boolean') {
      return { patch: {}, error: 'isCompressed debe ser booleano' }
    }
    patch.isCompressed = body.isCompressed
  }

  if (Object.keys(patch).length === 0) {
    return { patch: {}, error: 'No indicaste ningún campo para cambiar' }
  }
  return { patch, error: null }
}
