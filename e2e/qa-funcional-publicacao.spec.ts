/**
 * qa-funcional-publicacao.spec.ts — rodada QA funcional (2026-12).
 *
 * Publicação SEM nenhum relay alcançável (rede ruim / relays fora / bloqueio).
 * Roda SEM dev-seed (caminho real de produção), mas com TODO websocket
 * externo fechado na origem por `routeWebSocket` — nada sai da máquina.
 *
 * Expectativa (manifesto §10 "optimistic nunca mente" + guia "vai dar a volta
 * pelos relays e voltar"): se 0 relays aceitaram, o usuário é AVISADO e o
 * texto não se perde. O teste está marcado `test.fail` porque hoje o app
 * fecha o modal como sucesso e o post some (achado QA-F1). Quando corrigirem,
 * o Playwright acusa "passou inesperadamente" — aí é só tirar o `test.fail`.
 */

import { test, expect } from '@playwright/test'

test('publicar com 0 relays alcançáveis avisa o usuário (não some em silêncio)', async ({ browser }) => {
  test.fail(true, 'QA-F1: createPost ignora PublishResult; modal fecha como sucesso')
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
      .getByRole('dialog', { name: 'onboarding do drift' })
      .getByRole('button', { name: 'pular' })
      .click({ timeout: 30_000 })
    await page.getByRole('button', { name: 'criar post' }).click()
    const text = `qa-sem-relay-${Date.now()}`
    await page.getByRole('dialog').locator('textarea').first().fill(text)
    await page.getByRole('button', { name: /publicar/i }).click()

    // Registro do que aconteceu (vai pro relatório mesmo com test.fail).
    await page.waitForTimeout(4_000)
    const composeOpen = await page.getByRole('dialog').locator('textarea').count()
    const alertLoc = page.getByRole('alertdialog').or(page.getByText(/falha|erro|nenhum relay|não publicado|não foi publicado/i))
    const alertText = (await alertLoc.count()) > 0 ? await alertLoc.first().textContent() : null
    const inDb = await page.evaluate(async (t) => {
      const path = '/src/lib/db.ts'
      const m = await import(/* @vite-ignore */ path)
      return (await m.db.exec('SELECT COUNT(*) AS n FROM posts WHERE content LIKE ?', [`%${t}%`]))[0]?.n ?? -1
    }, text)
    test.info().annotations.push({
      type: 'observado',
      description: `ws tentados=${tried.length}; compose ainda aberto=${composeOpen > 0}; post no SQLite local=${inDb}; aviso="${alertText ?? '—'}"`,
    })

    // Correto: OU aparece um aviso, OU o texto continua no compose pra tentar de novo.
    expect(alertText !== null || composeOpen > 0, 'usuário deveria ser avisado').toBe(true)
  } finally {
    await context.close()
  }
})
