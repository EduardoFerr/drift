import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Os specs E2E (Playwright) importam o seed em Node puro, sem Vite. Lá
 * `import.meta.env` não existe, e a escala de tempo não pode quebrar a
 * importação (achado 2026-12-12: 14 specs deixaram de carregar).
 * O teste roda o módulo num Node à parte, porque dentro do Vitest
 * `import.meta.env` sempre existe.
 */
describe('escala de tempo · fora do Vite', () => {
  it('importa em Node puro e fica em 1', () => {
    const file = resolve(__dirname, '../src/config/time-scale.ts')
    const out = execFileSync(
      process.execPath,
      [
        '--experimental-strip-types',
        '--no-warnings',
        '--input-type=module',
        '-e',
        `const m = await import(${JSON.stringify(file)}); console.log('ESCALA=' + m.TIME_SCALE)`,
      ],
      { encoding: 'utf8' },
    )
    expect(out.trim()).toBe('ESCALA=1')
  })
})
