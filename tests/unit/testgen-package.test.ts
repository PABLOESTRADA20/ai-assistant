import { describe, expect, it } from 'vitest'

import {
  buildTestgenKagglePackage,
  KAGGLE_PACKAGE_FILES,
  KAGGLE_PACKAGE_KIND,
  sha256,
  TESTGEN_BASE_MODEL,
  TESTGEN_EARLY_STOPPING,
  type TestgenPackageManifest,
} from '@/app/lib/testgen-package'

function example(tag: string): string {
  return JSON.stringify({
    messages: [
      { role: 'system', content: 'Sos ARIA y proponés un test con Vitest.' },
      { role: 'user', content: `DIFF del commit ${tag}` },
      { role: 'assistant', content: 'Pensamiento: reviso el diff.\nRespuesta: ```ts\nexpect(true).toBe(true)\n```' },
    ],
  })
}

const TRAIN = `${example('train-a')}\n${example('train-b')}\n`
const VALID = `${example('valid-a')}\n`
const TEST = `${example('test-a')}\n`

function manifest(overrides: Partial<TestgenPackageManifest> = {}): TestgenPackageManifest {
  return {
    version: 2,
    report: {
      examples: 4,
      train: 2,
      valid: 1,
      test: 1,
      groups: 3,
      groupsBySplit: { train: 2, valid: 1, test: 1 },
    },
    gate: { ready: true },
    audit: [],
    baseline: { passed: 2, failed: 2, total: 4, rate: 0.5 },
    earlyStopping: { monitor: 'valid_loss', mode: 'min', patience: 2, minDelta: 0.001 },
    ...overrides,
  }
}

function build(overrides: Partial<Parameters<typeof buildTestgenKagglePackage>[0]> = {}) {
  return buildTestgenKagglePackage({
    train: TRAIN,
    valid: VALID,
    test: TEST,
    manifest: manifest(),
    generatedAt: '2026-12-18T00:00:00.000Z',
    ...overrides,
  })
}

describe('buildTestgenKagglePackage', () => {
  it('arma los cuatro archivos sin incluir el set de test', () => {
    const pkg = build()
    expect(pkg.files.map((file) => file.name)).toEqual([...KAGGLE_PACKAGE_FILES])
    expect(pkg.manifest.kind).toBe(KAGGLE_PACKAGE_KIND)
    expect(pkg.summary).toMatchObject({
      train: 2,
      valid: 1,
      test: 1,
      groups: 3,
      groupsBySplit: { train: 2, valid: 1, test: 1 },
      earlyStopping: TESTGEN_EARLY_STOPPING,
    })
    expect(pkg.summary.hashes.train).toBe(sha256(TRAIN))
    expect(pkg.summary.hashes.valid).toBe(sha256(VALID))
    expect(pkg.summary.hashes.test).toBe(sha256(TEST))

    expect(pkg.files.map((file) => file.name)).not.toContain('test.jsonl')
    const contenido = pkg.files.map((file) => file.content).join('\n')
    expect(contenido).not.toContain('DIFF del commit test-a')
  })

  it('declara privacidad, base canónica y test reservado en el manifest', () => {
    const pkg = build()
    expect(pkg.manifest).toMatchObject({
      kind: KAGGLE_PACKAGE_KIND,
      version: 1,
      task: 'test-generation',
      format: 'chat',
      baseModel: TESTGEN_BASE_MODEL,
      earlyStopping: TESTGEN_EARLY_STOPPING,
      privacy: {
        private: true,
        scrubbed: true,
        publicUploadForbidden: true,
        containsTestSplit: false,
        testReserved: true,
      },
    })
    expect(pkg.manifest.hashes).toMatchObject({
      algorithm: 'sha256',
      train: sha256(TRAIN),
      valid: sha256(VALID),
      test: sha256(TEST),
    })
  })

  it('explica en el README que el dataset es privado y que test no se incluye', () => {
    const readme = build().files.find((file) => file.name === 'README.md')?.content ?? ''
    expect(readme).toContain('dataset **privado**')
    expect(readme).toContain('no está incluido')
    expect(readme).toContain('No lo subas a Hugging Face')
  })

  it('permite empaquetar sin test.jsonl y deja el hash en null', () => {
    const pkg = build({ test: undefined })
    expect(pkg.summary.test).toBe(1)
    expect(pkg.summary.hashes.test).toBeNull()
    expect(pkg.manifest.hashes).toMatchObject({ test: null })
  })

  it('falla si Gate B no está listo', () => {
    expect(() => build({ manifest: manifest({ gate: { ready: false } }) })).toThrow(
      /Gate B no está listo/,
    )
  })

  it('falla si la auditoría tiene incidencias', () => {
    expect(() => build({ manifest: manifest({ audit: ['group-leak'] }) })).toThrow(
      /auditoría tiene incidencias: group-leak/,
    )
  })

  it('falla si los conteos no coinciden con el manifest', () => {
    const changed = manifest()
    changed.report = { ...changed.report, train: 3 }
    expect(() => build({ manifest: changed })).toThrow(/train.jsonl tiene 2 ejemplos/)
  })

  it('falla si los splits no suman los ejemplos declarados', () => {
    const changed = manifest()
    changed.report = { ...changed.report, examples: 5 }
    expect(() => build({ manifest: changed })).toThrow(/los splits suman 4/)
  })

  it('falla si un ejemplo no tiene respuesta del asistente', () => {
    const sinAsistente = JSON.stringify({
      messages: [
        { role: 'system', content: 'Sistema' },
        { role: 'user', content: 'Diff' },
      ],
    })
    expect(() =>
      build({ train: `${sinAsistente}\n${example('train-b')}\n` }),
    ).toThrow(/no tiene respuesta del asistente/)
  })

  it('falla si el early stopping no monitorea valid_loss', () => {
    expect(() =>
      build({
        manifest: manifest({
          earlyStopping: { monitor: 'eval_accuracy', patience: 2, minDelta: 0.001 },
        }),
      }),
    ).toThrow(/earlyStopping.monitor debe ser 'valid_loss'/)
  })
})
