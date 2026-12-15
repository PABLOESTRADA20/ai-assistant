/**
 * Helpers puros de fusión de búsquedas (vectorial + léxica).
 *
 * Viven aparte de `brain.ts` y `memory.ts` para que ambos usen exactamente la
 * misma matemática sin crear un ciclo de imports (`brain` ya importa `memory`
 * para el espejo de notas). No tocan Prisma ni red: son testeables solos.
 */
import { round01 } from './num'

/**
 * Combina similitudes de fuentes independientes como un OR probabilístico:
 * 1 - ∏(1 - sᵢ). Devuelve 0 sin fuentes, crece con cada fuente que coincide
 * (monótono, acotado a [0,1]) y favorece el acuerdo entre vectorial y léxico.
 */
export function orFuse(scores: number[]): number {
  let p = 1
  for (const s of scores) {
    if (Number.isFinite(s) && s > 0) p *= 1 - Math.min(1, Math.max(0, s))
  }
  const fused = 1 - p
  return round01(fused)
}

/** Clasifica qué tan fuerte es una coincidencia léxica, en [0,1]. */
export function lexicalSim(title: string, content: string, query: string): number {
  const q = query?.trim().toLowerCase() ?? ''
  if (!q) return 0
  const hay = `${title ?? ''}\n${content ?? ''}`.toLowerCase()
  if (hay.includes(q)) return 0.95
  const words = q.split(/\s+/).filter((w) => w.length > 2)
  if (words.length > 0 && words.every((w) => hay.includes(w))) return 0.85
  if (words.some((w) => hay.includes(w))) return 0.6
  return 0
}

/** Suavizado de `normalizeLexical`: menor = más agresivo. */
export const LEXICAL_SMOOTHING = 0.05

/**
 * Lleva un `ts_rank_cd` crudo (≈0.01–0.1 en documentos cortos; puede pasar de
 * 1 con muchas coincidencias) a [0,1) de forma monótona: `rank / (rank + k)`.
 *
 * - rank 0 o no finito → 0
 * - crece siempre y se satura cerca de 1 (nunca llega: tope 0.999)
 * - un match típico (~0.1) ronda 0.67, así sobrevive a `minScore: 0.4`
 */
export function normalizeLexical(
  rank: number,
  smoothing: number = LEXICAL_SMOOTHING,
): number {
  const r = Number.isFinite(rank) && rank > 0 ? rank : 0
  if (r === 0) return 0
  const k = Number.isFinite(smoothing) && smoothing > 0 ? smoothing : LEXICAL_SMOOTHING
  return Math.min(0.999, Math.round((r / (r + k)) * 1000) / 1000)
}
