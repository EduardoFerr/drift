import { defineConfig } from '@playwright/test'
import base from '../playwright.config'

/**
 * Config da rodada QA funcional (sessão QA, 2026-12).
 *
 * Mesma config do `playwright.config.ts`, mas:
 *   - porta própria 5181 (várias sessões rodam dev servers em paralelo
 *     na mesma pasta — 5173 fica livre pras outras);
 *   - só roda `e2e/qa-funcional-*.spec.ts`.
 *
 * Uso:
 *   npx playwright test -c e2e/qa-funcional.playwright.config.ts
 */
const PORT = 5181
const BASE_URL = `http://localhost:${PORT}`

export default defineConfig({
  ...base,
  testDir: '.',
  testMatch: /qa-funcional-.*\.spec\.ts$/,
  outputDir: '../test-results/qa-funcional',
  reporter: [['list'], ['html', { open: 'never', outputFolder: '../playwright-report/qa-funcional' }]],
  use: { ...base.use, baseURL: BASE_URL },
  webServer: {
    command: `npx cross-env DRIFT_DEV_HTTP=1 vite --port ${PORT} --strictPort`,
    url: BASE_URL,
    reuseExistingServer: true,
    timeout: 120_000,
    stdout: 'pipe',
    stderr: 'pipe',
  },
})
