/**
 * QA-Infra — config Playwright PRÓPRIA (porta 5184), para não colidir com
 * as outras sessões nem com `playwright.config.ts` (porta 5173).
 *
 *   npx playwright test -c e2e/qa-infra.config.ts
 *
 * QA_INFRA_STATIC=1 → serve o BUILD (`dist/`) via `e2e/qa-infra-static-server.mjs`
 * em vez do vite dev (prova "funciona sem a Vercel").
 */
import { defineConfig, devices } from '@playwright/test'
import { tmpdir } from 'node:os'

const PORT = 5184
const STATIC = process.env.QA_INFRA_STATIC === '1'
const DIST = process.env.QA_INFRA_DIST ?? 'dist'
const HOST = STATIC ? '127.0.0.1' : 'localhost'

export default defineConfig({
  testDir: '.',
  // QA_INFRA_MATCH permite reusar esta config (porta 5184) para specs já existentes,
  // ex.: QA_INFRA_MATCH=p2p-helia para rodar e2e/p2p-helia.spec.ts.
  testMatch: process.env.QA_INFRA_MATCH ? new RegExp(process.env.QA_INFRA_MATCH) : /qa-infra-.*\.spec\.ts$/,
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: [['list']],
  outputDir: `${tmpdir()}/drift-qa-infra-results`,
  use: {
    baseURL: `http://${HOST}:${PORT}`,
    headless: true,
    screenshot: 'only-on-failure',
    serviceWorkers: 'block',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: STATIC
      ? `node e2e/qa-infra-static-server.mjs ${DIST} ${PORT}`
      : `npx cross-env DRIFT_DEV_HTTP=1 npx vite --port ${PORT} --strictPort`,
    cwd: '..',
    url: `http://${HOST}:${PORT}`,
    reuseExistingServer: true,
    timeout: 180_000,
  },
})
