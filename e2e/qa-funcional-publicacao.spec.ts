/**
 * qa-funcional-publicacao.spec.ts — rodada QA funcional (2026-12).
 *
 * Publicação SEM nenhum relay alcançável (rede ruim / relays fora / bloqueio).
 * Roda SEM dev-seed (caminho real de produção), mas com TODO websocket
 * externo fechado na origem por `routeWebSocket` — nada sai da máquina.
 *
 * Expectativa (manifesto §10 "optimistic nunca mente" + guia "vai dar a volta
 * pelos relays e voltar"): se 0 relays aceitaram, o usuário é AVISADO e o
 * post não se perde. Achado QA-F1: `createPost` lança `PublishFailedError`
 * quando ok=0 e o evento assinado vai para a fila de reenvio (issue #5),
 * com indicador da fila no topo (v3.1: ícone da fila na faixa de status,
 * que abre a tela "Fila de reenvio").
 */

import { test, expect } from '@playwright/test'
import { outboxIndicator, outboxList } from './v31-ui'

test('publicar com 0 relays alcançáveis avisa e põe o post na fila (não some em silêncio)', async ({ browser }) => {
  const context = await browser.newContext()
  const page = await context.newPage()
  const tried: string[] = []
  // Fecha qualquer WS que não seja o HMR do próprio vite (localhost).
  await page.routeWebSocket(
    (url) => !/^wss?:\/\/(localhost|127\.0\.0\.1)/.test(url.href),
    (ws) => {
      tried.push(ws.url())
      ws.close()
    },
  )
  try {
    await page.goto('/')
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Pular', exact: true })
      .click({ timeout: 30_000 })
    await page.getByRole('button', { name: 'Novo drift' }).click()
    const text = `qa-sem-relay-${Date.now()}`
    await page.getByRole('dialog').locator('textarea').first().fill(text)
    await page.getByRole('button', { name: /publicar/i }).click()

    // Espera o aviso (o publish agora aguarda a resposta de cada relay).
    await expect(page.getByText(/ficou na fila de reenvio/i).first()).toBeVisible({ timeout: 20_000 })
    const inDb = await page.evaluate(async (t) => {
      const path = '/src/lib/db.ts'
      const m = await import(/* @vite-ignore */ path)
      const posts = (await m.db.exec('SELECT COUNT(*) AS n FROM posts WHERE content LIKE ?', [`%${t}%`]))[0]?.n ?? -1
      const queued = (await m.db.exec('SELECT COUNT(*) AS n FROM outbox WHERE raw_event LIKE ?', [`%${t}%`]))[0]?.n ?? -1
      return { posts, queued }
    }, text)
    test.info().annotations.push({ type: 'observado', description: `ws tentados=${tried.length}; ${JSON.stringify(inDb)}` })
    expect(inDb.posts, 'post não deveria fingir que está publicado').toBe(0)
    expect(inDb.queued, 'post deveria estar na fila').toBe(1)
    await page.getByRole('button', { name: /^ok$/i }).first().click().catch(() => {})
    await expect(outboxIndicator(page, 1)).toBeVisible()

    // A fila sobrevive ao reload (SQLite) e o indicador volta no boot.
    await page.reload()
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Pular', exact: true })
      .click({ timeout: 5_000 })
      .catch(() => {})
    await expect(outboxIndicator(page, 1)).toBeVisible({ timeout: 30_000 })
    await page.screenshot({ path: test.info().outputPath('indicador-pendente.png') })

    // A lista mostra o post; "Descartar" tira da fila e o indicador some.
    await outboxIndicator(page, 1).click()
    const lista = outboxList(page)
    await expect(lista).toContainText(text)
    await page.screenshot({ path: test.info().outputPath('fila-de-reenvio.png') })
    await lista.getByRole('button', { name: 'Descartar', exact: true }).click()
    await page.getByRole('dialog').filter({ hasText: 'Descartar da fila?' }).getByRole('button', { name: 'Descartar', exact: true }).click()
    await expect(page.getByText('A fila está vazia.')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(outboxIndicator(page)).toHaveCount(0)
  } finally {
    await context.close()
  }
})
