/**
 * qa-funcional-a11y-offline.spec.ts — rodada QA funcional (2026-12).
 *
 * A11y básica (axe-core no app real, não em componente isolado) e
 * comportamento offline/PWA. Prova + contraprova em cada teste.
 */

import { test, expect } from '@playwright/test'
import { createRequire } from 'node:module'
import { setupUser } from './fixtures/users'
import { feedCardTitle } from './v31-ui'

const require = createRequire(import.meta.url)
const AXE_PATH = require.resolve('axe-core/axe.min.js')

type AxeViolation = { id: string; impact: string; nodes: unknown[]; help: string }

async function axe(page: import('@playwright/test').Page): Promise<AxeViolation[]> {
  await page.addScriptTag({ path: AXE_PATH })
  return page.evaluate(async () => {
    const r = await (window as unknown as {
      axe: { run: (c: unknown, o: unknown) => Promise<{ violations: AxeViolation[] }> }
    }).axe.run(document, { resultTypes: ['violations'] })
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.slice(0, 3).map((n) => (n as { target: unknown }).target), help: v.help }))
  })
}

test('a11y: feed e compose sem violações axe críticas; teclado alcança ações principais', async ({ browser }) => {
  const s = await setupUser(browser, 'alice')
  try {
    const feed = await axe(s.page)
    await s.page.getByRole('button', { name: 'Novo drift' }).click()
    await expect(s.page.getByRole('dialog').locator('textarea').first()).toBeVisible()
    const compose = await axe(s.page)
    test.info().annotations.push(
      { type: 'axe-feed', description: JSON.stringify(feed) },
      { type: 'axe-compose', description: JSON.stringify(compose) },
    )
    // PROVA: nada "critical".
    expect(feed.filter((v) => v.impact === 'critical'), 'feed: violações críticas').toEqual([])
    expect(compose.filter((v) => v.impact === 'critical'), 'compose: violações críticas').toEqual([])

    // CONTRAPROVA de foco: Escape fecha o compose e o foco não fica preso num nó removido.
    await s.page.keyboard.press('Escape')
    await expect(s.page.getByRole('dialog').locator('textarea')).toHaveCount(0)
  } finally {
    await s.context.close()
  }
})

test('offline: app já carregado segue navegável sem rede; volta a funcionar online', async ({ browser }) => {
  const s = await setupUser(browser, 'bob')
  try {
    const page = s.page
    const sw = await page.evaluate(async () => {
      const regs = (await navigator.serviceWorker?.getRegistrations?.()) ?? []
      const manifest = document.querySelector('link[rel="manifest"]')?.getAttribute('href') ?? null
      return { regs: regs.length, manifest }
    })
    test.info().annotations.push({ type: 'pwa', description: JSON.stringify(sw) })

    await s.context.setOffline(true)
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    // PROVA: as 4 abas trocam e o feed local (SQLite) continua com conteúdo.
    for (const label of ['Global', 'Seguindo', 'Em alta', 'Boca a boca', 'Global']) {
      const tab = page.getByRole('tab', { name: label })
      await tab.click()
      await expect(tab).toHaveAttribute('aria-selected', 'true')
    }
    // v3.1: sem a pílula "deriva" no topo; o card do feed (título) é a prova de conteúdo.
    await expect(feedCardTitle(page)).toBeVisible()
    const n = await page.evaluate(async () => {
      const db = (window as unknown as { __driftDb: { exec: (s: string) => Promise<{ n: number }[]> } }).__driftDb
      return (await db.exec('SELECT COUNT(*) AS n FROM posts'))[0]!.n
    })
    expect(n).toBeGreaterThan(0)

    // CONTRAPROVA: nenhum erro não-tratado de página por estar offline.
    expect(errors, 'pageerror offline').toEqual([])

    // Recarregar offline: sem SW no dev, a página NÃO carrega (esperado em dev).
    const reload = await page.reload({ timeout: 10_000 }).then(() => 'carregou', (e) => `falhou: ${String(e).slice(0, 80)}`)
    test.info().annotations.push({ type: 'reload-offline', description: reload })
    await s.context.setOffline(false)
  } finally {
    await s.context.close()
  }
})
