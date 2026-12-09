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
import { blockExternalWs, openDiagnostic } from './v31-ui'

test('CONTRAPROVA QA-F2: com OPFS, nenhum aviso de armazenamento em memória', async ({ page }) => {
  await blockExternalWs(page)
  await page.goto('/')
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Pular', exact: true })
    .click({ timeout: 30_000 })
  // Lê o modo pela UI (v3.1: Perfil › Ajustes › Diagnóstico → "Onde os
  // dados ficam"): importar o módulo por caminho cru pega outra instância
  // depois de um HMR. OPFS = "Guardado no navegador" (kvvfs ganha
  // ", modo simples"; memória, "Só na memória").
  const diag = await openDiagnostic(page)
  await expect(diag.getByText('Guardado no navegador', { exact: true })).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText(/este navegador não guarda dados do drift/i)).toHaveCount(0)
})
