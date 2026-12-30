import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const ci = readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8')

describe('CI (FASE 8)', () => {
  it('ejecuta lint, typecheck y tests unitarios', () => {
    expect(ci).toContain('run: npm run lint')
    expect(ci).toContain('run: npm run typecheck')
    expect(ci).toContain('run: npm run test:unit')
  })

  it('mantiene la integracion con Postgres + pgvector', () => {
    expect(ci).toContain('image: pgvector/pgvector:pg17')
    expect(ci).toContain('TEST_DATABASE_URL')
    expect(ci).toContain('run: npm run test:integration')
  })
})
