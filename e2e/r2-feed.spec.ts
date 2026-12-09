/**
 * Rodada 2 · F3 — feed, navegação e perfil (E2E).
 *
 * App real (Vite dev + `?dev-seed=lite&as=alice`). No seed a Alice não
 * segue ninguém (src/lib/dev-seed/fixtures.ts), o que deixa as contas de
 * "novos" por aba fáceis de conferir.
 *
 * Prova:
 *  - publicar → o card novo aparece na hora, sem trocar de aba à mão
 *    (createPost grava local; o cursor vai para o post);
 *  - tocar no autor de um card abre o perfil dele; `?u=<npub>` também;
 *    no perfil de outra pessoa, Seguir vira Seguindo.
 * Contraprova:
 *  - um post novo de quem a Alice não segue soma "1 novo" só em Global e
 *    Em alta — nunca em Seguindo nem em Boca a boca.
 *
 * Depende do contrato da F1 (AuthorChip vira botão "Abrir perfil de …" e
 * dispara 'drift:open-profile'); roda depois da integração.
 */

import { test, expect, type Page } from '@playwright/test'
import { finalizeEvent } from 'nostr-tools/pure'
import { nip19 } from 'nostr-tools'
import { NAMED_BY_NAME } from '../src/lib/dev-seed/fixtures'
import { setupUser } from './fixtures/users'

let seq = 0

/** Frank (que a Alice não segue) publica um post novo, ingerido pelo
 *  pipeline real como se viesse do relay. Devolve id e texto. */
async function frankPosts(page: Page): Promise<{ id: string; text: string }> {
  const frank = NAMED_BY_NAME.frank!
  const now = Math.floor(Date.now() / 1000)
  const text = `e2e r2 feed ${now}-${++seq}`
  const post = finalizeEvent(
    {
      kind: 9078,
      created_at: now - 30,
      tags: [['drift-version', '1'], ['client', 'drift-official']],
      content: JSON.stringify({ subposts: [{ id: `r2-${seq}`, type: 'text', text, imageUrl: null, order: 0, layout: 'text' }] }),
    },
    frank.sk,
  )
  await page.evaluate(async (ev) => {
    const e = await import('/src/lib/events.ts')
    await e.onNostrEvent(ev)
  }, post)
  return { id: post.id, text }
}

async function unseen(page: Page): Promise<Record<string, number>> {
  return page.evaluate(async () => {
    const f = await import('/src/lib/feed.ts')
    return { ...f.useFeedStore.getState().unseenByTab }
  })
}

test.describe('rodada 2 · feed', () => {
  test('publicar: o card novo aparece na hora, na mesma aba', async ({ browser }) => {
    const alice = await setupUser(browser, 'alice')
    const { page } = alice
    try {
      const global = page.getByRole('tab', { name: /^Global/ })
      await expect(global).toHaveAttribute('aria-selected', 'true')
      const text = `e2e r2 publicar ${Date.now()}`
      await page.getByRole('button', { name: 'Novo drift' }).click()
      const compose = page.getByRole('dialog').filter({ has: page.locator('textarea') })
      await compose.locator('textarea').first().fill(text)
      await page.getByRole('button', { name: /^publicar$/i }).last().click()
      // O compositor fecha antes: o texto dele (textarea, prévia) não pode
      // contar como "card novo".
      await expect(compose).toHaveCount(0, { timeout: 5_000 })
      // Só o card ATUAL do feed (dentro de <main>, fora de qualquer diálogo).
      // Sem trocar de aba e sem esperar eco de relay (dev-seed é hermético).
      const currentCard = page.locator('main [data-testid="post-card-body"]').filter({ hasText: text })
      await expect(currentCard).toBeVisible({ timeout: 5_000 })
      expect(await currentCard.evaluate((el) => el.closest('[role="dialog"]') === null)).toBe(true)
      await expect(global).toHaveAttribute('aria-selected', 'true')
    } finally {
      await alice.context.close()
    }
  })

  test('prévia do compositor tem as mesmas medidas do card do feed', async ({ browser }) => {
    const alice = await setupUser(browser, 'alice')
    const { page } = alice
    try {
      await page.setViewportSize({ width: 375, height: 812 })
      const rect = (sel: string) =>
        page.evaluate((q) => {
          const r = document.querySelector(q)!.getBoundingClientRect()
          return { w: Math.round(r.width), h: Math.round(r.height) }
        }, sel)
      await expect(page.locator('main [data-testid="post-card-body"]')).toHaveCount(1)
      const feed = await rect('main > div:has([data-testid="post-card-body"])')
      await page.getByRole('button', { name: 'Novo drift' }).click()
      await page.getByRole('dialog').locator('textarea').first().fill('medidas da prévia')
      await page.getByRole('button', { name: 'Prévia', exact: true }).click()
      await expect(page.locator('[data-compose-preview="true"] [data-feed-card-frame="true"]')).toBeVisible()
      const preview = await rect('[data-compose-preview="true"] [data-feed-card-frame="true"]')
      expect(preview).toEqual(feed)
    } finally {
      await alice.context.close()
    }
  })

  test('tocar no autor abre o perfil; Seguir vira Seguindo', async ({ browser }) => {
    const alice = await setupUser(browser, 'alice')
    const { page } = alice
    try {
      const chip = page.getByRole('button', { name: /^Abrir perfil de / }).first()
      await expect(chip).toBeVisible()
      const label = (await chip.getAttribute('aria-label')) ?? ''
      await chip.click()
      const name = label.replace(/^Abrir perfil de /, '')
      const perfil = page.getByTestId('profile-other').or(page.getByTestId('profile-own'))
      await expect(perfil).toBeVisible()
      await expect(page.getByTestId('profile-name')).toHaveText(name)
      if (await page.getByTestId('profile-other').isVisible()) {
        const seguir = page.getByRole('button', { name: 'Seguir', exact: true })
        const box = await seguir.boundingBox()
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
        await seguir.click()
        await expect(page.getByRole('button', { name: 'Seguindo', exact: true })).toBeVisible()
      }
    } finally {
      await alice.context.close()
    }
  })

  test('?u=<npub> abre o perfil de outra pessoa com Seguir', async ({ browser }) => {
    const alice = await setupUser(browser, 'alice')
    const { page } = alice
    try {
      const frankNpub = nip19.npubEncode(NAMED_BY_NAME.frank!.pub)
      await page.goto(`/?dev-seed=lite&as=alice&u=${frankNpub}`)
      await page.getByRole('dialog').getByRole('button', { name: 'Pular', exact: true }).click({ timeout: 5_000 }).catch(() => {})
      await expect(page.getByTestId('profile-other')).toBeVisible({ timeout: 30_000 })
      await page.getByRole('button', { name: 'Seguir', exact: true }).click()
      await expect(page.getByRole('button', { name: 'Seguindo', exact: true })).toBeVisible()
      // o link sai da URL para não reabrir num refresh
      expect(new URL(page.url()).searchParams.get('u')).toBeNull()
    } finally {
      await alice.context.close()
    }
  })

  test('?u= inválido não abre nada e também sai da URL', async ({ browser }) => {
    const alice = await setupUser(browser, 'alice')
    const { page } = alice
    try {
      await page.goto('/?dev-seed=lite&as=alice&u=npub1naoexiste')
      await page.getByRole('dialog').getByRole('button', { name: 'Pular', exact: true }).click({ timeout: 5_000 }).catch(() => {})
      await expect(page.getByRole('tab', { name: /^Global/ })).toBeVisible({ timeout: 30_000 })
      await expect.poll(() => new URL(page.url()).searchParams.has('u'), { timeout: 10_000 }).toBe(false)
      await expect(page.getByTestId('profile-other')).toHaveCount(0)
    } finally {
      await alice.context.close()
    }
  })

  test('CONTRAPROVA: post de quem você não segue soma "1 novo" só em Global e Em alta', async ({ browser }) => {
    const alice = await setupUser(browser, 'alice')
    const { page } = alice
    try {
      // Seguindo ativa: assim Global e Em alta podem mostrar o ponto.
      await page.getByRole('tab', { name: /^Seguindo/ }).click()
      await expect(page.getByRole('tab', { name: /^Seguindo/ })).toHaveAttribute('aria-selected', 'true')
      const before = await unseen(page)
      await frankPosts(page)
      await expect.poll(async () => (await unseen(page)).global).toBe(before.global + 1)
      const after = await unseen(page)
      expect(after.trending).toBe(before.trending + 1)
      expect(after.following).toBe(0)
      expect(after.contagio).toBe(before.contagio)
      await expect(page.getByRole('tab', { name: /^Global, \d+ novos?$/ })).toBeVisible()
      await expect(page.getByRole('tab', { name: /^Em alta, \d+ novos?$/ })).toBeVisible()
      await expect(page.getByRole('tab', { name: /^Boca a boca, \d+ novos?/ })).toHaveCount(before.contagio > 0 ? 1 : 0)
    } finally {
      await alice.context.close()
    }
  })
})
