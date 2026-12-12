import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from '@playwright/test'
import base from '../playwright.config'

/**
 * Config do spec do Boca a boca (v3.1): DOIS servidores de dev, cada um
 * com a sua escala de tempo, para provar a regra com e sem aceleração.
 *
 *   - 5196: VITE_DRIFT_TIME_SCALE=168 (48 h do app ≈ 17 min reais);
 *   - 5197: sem a variável (escala 1, tempo real).
 *
 * Nunca usa a 5173 (é do dev server do usuário) e não reaproveita servidor
 * já de pé (exceto com BOCA_REUSE=1, só para iterar): sobe os dois limpos e
 * o Playwright os derruba no fim. A config do vite é a do app mais a pasta
 * `node_modules` real na lista de leitura (ver v31-boca-a-boca.vite.config.ts).
 *
 * Uso:
 *   npx playwright test -c e2e/v31-boca-a-boca.playwright.config.ts
 */
export const PORT_SCALED = 5196
export const PORT_REAL = 5197

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const reuse = process.env.BOCA_REUSE === '1'
const vite = (port: number, scale: string) =>
  `npx cross-env DRIFT_DEV_HTTP=1 VITE_DRIFT_TIME_SCALE=${scale} vite --config e2e/v31-boca-a-boca.vite.config.ts --port ${port} --strictPort`

export default defineConfig({
  ...base,
  testDir: '.',
  testMatch: /v31-boca-a-boca\.spec\.ts$/,
  timeout: 120_000,
  outputDir: '../test-results/v31-boca-a-boca',
  reporter: [['list'], ['html', { open: 'never', outputFolder: '../playwright-report/v31-boca-a-boca' }]],
  // o spec escolhe a porta por teste (URL absoluta): sem baseURL padrão
  use: { ...base.use, baseURL: undefined },
  webServer: [
    { command: vite(PORT_SCALED, '168'), cwd: root, url: `http://localhost:${PORT_SCALED}`, reuseExistingServer: reuse, timeout: 120_000, stdout: 'pipe', stderr: 'pipe' },
    // variável vazia = escala 1 (resolveTimeScale: vazio → 1)
    { command: vite(PORT_REAL, ''), cwd: root, url: `http://localhost:${PORT_REAL}`, reuseExistingServer: reuse, timeout: 120_000, stdout: 'pipe', stderr: 'pipe' },
  ],
})
