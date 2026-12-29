/**
 * Utilidades de git/worktree para los scripts de datos.
 *
 * Los worktrees viven dentro de `.tmp/` (ignorado por git), que está debajo del
 * proyecto real. Así Node resuelve `node_modules` del proyecto aunque el árbol
 * sea de un commit viejo, y Vitest puede cargar su configuración.
 *
 * `git()` ejecuta siempre desde la raíz del repositorio para que los pathspecs
 * (`tests/unit`, `commit:tests/...`) sean estables aunque el script se lance
 * desde un subdirectorio. Con el proyecto aplanado en la raíz, el prefijo del
 * proyecto normalmente es la cadena vacía.
 */

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

function execGit(args: string[], cwd?: string): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

let cachedRepoRoot: string | null = null

/** Raíz del repositorio; los pathspecs de git se interpretan relativos a aquí. */
export function repoRoot(): string {
  if (!cachedRepoRoot) {
    cachedRepoRoot = execGit(['rev-parse', '--show-toplevel'], process.cwd())
      .trim()
      .replace(/\\/g, '/')
  }
  return cachedRepoRoot
}

export function git(args: string[], cwd: string = repoRoot()): string {
  return execGit(args, cwd)
}

/** Prefijo del proyecto dentro del repositorio (vacío si está en la raíz), normalizado. */
export function projectPrefix(): string {
  return execGit(['rev-parse', '--show-prefix'], process.cwd())
    .trim()
    .replace(/\\/g, '/')
}

export function projectRoot(worktree: string, prefix: string): string {
  return prefix ? resolve(worktree, prefix) : worktree
}

/** Quita un worktree registrado y, si git falla, borra el directorio igual. */
export function removeWorktree(path: string): void {
  if (existsSync(path)) {
    try {
      git(['worktree', 'remove', '--force', path])
    } catch {
      // Un worktree huérfano de una corrida anterior; se borra abajo.
    }
  }
  rmSync(path, { recursive: true, force: true })
}

/** Crea un worktree limpio en un commit; si el path existía, lo reemplaza. */
export function addWorktree(path: string, ref: string): void {
  removeWorktree(path)
  mkdirSync(dirname(path), { recursive: true })
  git(['worktree', 'add', '--detach', path, ref])
}

/** Ejecuta `fn` con un worktree temporal y lo limpia incluso si `fn` falla. */
export function withWorktree<T>(path: string, ref: string, fn: (project: string) => T): T {
  addWorktree(path, ref)
  try {
    return fn(projectRoot(path, projectPrefix()))
  } finally {
    removeWorktree(path)
  }
}

/** Nombre corto y seguro para un directorio de worktree. */
export function worktreeSlug(ref: string | null): string {
  const text = (ref ?? 'head').toLowerCase().replace(/[^a-z0-9]/g, '')
  return text.slice(0, 12) || 'head'
}
