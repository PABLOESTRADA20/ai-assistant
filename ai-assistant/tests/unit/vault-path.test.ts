import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { executeToolCall, NOTE_SAVE_MAX } from '@/app/lib/tools'
import {
  isMarkdownNotePath,
  isPathInside,
  normalizeVaultRelativePath,
} from '@/app/lib/vault-path'

const call = (name: string, args: Record<string, unknown>) =>
  executeToolCall({
    id: 'call-1',
    type: 'function',
    function: { name, arguments: JSON.stringify(args) },
  } as never)

describe('normalizeVaultRelativePath', () => {
  it('acepta rutas relativas normales y normaliza separadores', () => {
    expect(normalizeVaultRelativePath('06-Programacion/TypeScript.md')).toEqual({
      ok: true,
      relativePath: '06-Programacion/TypeScript.md',
    })
    expect(normalizeVaultRelativePath('06-Programacion\\TypeScript.md')).toEqual({
      ok: true,
      relativePath: '06-Programacion/TypeScript.md',
    })
    expect(normalizeVaultRelativePath('./nota.md')).toEqual({ ok: true, relativePath: 'nota.md' })
  })

  it('resuelve .. internos que no salen de la raíz', () => {
    expect(normalizeVaultRelativePath('a/b/../c.md')).toEqual({ ok: true, relativePath: 'a/c.md' })
  })

  it('rechaza traversal con .. que sale del vault', () => {
    for (const bad of ['../fuera.md', 'a/../../fuera.md', '..\\fuera.md', 'a/b/../../../x.md']) {
      const res = normalizeVaultRelativePath(bad)
      expect(res.ok, bad).toBe(false)
      if (!res.ok) expect(res.error).toMatch(/fuera del vault/)
    }
  })

  it('rechaza rutas absolutas POSIX, Windows, UNC y con unidad relativa', () => {
    for (const bad of [
      '/etc/passwd',
      '//servidor/share/nota.md',
      'C:\\Windows\\win.ini',
      'C:/Windows/win.ini',
      'C:relativa.md',
      '\\\\servidor\\share\\nota.md',
    ]) {
      const res = normalizeVaultRelativePath(bad)
      expect(res.ok, bad).toBe(false)
      if (!res.ok) expect(res.error).toMatch(/fuera del vault/)
    }
  })

  it('rechaza bytes nulos y caracteres de control', () => {
    for (const bad of ['nota.md\0.txt', '../\0x.md', 'nota\n.md']) {
      const res = normalizeVaultRelativePath(bad)
      expect(res.ok, bad).toBe(false)
      if (!res.ok) expect(res.error).toMatch(/ruta inválida/)
    }
  })

  it('rechaza rutas vacías o que apuntan a la raíz', () => {
    for (const bad of ['', '   ', '.', './', 'a/..', '/']) {
      expect(normalizeVaultRelativePath(bad).ok, JSON.stringify(bad)).toBe(false)
    }
  })

  it('rechaza ADS de Windows, puntos/espacios finales y nombres reservados', () => {
    for (const bad of ['nota.md:stream', 'nota.md.', 'nota.md ', 'CON.md', 'dir/NUL', 'COM1']) {
      const res = normalizeVaultRelativePath(bad)
      expect(res.ok, bad).toBe(false)
      if (!res.ok) expect(res.error).toMatch(/ruta inválida/)
    }
  })
})

describe('isPathInside', () => {
  it('acepta descendientes estrictos', () => {
    expect(isPathInside('/vault', '/vault/nota.md', '/')).toBe(true)
    expect(isPathInside('/vault/', '/vault/sub/nota.md', '/')).toBe(true)
    expect(isPathInside('C:\\vault', 'C:\\vault\\nota.md', '\\')).toBe(true)
  })

  it('no confunde un directorio vecino con prefijo compartido', () => {
    expect(isPathInside('/vault', '/vault-evil/nota.md', '/')).toBe(false)
    expect(isPathInside('C:\\vault', 'C:\\vault-evil\\nota.md', '\\')).toBe(false)
    expect(isPathInside('/vault', '/vault', '/')).toBe(false)
    expect(isPathInside('', '/vault/x', '/')).toBe(false)
  })
})

describe('isMarkdownNotePath', () => {
  it('solo acepta notas con extensión .md', () => {
    expect(isMarkdownNotePath('nota.md')).toBe(true)
    expect(isMarkdownNotePath('dir/Nota.MD')).toBe(true)
    expect(isMarkdownNotePath('nota.txt')).toBe(false)
    expect(isMarkdownNotePath('nota')).toBe(false)
    expect(isMarkdownNotePath('.md')).toBe(false)
    expect(isMarkdownNotePath('dir/.md')).toBe(false)
    expect(isMarkdownNotePath('nota.md.bak')).toBe(false)
  })
})

describe('read_note / save_note con VAULT_PATH real', () => {
  let base: string
  let vault: string
  let sibling: string
  let prevVault: string | undefined

  beforeEach(() => {
    prevVault = process.env.VAULT_PATH
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'aria-vault-'))
    vault = path.join(base, 'vault')
    sibling = path.join(base, 'vault-evil')
    fs.mkdirSync(vault)
    fs.mkdirSync(sibling)
    fs.writeFileSync(path.join(sibling, 'secreto.md'), 'secreto')
    process.env.VAULT_PATH = vault
  })

  afterEach(() => {
    if (prevVault === undefined) delete process.env.VAULT_PATH
    else process.env.VAULT_PATH = prevVault
    fs.rmSync(base, { recursive: true, force: true })
  })

  it('guarda y lee una nota dentro del vault', async () => {
    const saved = JSON.parse(await call('save_note', { path: 'sub/Nota.md', content: '# Hola' }))
    expect(saved).toEqual({ success: true, path: 'sub/Nota.md' })
    expect(fs.readFileSync(path.join(vault, 'sub', 'Nota.md'), 'utf-8')).toBe('# Hola')

    const read = JSON.parse(await call('read_note', { path: 'sub/../sub/Nota.md' }))
    expect(read.path).toBe('sub/Nota.md')
    expect(read.content).toBe('# Hola')
  })

  it('rechaza traversal, rutas absolutas, prefijo vecino y null bytes', async () => {
    const ataques = [
      '../fuera.md',
      '../vault-evil/otro.md',
      '/tmp/fuera.md',
      path.join(sibling, 'absoluto.md'),
      'ok.md\0.txt',
    ]
    for (const bad of ataques) {
      const saved = JSON.parse(await call('save_note', { path: bad, content: 'x' }))
      expect(saved.error, bad).toBeTruthy()
      const read = JSON.parse(await call('read_note', { path: bad }))
      expect(read.error, bad).toBeTruthy()
    }
    expect(fs.existsSync(path.join(base, 'fuera.md'))).toBe(false)
    expect(fs.existsSync(path.join(sibling, 'otro.md'))).toBe(false)
    expect(fs.existsSync(path.join(sibling, 'absoluto.md'))).toBe(false)
  })

  it('no permite guardar extensiones distintas de .md', async () => {
    const res = JSON.parse(await call('save_note', { path: 'nota.txt', content: 'x' }))
    expect(res.error).toMatch(/\.md/)
    expect(fs.existsSync(path.join(vault, 'nota.txt'))).toBe(false)
  })

  it('limita el tamaño del contenido', async () => {
    const res = JSON.parse(
      await call('save_note', { path: 'grande.md', content: 'x'.repeat(NOTE_SAVE_MAX + 1) }),
    )
    expect(res.error).toMatch(/demasiado grande/)
    expect(fs.existsSync(path.join(vault, 'grande.md'))).toBe(false)
  })

  it('rechaza symlinks que apuntan fuera del vault', async () => {
    const link = path.join(vault, 'link.md')
    const dirLink = path.join(vault, 'ext')
    try {
      fs.symlinkSync(path.join(sibling, 'secreto.md'), link, 'file')
      fs.symlinkSync(sibling, dirLink, 'dir')
    } catch {
      // Windows sin privilegios para crear symlinks: el caso no aplica.
      return
    }
    const read = JSON.parse(await call('read_note', { path: 'link.md' }))
    expect(read.error).toMatch(/fuera del vault/)

    const saved = JSON.parse(await call('save_note', { path: 'ext/nuevo.md', content: 'x' }))
    expect(saved.error).toMatch(/fuera del vault/)
    expect(fs.existsSync(path.join(sibling, 'nuevo.md'))).toBe(false)
  })
})
