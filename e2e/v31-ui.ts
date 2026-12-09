/**
 * Marcadores da UI v3.1 usados pelos specs antigos (rodadas de QA
 * anteriores ao redesign). Um lugar só para o que mudou de nome:
 *
 *   - a pílula "deriva X — abrir guia" saiu do topo → o feed com post é o
 *     título (h2) do card dentro de <main>;
 *   - o botão "N eventos recebidos — abrir painel de status" saiu → o
 *     painel virou Perfil › Ajustes › Diagnóstico;
 *   - "N post(s) pendente(s) de reenvio" virou o ícone da fila dentro da
 *     faixa de status ("N item(ns) na fila de reenvio, abrir fila"), que
 *     abre a tela "Fila de reenvio" (lista "itens na fila").
 */
import { expect, type BrowserContext, type Locator, type Page } from '@playwright/test'

/** Título do card visível no feed (existe só quando há post). */
export function feedCardTitle(page: Page): Locator {
  return page.getByRole('main').getByRole('heading', { level: 2 }).first()
}

/** Perfil › Ajustes › Diagnóstico. Devolve o diálogo aberto. */
export async function openDiagnostic(page: Page): Promise<Locator> {
  await page.getByRole('navigation', { name: 'navegação principal' }).getByRole('button', { name: 'Perfil' }).click()
  await page.getByRole('region', { name: 'Perfil' }).getByRole('button', { name: 'Ajustes', exact: true }).click()
  await page.getByRole('dialog', { name: 'Ajustes' }).getByRole('button', { name: /^Diagnóstico/ }).click()
  const dlg = page.getByRole('dialog', { name: 'Diagnóstico' })
  await expect(dlg).toBeVisible()
  return dlg
}

/** Ícone da fila na faixa de status. `n` omitido = qualquer quantidade. */
export function outboxIndicator(page: Page, n?: number): Locator {
  const qtd = n === undefined ? '\\d+' : String(n)
  return page.getByRole('button', { name: new RegExp(`^${qtd} ite(m|ns) na fila de reenvio, abrir fila$`) })
}

/** Lista da tela "Fila de reenvio". */
export function outboxList(page: Page): Locator {
  return page.getByRole('dialog', { name: 'Fila de reenvio' }).getByRole('list', { name: 'itens na fila' })
}

/**
 * Fecha todo WebSocket que não seja o HMR do vite local: boot sem
 * dev-seed não fala com relay público nenhum (só dados sintéticos).
 */
export async function blockExternalWs(target: Page | BrowserContext): Promise<void> {
  await target.routeWebSocket(
    (url) => !/^wss?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url.href),
    (ws) => void ws.close(),
  )
}
