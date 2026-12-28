import { v4 as uuidv4 } from 'uuid'
import { Prisma } from '../generated/prisma/client'
import { prisma } from './prisma'
import { embed } from './llm-embed'
import { clamp01, round01 } from './num'
import {
  isMemoryCategory,
  isMemoryType,
  isUnitScore,
  MEMORY_CATEGORIES,
  MEMORY_CATEGORY_ERROR,
  MEMORY_CONTENT_MAX,
  MEMORY_TYPE_ERROR,
  MEMORY_TYPES,
  normalizeMemoryTags,
  type MemoryPatch,
} from './memory-meta'
import { normalizeLexical, orFuse } from './search-fusion'
import type { MemoryConflict, MemoryConflictReason, MemoryMatch } from '@/app/types'

// Se reexportan desde `memory.ts` para no romper a quien ya las importaba de
// aquí; los componentes de cliente las leen directamente de `memory-meta`.
export { MEMORY_CATEGORIES, MEMORY_TYPES }

const DEDUPE_THRESHOLD = 0.92

/**
 * Umbral para avisar de una posible contradicción. Es más bajo que el de
 * deduplicación porque dos frases pueden hablar de lo mismo sin ser idénticas.
 * No se archiva nada automáticamente: solo se avisa y el usuario decide.
 */
const CONFLICT_THRESHOLD = 0.82
const CONFLICT_LIMIT = 3
const NEIGHBOR_LIMIT = 5

/**
 * Heurística conservadora: una negación de un lado y no del otro, una marca
 * explícita de cambio o un valor distinto para el mismo dato (p. ej. "mi color
 * favorito es azul" frente a "… es rojo"). Evita falsos positivos como "me
 * gusta el café" frente a "me gusta el té", que son preferencias compatibles.
 *
 * `sin` no cuenta como negación (aparece en complementos como "sin azúcar") y
 * "no solo" tampoco (es una suma, no una negación). Las marcas de cambio
 * incluyen verbos frecuentes ("me mudé", "dejé de", "cambié", "pasé a/de",
 * "empecé/comencé a", "renuncié", "terminé") además de los adverbios, y
 * toleran que el usuario escriba sin tildes ("cambie", "mude", "deje"...).
 */
const NEGATION_RE =
  /(?:^|\s)(?:no(?!\s+(?:solo|sólo|solamente))|nunca|jamás|jamas|ningún|ningun|ninguna|tampoco)(?=\s|$)/i
const CHANGE_RE =
  /(?:^|\s)(?:ahora|actualmente|en realidad|ya no|desde ahora|a partir de ahora|cambi(?:é|e|aste|ó|o|amos|aron|ado|ada|ando)|mud(?:é|e|aste|ó|o|amos|aron)|dej(?:é|e|aste|ó|o|amos|aron) de|pas(?:é|e|aste|ó|o|amos|aron) (?:a|de)|empec(?:é|e|aste|ó|o|amos|aron) a|comenc(?:é|e|aste|ó|o|amos|aron) a|renunci(?:é|e|aste|ó|o|amos|aron)|termin(?:é|e|aste|ó|o|amos|aron))(?=\s|$)/i

const VALUE_ARTICLE_RE = /^(?:el|la|los|las|un|una|unos|unas)\s+/i

/** Normaliza un valor para comparar (minúsculas, sin tildes ni artículo inicial). */
function normalizeValueText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[.!?]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(VALUE_ARTICLE_RE, '')
    .trim()
}

/** Extrae "mi <tema> favorito/a es <valor>" si el texto tiene esa forma. */
function favoriteFact(text: string): { subject: string; value: string } | null {
  const match = text.match(/\bmi\s+([^.,;!?]+?)\s+favorit[oa]\s+(?:es|son)\s+([^.,;!?]+)/i)
  if (!match) return null
  const subject = normalizeValueText(match[1])
  const value = normalizeValueText(match[2])
  if (!subject || !value) return null
  return { subject, value }
}

/** Números presentes en un texto, normalizados y ordenados. */
function numbersIn(text: string): string[] {
  const matches = text.match(/\d+(?:[.,]\d+)?/g) ?? []
  return [...new Set(matches.map((n) => n.replace(',', '.')))].sort()
}

/**
 * Decide si dos textos parecidos podrían contradecirse. Devuelve el motivo o
 * `null` si no hay una señal clara.
 */
export function detectConflictReason(
  newContent: string,
  oldContent: string
): MemoryConflictReason | null {
  const next = newContent.trim()
  const prev = oldContent.trim()
  if (!next || !prev) return null

  const nextNegated = NEGATION_RE.test(next)
  const prevNegated = NEGATION_RE.test(prev)
  if (nextNegated !== prevNegated) return 'negation'
  if (CHANGE_RE.test(next) || CHANGE_RE.test(prev)) return 'change'

  const nextFavorite = favoriteFact(next)
  const prevFavorite = favoriteFact(prev)
  if (
    nextFavorite &&
    prevFavorite &&
    nextFavorite.subject === prevFavorite.subject &&
    nextFavorite.value !== prevFavorite.value
  ) {
    return 'value'
  }

  const nextNumbers = numbersIn(next)
  const prevNumbers = numbersIn(prev)
  if (
    nextNumbers.length > 0 &&
    prevNumbers.length > 0 &&
    nextNumbers.join(',') !== prevNumbers.join(',')
  ) {
    return 'value'
  }

  return null
}

/** Cuanto sube una memoria cada vez que se usa para responder. */
const REINFORCE_IMPORTANCE = 0.05
const REINFORCE_CONFIDENCE = 0.03

export interface MemoryInput {
  type: string
  category: string
  content: string
  importance?: number
  confidence?: number
  tags?: string[]
  source?: string
  /**
   * Omite la búsqueda de duplicados y conflictos (solo inserta con su vector).
   * Lo usa el espejo de notas para no fusionar una nota con una memoria parecida.
   */
  skipDedupe?: boolean
}

export interface StoredMemory {
  id: string
  type: string
  category: string
  content: string
  importance: number
  confidence: number
  tags: string[]
  source: string
  isCompressed: boolean
  createdAt: Date
  similarity?: number
  /**
   * true si la memoria se guardó sin embedding (cuota de Workers AI agotada).
   * Sigue apareciendo en el listado y en la búsqueda por filtros, pero no en
   * la búsqueda semántica hasta que se reindexe.
   */
  embeddingPending?: boolean
  /** true si se reforzó una memoria casi idéntica en vez de crear otra. */
  merged?: boolean
  /** Vía por la que entró a los resultados (solo en búsqueda híbrida). */
  match?: MemoryMatch
  /** Memorias parecidas que podrían contradecir a esta (solo al crearla). */
  conflicts?: MemoryConflict[]
}

/** Fila de la consulta de vecinos: memoria completa + similitud coseno. */
type MemoryNeighborRow = {
  id: string
  type: string
  category: string
  content: string
  importance: number
  confidence: number
  tags: unknown
  source: string
  isCompressed: boolean
  createdAt: Date
  similarity: number
}

function toTags(json: unknown): string[] {
  if (Array.isArray(json)) return json.filter((t): t is string => typeof t === 'string')
  return []
}

function toStored(row: {
  id: string
  type: string
  category: string
  content: string
  importance: number
  confidence: number
  tags: unknown
  source: string
  isCompressed: boolean
  createdAt: Date
  similarity?: number
}): StoredMemory {
  return {
    id: row.id,
    type: row.type,
    category: row.category,
    content: row.content,
    importance: row.importance,
    confidence: row.confidence,
    tags: toTags(row.tags),
    source: row.source,
    isCompressed: row.isCompressed,
    createdAt: row.createdAt,
    ...(row.similarity !== undefined ? { similarity: round01(row.similarity) } : {}),
  }
}

async function getMemoryById(id: string): Promise<StoredMemory> {
  const row = await prisma.memory.findUnique({ where: { id } })
  if (!row) throw new Error('Memoria no encontrada')
  return toStored(row)
}

/**
 * Igual que `getMemoryById` pero devuelve `null` en vez de lanzar. Lo usan las
 * herramientas de modificación (`update_memory`) para comprobar que la memoria
 * existe antes de tocar nada y para guardar el valor anterior.
 */
export async function findMemoryById(id: string): Promise<StoredMemory | null> {
  const row = await prisma.memory.findUnique({ where: { id } })
  return row ? toStored(row) : null
}

export async function createMemory(input: MemoryInput): Promise<StoredMemory> {
  const content = input.content.trim()
  if (!content) throw new Error('Contenido vacío')
  if (content.length > MEMORY_CONTENT_MAX) {
    throw new Error(`El contenido supera el máximo de ${MEMORY_CONTENT_MAX} caracteres`)
  }
  if (!isMemoryType(input.type)) throw new Error(MEMORY_TYPE_ERROR)
  if (!isMemoryCategory(input.category)) throw new Error(MEMORY_CATEGORY_ERROR)

  const importance = clamp01(input.importance ?? 0.5)
  const confidence = clamp01(input.confidence ?? 0.5)
  const tags = normalizeMemoryTags(input.tags)

  // El embedding es deseable pero no imprescindible: si Workers AI agotó la
  // cuota, la memoria se guarda igual con `embedding = NULL`. El listado y los
  // filtros la ven; la búsqueda semántica la ignora hasta `db:reindex`.
  let vec: string | null = null
  try {
    vec = await embed(`passage: ${content}`)
  } catch (err) {
    console.warn('Memory embedding no disponible; se guarda sin vector:', err)
  }

  let conflicts: MemoryConflict[] = []

  if (vec && !input.skipDedupe) {
    const neighbors = await prisma.$queryRaw<MemoryNeighborRow[]>`
      SELECT "id", "type", "category", "content", "importance", "confidence",
             "tags", "source", "isCompressed", "createdAt",
             1 - (embedding <=> ${vec}::vector) AS similarity
      FROM "Memory"
      WHERE embedding IS NOT NULL
        AND "isCompressed" = false
      ORDER BY embedding <=> ${vec}::vector
      LIMIT ${NEIGHBOR_LIMIT}
    `

    const best = neighbors[0]
    if (best && best.similarity >= DEDUPE_THRESHOLD) {
      // Ya existe una memoria casi identica: se refuerza en vez de duplicarla.
      // Las etiquetas se unen para no perder contexto al fusionar.
      const mergedTags = normalizeMemoryTags([...toTags(best.tags), ...tags])
      await prisma.$executeRaw`
        UPDATE "Memory"
        SET "importance" = ${Math.max(best.importance, importance)},
            "confidence" = ${Math.max(best.confidence, confidence)},
            "tags" = ${JSON.stringify(mergedTags)}::jsonb,
            "updatedAt" = NOW()
        WHERE "id" = ${best.id}
      `
      return { ...(await getMemoryById(best.id)), merged: true }
    }

    // Si no es duplicado, se avisa de las memorias parecidas que podrían haber
    // quedado obsoletas. No se archiva nada solo: el usuario decide.
    conflicts = neighbors
      .filter((row) => row.similarity >= CONFLICT_THRESHOLD)
      .flatMap((row) => {
        const reason = detectConflictReason(content, row.content)
        return reason
          ? [
              {
                id: row.id,
                type: row.type,
                category: row.category,
                content: row.content,
                similarity: round01(row.similarity),
                reason,
              },
            ]
          : []
      })
      .slice(0, CONFLICT_LIMIT)
  }

  const id = uuidv4()
  await prisma.$executeRaw`
    INSERT INTO "Memory"
      ("id", "type", "category", "content", "importance", "confidence", "tags", "source", "embedding", "createdAt", "updatedAt")
    VALUES
      (${id}, ${input.type}, ${input.category}, ${content}, ${importance}, ${confidence},
       ${JSON.stringify(tags)}::jsonb, ${input.source ?? 'conversation'}, ${vec}::vector, NOW(), NOW())
  `
  const stored = await getMemoryById(id)
  return {
    ...stored,
    ...(vec ? {} : { embeddingPending: true }),
    ...(conflicts.length > 0 ? { conflicts } : {}),
  }
}

/**
 * Edita una memoria existente. Si cambia el contenido se recalcula su embedding
 * (el campo es `Unsupported` en Prisma, por eso el embedding se escribe con SQL
 * crudo). Editar a mano tambien desarchiva: si el usuario la toca, es que la
 * quiere viva.
 */
export type MemoryUpdate = MemoryPatch

export async function updateMemory(id: string, patch: MemoryUpdate): Promise<StoredMemory> {
  const content = patch.content?.trim()
  if (patch.content !== undefined && !content) throw new Error('Contenido vacío')
  if (content !== undefined && content.length > MEMORY_CONTENT_MAX) {
    throw new Error(`El contenido supera el máximo de ${MEMORY_CONTENT_MAX} caracteres`)
  }
  if (patch.type !== undefined && !isMemoryType(patch.type)) throw new Error(MEMORY_TYPE_ERROR)
  if (patch.category !== undefined && !isMemoryCategory(patch.category)) {
    throw new Error(MEMORY_CATEGORY_ERROR)
  }
  if (patch.importance !== undefined && !isUnitScore(patch.importance)) {
    throw new Error('importance debe ser un número entre 0 y 1')
  }
  if (patch.confidence !== undefined && !isUnitScore(patch.confidence)) {
    throw new Error('confidence debe ser un número entre 0 y 1')
  }
  const tags = patch.tags !== undefined ? normalizeMemoryTags(patch.tags) : undefined

  // Se lee primero la fila actual para saber si el contenido cambia de verdad:
  // un PATCH que repite el mismo contenido no debe gastar un embedding ni
  // borrar el vector existente.
  const current = await prisma.memory.findUnique({ where: { id } })
  if (!current) throw new Error('Memoria no encontrada')
  const nextContent =
    content !== undefined && content !== current.content ? content : undefined

  // Cualquier edición de campos desarchiva (si no se pidió archivar a mano):
  // tocar tipo, categoría, etiquetas o confianza también es quererla viva.
  const revive = [
    patch.type,
    patch.category,
    patch.content,
    patch.importance,
    patch.confidence,
    patch.tags,
  ].some((value) => value !== undefined)

  // El embedding se calcula ANTES de escribir. Si Workers AI falla, la fila
  // se actualiza igual pero con `embedding = NULL` (nunca con el vector viejo
  // del contenido anterior): así no devuelve falsos positivos semánticos y
  // `reindexMemoryEmbeddings` lo completa después. Todo va en un solo UPDATE
  // para que campos y vector no queden desincronizados.
  let nextEmbedding: string | null | undefined
  let embeddingPending = false
  if (nextContent !== undefined) {
    try {
      nextEmbedding = await embed(`passage: ${nextContent}`)
    } catch (err) {
      console.warn('Memory embedding no disponible; se actualiza sin vector:', err)
      nextEmbedding = null
      embeddingPending = true
    }
  }

  const sets: Prisma.Sql[] = []
  if (patch.type !== undefined) sets.push(Prisma.sql`"type" = ${patch.type}`)
  if (patch.category !== undefined) sets.push(Prisma.sql`"category" = ${patch.category}`)
  if (nextContent !== undefined) sets.push(Prisma.sql`"content" = ${nextContent}`)
  if (patch.importance !== undefined) {
    sets.push(Prisma.sql`"importance" = ${clamp01(patch.importance)}`)
  }
  if (patch.confidence !== undefined) {
    sets.push(Prisma.sql`"confidence" = ${clamp01(patch.confidence)}`)
  }
  if (tags !== undefined) sets.push(Prisma.sql`"tags" = ${JSON.stringify(tags)}::jsonb`)
  if (patch.isCompressed !== undefined) {
    sets.push(Prisma.sql`"isCompressed" = ${patch.isCompressed}`)
  } else if (revive) {
    sets.push(Prisma.sql`"isCompressed" = false`)
  }
  if (nextEmbedding === null) {
    sets.push(Prisma.sql`"embedding" = NULL`)
  } else if (typeof nextEmbedding === 'string') {
    sets.push(Prisma.sql`"embedding" = ${nextEmbedding}::vector`)
  }
  sets.push(Prisma.sql`"updatedAt" = NOW()`)

  const count = await prisma.$executeRaw(
    Prisma.sql`UPDATE "Memory" SET ${Prisma.join(sets, ', ')} WHERE "id" = ${id}`,
  )
  if (count === 0) throw new Error('Memoria no encontrada')

  // Al cambiar el contenido se avisa de memorias parecidas que podrían quedar
  // obsoletas (sin archivar nada automáticamente), igual que al crear.
  let conflicts: MemoryConflict[] = []
  if (nextContent !== undefined && typeof nextEmbedding === 'string') {
    try {
      const neighbors = await prisma.$queryRaw<MemoryNeighborRow[]>`
        SELECT "id", "type", "category", "content", "importance", "confidence",
               "tags", "source", "isCompressed", "createdAt",
               1 - (embedding <=> ${nextEmbedding}::vector) AS similarity
        FROM "Memory"
        WHERE embedding IS NOT NULL
          AND "isCompressed" = false
          AND "id" <> ${id}
        ORDER BY embedding <=> ${nextEmbedding}::vector
        LIMIT ${NEIGHBOR_LIMIT}
      `
      conflicts = neighbors
        .filter((row) => row.similarity >= CONFLICT_THRESHOLD)
        .flatMap((row) => {
          const reason = detectConflictReason(nextContent, row.content)
          return reason
            ? [
                {
                  id: row.id,
                  type: row.type,
                  category: row.category,
                  content: row.content,
                  similarity: round01(row.similarity),
                  reason,
                },
              ]
            : []
        })
        .slice(0, CONFLICT_LIMIT)
    } catch (err) {
      console.warn('No se pudieron buscar conflictos al editar la memoria:', err)
    }
  }

  const stored = await getMemoryById(id)
  return {
    ...stored,
    ...(embeddingPending ? { embeddingPending: true } : {}),
    ...(conflicts.length > 0 ? { conflicts } : {}),
  }
}

/**
 * Completa los vectores pendientes (`embedding IS NULL`) de `Memory`, p. ej.
 * los creados o editados cuando Workers AI agotó la cuota. Procesa como máximo
 * `limit` memorias por pasada y corta ante el primer fallo de embedding para
 * no insistir contra una cuota agotada. `pending` informa cuántas quedan.
 */
export interface MemoryReindexResult {
  pending: number
  reindexed: number
  failed: number
}

export async function reindexMemoryEmbeddings(
  options: { limit?: number } = {},
): Promise<MemoryReindexResult> {
  const limit =
    Number.isFinite(options.limit) && (options.limit as number) > 0
      ? Math.floor(options.limit as number)
      : 100

  const rows = await prisma.$queryRaw<{ id: string; content: string }[]>`
    SELECT "id", "content" FROM "Memory"
    WHERE "embedding" IS NULL
    ORDER BY "createdAt" ASC
    LIMIT ${limit}
  `

  let reindexed = 0
  let failed = 0
  for (const row of rows) {
    try {
      const vec = await embed(`passage: ${row.content}`)
      const count = await prisma.$executeRaw`
        UPDATE "Memory"
        SET "embedding" = ${vec}::vector
        WHERE "id" = ${row.id} AND "embedding" IS NULL
      `
      if (count > 0) reindexed++
    } catch (err) {
      failed++
      console.warn('[memory] no se pudo reindexar una memoria:', err)
      break
    }
  }

  const pendingRows = await prisma.$queryRaw<{ count: number }[]>`
    SELECT COUNT(*)::int AS "count" FROM "Memory" WHERE "embedding" IS NULL
  `
  return { pending: pendingRows[0]?.count ?? 0, reindexed, failed }
}

/**
 * Busqueda semantica. Excluye memorias archivadas (olvidadas) y ordena por una
 * mezcla de similitud + importancia, para que un recuerdo relevante y valorado
 * gane a uno igual de parecido pero trivial.
 */
export async function searchSemanticMemories(
  query: string,
  limit = 5,
  minSimilarity = 0
): Promise<StoredMemory[]> {
  const vec = await embed(`query: ${query}`)
  const rows = await prisma.$queryRaw<
    {
      id: string
      type: string
      category: string
      content: string
      importance: number
      confidence: number
      tags: unknown
      source: string
      isCompressed: boolean
      createdAt: Date
      similarity: number
    }[]
  >`
    SELECT "id", "type", "category", "content", "importance", "confidence", "tags", "source",
           "isCompressed", "createdAt",
           1 - (embedding <=> ${vec}::vector) AS similarity
    FROM "Memory"
    WHERE embedding IS NOT NULL
      AND "isCompressed" = false
      AND 1 - (embedding <=> ${vec}::vector) >= ${minSimilarity}
    ORDER BY (1 - (embedding <=> ${vec}::vector)) * (0.7 + 0.3 * "importance") DESC
    LIMIT ${limit}
  `
  return rows.map((row) => toStored(row))
}

/** Fila de la vía léxica: mismos campos + `ts_rank_cd` crudo. */
type MemoryLexicalRow = MemoryNeighborRow & { rank: number }

/** Piso vectorial de la búsqueda híbrida: deja entrar coincidencias débiles. */
const HYBRID_VECTOR_FLOOR = 0.1

/** Ejecuta una consulta de búsqueda y, si falla, devuelve vacío. */
async function safeRows<T>(label: string, run: () => Promise<T[]>): Promise<T[]> {
  try {
    return await run()
  } catch (err) {
    console.warn(`[memory] búsqueda ${label} no disponible:`, err)
    return []
  }
}

/**
 * Búsqueda híbrida de memorias: vectorial + léxica.
 *
 * La vía vectorial encuentra paráfrasis; la léxica (`ts_rank_cd` en español)
 * encuentra nombres propios, siglas y términos exactos que el embedding puede
 * diluir. Se funden con `orFuse` y el resultado queda marcado con `match` para
 * que la UI explique de dónde salió. Si Workers AI no puede calcular el
 * embedding, la búsqueda sigue funcionando solo con la vía léxica.
 */
export async function searchMemoriesHybrid(
  query: string,
  limit = 8,
  minSimilarity = 0,
): Promise<StoredMemory[]> {
  const q = query.trim()
  if (!q) return []

  const take = Math.min(Math.max(1, Math.floor(limit)), 50)
  const floor = clamp01(minSimilarity)

  let vec: string | null = null
  try {
    vec = await embed(`query: ${q}`)
  } catch (err) {
    console.warn('[memory] embedding no disponible; búsqueda solo léxica:', err)
  }

  const queryTs = Prisma.sql`websearch_to_tsquery('spanish', ${q})`
  const [vectorRows, lexicalRows] = await Promise.all([
    vec
      ? safeRows('vectorial', () =>
          prisma.$queryRaw<MemoryNeighborRow[]>`
            SELECT "id", "type", "category", "content", "importance", "confidence",
                   "tags", "source", "isCompressed", "createdAt",
                   1 - (embedding <=> ${vec}::vector) AS similarity
            FROM "Memory"
            WHERE embedding IS NOT NULL
              AND "isCompressed" = false
              AND 1 - (embedding <=> ${vec}::vector) >= ${HYBRID_VECTOR_FLOOR}
            ORDER BY (1 - (embedding <=> ${vec}::vector)) * (0.7 + 0.3 * "importance") DESC
            LIMIT ${take * 3}
          `,
        )
      : Promise.resolve([] as MemoryNeighborRow[]),
    safeRows('léxica', () =>
      prisma.$queryRaw<MemoryLexicalRow[]>`
        SELECT "id", "type", "category", "content", "importance", "confidence",
               "tags", "source", "isCompressed", "createdAt",
               ts_rank_cd(to_tsvector('spanish', "content"), ${queryTs}) AS rank
        FROM "Memory"
        WHERE "isCompressed" = false
          AND to_tsvector('spanish', "content") @@ ${queryTs}
        ORDER BY rank DESC
        LIMIT ${take * 3}
      `,
    ),
  ])

  type Candidate = {
    row: MemoryNeighborRow
    scores: number[]
    matches: Set<'semantic' | 'text'>
  }
  const byId = new Map<string, Candidate>()

  for (const row of vectorRows) {
    byId.set(row.id, {
      row,
      scores: [row.similarity],
      matches: new Set<'semantic' | 'text'>(['semantic']),
    })
  }
  for (const row of lexicalRows) {
    const score = normalizeLexical(row.rank)
    const existing = byId.get(row.id)
    if (existing) {
      existing.scores.push(score)
      existing.matches.add('text')
    } else {
      byId.set(row.id, { row, scores: [score], matches: new Set<'semantic' | 'text'>(['text']) })
    }
  }

  const results: StoredMemory[] = []
  for (const { row, scores, matches } of byId.values()) {
    const similarity = orFuse(scores)
    if (similarity < floor) continue
    const match: MemoryMatch =
      matches.size === 2 ? 'both' : matches.has('semantic') ? 'semantic' : 'text'
    results.push({ ...toStored(row), similarity, match })
  }

  results.sort(
    (a, b) =>
      (b.similarity ?? 0) - (a.similarity ?? 0) ||
      b.importance - a.importance ||
      b.createdAt.getTime() - a.createdAt.getTime(),
  )
  return results.slice(0, take)
}

export interface MemoryFilters {
  type?: string
  category?: string
  minImportance?: number
  limit?: number
  /** Incluir memorias archivadas (por defecto no; el inspector si las muestra). */
  includeCompressed?: boolean
  /** Filtro de texto literal sobre contenido o fuente (sin búsqueda semántica). */
  q?: string
}

export async function searchMemories(filters: MemoryFilters = {}): Promise<StoredMemory[]> {
  const { type, category, minImportance, limit = 20, includeCompressed = false } = filters
  const q = filters.q?.trim()
  const where: Prisma.MemoryWhereInput = {
    ...(includeCompressed ? {} : { isCompressed: false }),
    ...(type ? { type } : {}),
    ...(category ? { category } : {}),
    ...(minImportance !== undefined ? { importance: { gte: minImportance } } : {}),
    ...(q
      ? {
          OR: [
            { content: { contains: q, mode: 'insensitive' } },
            { source: { contains: q, mode: 'insensitive' } },
          ],
        }
      : {}),
  }
  const rows = await prisma.memory.findMany({
    where,
    orderBy: [{ importance: 'desc' }, { createdAt: 'desc' }],
    take: limit,
  })
  return rows.map((row) => toStored(row))
}

export async function deleteMemory(id: string): Promise<void> {
  const { count } = await prisma.memory.deleteMany({ where: { id } })
  if (count === 0) throw new Error('Memoria no encontrada')
}

/**
 * Refuerza las memorias que acaban de usarse para responder: sube su
 * importancia/confianza y renueva `updatedAt`, de modo que el olvido por
 * antiguedad no se las lleve por delante. Se hace en una sola consulta.
 */
export async function reinforceMemories(ids: string[]): Promise<number> {
  const unique = [...new Set(ids.filter(Boolean))].slice(0, 16)
  if (unique.length === 0) return 0

  // Devuelve las filas realmente actualizadas (p. ej. no cuenta ids
  // inexistentes ni memorias archivadas).
  return prisma.$executeRaw`
    UPDATE "Memory"
    SET "importance" = LEAST(1, "importance" + ${REINFORCE_IMPORTANCE}),
        "confidence" = LEAST(1, "confidence" + ${REINFORCE_CONFIDENCE}),
        "updatedAt" = NOW()
    WHERE "isCompressed" = false
      AND "id" IN (${Prisma.join(unique)})
  `
}

/**
 * Consolidacion y olvido.
 *
 *   - Archiva (isCompressed = true) las memorias antiguas y poco importantes:
 *     dejan de recuperarse, pero no se pierden.
 *   - Purga definitivamente las archivadas que ya son muy viejas (por
 *     `createdAt`, que no cambia, para que archivarlas no reinicie el reloj).
 *   - Limpia contextos de sesion caducados.
 */
export interface ConsolidateOptions {
  staleDays?: number
  minImportance?: number
  purgeDays?: number
}

export interface ConsolidateResult {
  compressed: number
  purged: number
  expiredContexts: number
}

export async function consolidateMemories(
  options: ConsolidateOptions = {}
): Promise<ConsolidateResult> {
  const staleDays = options.staleDays ?? 45
  const minImportance = options.minImportance ?? 0.35
  const purgeDays = options.purgeDays ?? 120

  const now = Date.now()
  const staleCutoff = new Date(now - staleDays * 86400000)
  const purgeCutoff = new Date(now - purgeDays * 86400000)

  const compressed = await prisma.memory.updateMany({
    where: {
      isCompressed: false,
      importance: { lt: minImportance },
      updatedAt: { lt: staleCutoff },
    },
    data: { isCompressed: true },
  })

  const purged = await prisma.memory.deleteMany({
    where: { isCompressed: true, createdAt: { lt: purgeCutoff } },
  })

  const expiredContexts = await prisma.sessionContext.deleteMany({
    where: { expiresAt: { lt: new Date() } },
  })

  return {
    compressed: compressed.count,
    purged: purged.count,
    expiredContexts: expiredContexts.count,
  }
}

export interface MemoryStats {
  total: number
  compressed: number
  byType: Record<string, number>
  byCategory: Record<string, number>
  avgImportance: number
  updatedAt: string
}

export async function getMemoryStats(): Promise<MemoryStats> {
  const rows = await prisma.memory.findMany({
    select: { type: true, category: true, importance: true, isCompressed: true },
    take: 5000,
  })

  const byType: Record<string, number> = {}
  const byCategory: Record<string, number> = {}
  let compressed = 0
  let sum = 0

  for (const row of rows) {
    byType[row.type] = (byType[row.type] ?? 0) + 1
    byCategory[row.category] = (byCategory[row.category] ?? 0) + 1
    if (row.isCompressed) compressed++
    sum += row.importance
  }

  return {
    total: rows.length,
    compressed,
    byType,
    byCategory,
    avgImportance: rows.length ? round01(sum / rows.length) : 0,
    updatedAt: new Date().toISOString(),
  }
}

export async function recordEpisode(
  content: string,
  importance = 0.5,
  tags: string[] = []
): Promise<StoredMemory> {
  return createMemory({
    type: MEMORY_TYPES.episodic,
    category: MEMORY_CATEGORIES.event,
    content,
    importance,
    confidence: 0.6,
    tags,
    source: 'conversation',
  })
}

// --- Memoria de trabajo (por conversacion) ---------------------------------

export interface WorkingMemory {
  topics: string[]
  goal?: string
  updatedAt?: string
}

function sessionKey(conversationId?: string | null): string {
  return conversationId ? `session:${conversationId}` : 'session:global'
}

export async function getWorkingMemory(
  conversationId?: string | null
): Promise<WorkingMemory | null> {
  return getContext<WorkingMemory>(sessionKey(conversationId))
}

/**
 * Anade el turno actual al hilo de trabajo de la conversacion. La clave incluye
 * el `conversationId` para que dos chats distintos no se contaminen entre si
 * (antes era una unica clave global 'session').
 */
export async function updateWorkingMemory(
  conversationId: string | null | undefined,
  userContent: string
): Promise<void> {
  const text = userContent.replace(/\s+/g, ' ').trim()
  if (!text) return

  const key = sessionKey(conversationId)
  const prev = (await getContext<WorkingMemory>(key)) ?? { topics: [] }
  const topic = text.slice(0, 90)
  const topics = [topic, ...prev.topics.filter((t) => t !== topic)].slice(0, 8)

  await setContext(key, { topics, goal: topic, updatedAt: new Date().toISOString() }, 60 * 24)
}

export async function getContext<T = unknown>(key: string): Promise<T | null> {
  const row = await prisma.sessionContext.findFirst({
    where: { key, expiresAt: { gt: new Date() } },
  })
  return (row?.value as T) ?? null
}

export async function setContext(key: string, value: unknown, ttlMinutes = 30): Promise<void> {
  const expiresAt = new Date(Date.now() + ttlMinutes * 60000)
  const data = {
    value: value as Prisma.InputJsonValue,
    expiresAt,
  }
  await prisma.sessionContext.upsert({
    where: { key },
    update: data,
    create: { key, ...data },
  })
}

export async function deleteContext(key: string): Promise<void> {
  await prisma.sessionContext.deleteMany({ where: { key } })
}

const MAINTENANCE_KEY = 'maintenance:consolidate'

/**
 * Consolidacion perezosa: se lanza de fondo desde el chat con probabilidad baja
 * y no repite el trabajo mas de una vez cada `minIntervalHours`. Asi el cerebro
 * se ordena solo sin depender de un cron.
 */
export async function maybeConsolidate(
  minIntervalHours = 24
): Promise<ConsolidateResult | null> {
  const last = await getContext<{ at: string }>(MAINTENANCE_KEY)
  if (last?.at && Date.now() - new Date(last.at).getTime() < minIntervalHours * 3600000) {
    return null
  }
  // Solo se marca como hecha si la consolidación tuvo éxito; si falla, el
  // siguiente intento puede reintentar en vez de quedar bloqueado 24 h.
  const result = await consolidateMemories()
  await setContext(MAINTENANCE_KEY, { at: new Date().toISOString() }, 60 * 24 * 7)
  return result
}
