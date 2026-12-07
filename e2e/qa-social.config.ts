/**
 * Config Playwright da sessão QA Redes Sociais (Docs/qa/qa-redes-sociais.md).
 *
 * Igual ao `playwright.config.ts` do projeto, mas aponta pro dev server da
 * porta 5183 (sessão paralela própria) e só roda `e2e/qa-social-*.spec.ts`.
 * Subir antes: `DRIFT_DEV_HTTP=1 npx vite --port 5183 --strictPort`.
 *
 *   npx playwright test -c e2e/qa-social.config.ts
 */
import { defineConfig, devices } from '@playwright/test'

const PORT = Number(process.env.QA_SOCIAL_PORT ?? 5183)

export default defineConfig({
  testDir: '.',
  testMatch: /qa-social-.*\.spec\.ts$/,
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  outputDir: process.env.QA_SOCIAL_OUT ?? '../node_modules/.cache/qa-social',
  use: {
    baseURL: `http://localhost:${PORT}`,
    headless: true,
    screenshot: 'only-on-failure',
    // Usa o binário já baixado (QA_SOCIAL_CHROME) quando a versão do
    // Playwright do projeto não tem o seu instalado na máquina.
    launchOptions: process.env.QA_SOCIAL_CHROME ? { executablePath: process.env.QA_SOCIAL_CHROME } : {},
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `cross-env DRIFT_DEV_HTTP=1 vite --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: true,
    timeout: 120_000,
  },
})
