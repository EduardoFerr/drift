/**
 * qa-funcional-publicacao.spec.ts — rodada QA funcional (2026-12).
 *
 * Publicação SEM nenhum relay alcançável (rede ruim / relays fora / bloqueio).
 * Roda SEM dev-seed (caminho real de produção), mas com TODO websocket
 * externo fechado na origem por `routeWebSocket` — nada sai da máquina.
 *
 * Expectativa (manifesto §10 "optimistic nunca mente" + guia "vai dar a volta
 * pelos relays e voltar"): se 0 relays aceitaram, o usuário é AVISADO e o
 * texto não se perde. Achado QA-F1, corrigido em `createPost` (lança
 * `PublishFailedError` quando ok=0) + compose que mantém os drafts.
 */

import { test, expect } from '@playwright/test'

test('publicar com 0 relays alcançáveis avisa o usuário (não some em silêncio)', async ({ browser }) => {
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

    // Espera o aviso (o publish agora aguarda a resposta de cada relay).
    await expect(page.getByText(/não foi publicado/i).first()).toBeVisible({ timeout: 20_000 })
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

    // Correto: aparece o aviso E o texto continua no compose pra tentar de novo.
    expect(alertText, 'usuário deveria ser avisado').not.toBeNull()
    expect(composeOpen, 'compose deveria continuar aberto').toBeGreaterThan(0)
    expect(inDb, 'post não deveria fingir que existe').toBe(0)
    await page.getByRole('button', { name: /ok|fechar|entendi/i }).first().click().catch(() => {})
    await expect(page.getByRole('dialog').locator('textarea').first()).toHaveValue(text)
  } finally {
    await context.close()
  }
})
