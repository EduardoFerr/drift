/**
 * QA-F2 — aviso de armazenamento em memória.
 *
 * PROVA (manual, 2026-12-07): no navegador embutido do app Claude (webview
 * Electron sem OPFS) o banco cai para memória e o aviso "este navegador não
 * guarda dados do drift" aparece no topo do feed.
 *
 * CONTRAPROVA (este spec): no Chromium do Playwright o OPFS funciona, o
 * storage é `opfs` e o aviso NÃO aparece.
 */
import { test, expect } from '@playwright/test'

test('CONTRAPROVA QA-F2: com OPFS, nenhum aviso de armazenamento em memória', async ({ page }) => {
  await page.goto('/')
  await page
    .getByRole('dialog', { name: 'onboarding do drift' })
    .getByRole('button', { name: 'pular' })
    .click({ timeout: 30_000 })
  const storage = await page.evaluate(async () => {
    const path = '/src/lib/bootstrap.ts'
    const m = await import(/* @vite-ignore */ path)
    return m.useBootStore.getState().storage as string | null
  })
  expect(storage).toBe('opfs')
  await expect(page.getByText(/este navegador não guarda dados do drift/i)).toHaveCount(0)
})
