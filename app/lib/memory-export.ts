import type { MemoryRecord } from '@/app/types'

/**
 * Serializa las memorias visibles del Inspector.
 *
 * Se exporta lo que el usuario está viendo (con sus filtros), no toda la base:
 * así el archivo coincide con la pantalla y no sorprende con recuerdos que
 * habían quedado fuera del filtro.
 */
export function memoriesToJson(records: MemoryRecord[], exportedAt = new Date()): string {
  return JSON.stringify(
    {
      exportedAt: exportedAt.toISOString(),
      count: records.length,
      memories: records,
    },
    null,
    2,
  )
}

/** Nombre estable y ordenable: `aria-memories-2026-12-13.json`. */
export function memoryExportFilename(now = new Date()): string {
  return `aria-memories-${now.toISOString().slice(0, 10)}.json`
}
