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
  // Lê o modo pela UI (painel de status → linha "storage"): importar o
  // módulo por caminho cru pega outra instância depois de um HMR.
  await page.getByRole('button', { name: /eventos recebidos — abrir painel de status/ }).click()
  await expect(page.getByText('OPFS', { exact: true })).toBeVisible({ timeout: 15_000 })
  await page.keyboard.press('Escape')
  await expect(page.getByText(/este navegador não guarda dados do drift/i)).toHaveCount(0)
})
