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

/** Tope de texto de una memoria (una memoria es una frase, no un documento). */
export const MEMORY_CONTENT_MAX = 2000

/** Valores por defecto al guardar desde el chat o el Inspector. */
export const MEMORY_DEFAULT_IMPORTANCE = 0.6
export const MEMORY_DEFAULT_CONFIDENCE = 0.75
