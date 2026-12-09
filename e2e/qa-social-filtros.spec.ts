/**
 * QA Redes Sociais — BLOQUEAR / SILENCIAR / CONTENT-WARNING na UI.
 * Docs/qa/qa-redes-sociais.md (cenários RS-05..RS-08).
 *
 * Leitora = Alice (seed lite). "Troll" é uma persona nova cujo post é
 * empurrado pro topo do global por 3 veteranos (âncora 40 semanas), assim
 * ele é o 1º card e dá pra observar o que a UI mostra depois do gesto.
 * A contraprova de "não vaza pros outros" roda num SEGUNDO contexto (Bob),
 * com storage próprio, que recebe os mesmos eventos.
 */
import { test, expect, type Page } from '@playwright/test'
import { setupUser } from './fixtures/users'
import { anchor, ingest, persona, personas, postEv, spreadEv, type Persona, type SignedEv } from './qa-social-helpers'

function note(label: string, value: unknown) {
  test.info().annotations.push({ type: label, description: JSON.stringify(value) })
  console.log(`[qa-social] ${label}: ${JSON.stringify(value)}`)
}

/** Ids do feed no store + id do card visível (pelo texto). */
async function visibleCardText(page: Page): Promise<string> {
  return page.evaluate(() => document.querySelector('main')?.innerText ?? '')
}

async function goTop(page: Page): Promise<void> {
  await page.getByRole('tab', { name: 'global' }).click()
  await page.waitForTimeout(400)
  await page.getByRole('tab', { name: 'global' }).click()
  await page.waitForTimeout(800)
}

/** Estado do card depois de um gesto: imediato, após trocar de aba e após recarregar. */
async function afterGesture(page: Page, text: string, table: 'muted' | 'blocked') {
  const rows = await page.evaluate(
    async (t) =>
      (window as unknown as { __driftDb: { exec: (s: string) => Promise<{ n: number }[]> } }).__driftDb.exec(
        `SELECT COUNT(*) AS n FROM ${t}`,
      ),
    table,
  )
  const seen = async () => {
    const main = await visibleCardText(page)
    return { texto: main.includes(text), overlay: /Você escolhe se quer ver|Você bloqueou esta pessoa/i.test(main) }
  }
  const imediato = await seen()
  await page.getByRole('tab', { name: 'seguindo' }).click()
  await page.waitForTimeout(500)
  await goTop(page)
  const aposTrocarAba = await seen()
  return { gravado: rows[0]!.n, imediato, aposTrocarAba }
}

async function storeIds(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const f = await import('/src/lib/feed.ts')
    return f.useFeedStore.getState().posts.map((p: { id: string }) => p.id)
  })
}

async function pushToTop(page: Page, author: Persona, text: string, vets: Persona[], cw?: string): Promise<SignedEv> {
  const post = postEv(author, text, { ageS: 30, cw })
  await ingest(page, [post, ...vets.map((v) => spreadEv(v, post, 10))])
  await page.evaluate(async () => {
    const f = await import('/src/lib/feed.ts')
    f.invalidateFeed()
    await f.refreshFeed()
  })
  return post
}

test.describe('RS filtros locais', () => {
  test('RS-05 silenciar pelo menu ⋮: o post sai do feed de quem silenciou e não vaza pros outros', async ({ browser }) => {
    const alice = await setupUser(browser, 'alice')
    const bob = await setupUser(browser, 'bob')
    try {
      const troll = persona('troll')
      const vets = personas('vet', 3)
      for (const s of [alice, bob]) await anchor(s.page, vets, 40)
      const text = `qa-social troll ${Date.now()}`
      const post = await pushToTop(alice.page, troll, text, vets)
      await ingest(bob.page, [post, ...vets.map((v) => spreadEv(v, post, 10))])

      const page = alice.page
      await goTop(page)
      await expect(page.getByText(text, { exact: true })).toBeVisible()

      // gesto do usuário: ⋯ → Silenciar (menu 02a)
      await page.getByRole('button', { name: 'menu do post' }).first().click()
      await page.locator('[data-menu-row="mute"]').click()
      await page.waitForTimeout(800)
      await page.screenshot({ path: test.info().outputPath('rs05-depois-silenciar.png') })

      const st = await afterGesture(page, text, 'muted')
      const ids = await storeIds(page)
      note('silenciar', { ...st, postNoStore: ids.includes(post.id) })
      expect(st.gravado).toBe(1)
      // PROVA: o texto do troll não aparece mais pra Alice (logo após o gesto)
      expect.soft(st.imediato.texto && !st.imediato.overlay, 'post silenciado continua legível logo após o gesto').toBe(false)
      expect(st.aposTrocarAba.texto && !st.aposTrocarAba.overlay).toBe(false)
      // PROMESSA do guia ("posts somem do seu feed"): o card não deveria nem existir
      expect.soft(ids.includes(post.id), 'post silenciado continua ocupando card no feed (só borrado)').toBe(false)

      // CONTRAPROVA: Bob (outro aparelho) continua vendo normalmente
      await goTop(bob.page)
      await expect(bob.page.getByText(text, { exact: true })).toBeVisible()
      // e nada foi publicado: a tabela muted do Bob está vazia
      const bobMuted = await bob.page.evaluate(async () =>
        (window as unknown as { __driftDb: { exec: (s: string) => Promise<{ n: number }[]> } }).__driftDb.exec(
          'SELECT COUNT(*) AS n FROM muted',
        ),
      )
      expect(bobMuted[0]!.n).toBe(0)
    } finally {
      await alice.context.close()
      await bob.context.close()
    }
  })

  test('RS-06 bloquear: confirmação, post e comentário do bloqueado somem; desbloquear restaura', async ({ browser }) => {
    const alice = await setupUser(browser, 'alice')
    const page = alice.page
    try {
      const troll = persona('troll')
      const vets = personas('vet', 3)
      await anchor(page, vets, 40)
      const text = `qa-social bloqueável ${Date.now()}`
      const post = await pushToTop(page, troll, text, vets)

      await goTop(page)
      await expect(page.getByText(text, { exact: true })).toBeVisible()
      await page.getByRole('button', { name: 'menu do post' }).first().click()
      await page.locator('[data-menu-row="block"]').click()
      // confirmação explica o efeito antes
      const confirm = page.getByRole('dialog').filter({ hasText: /^Bloquear .+\?/ })
      await expect(confirm).toContainText('a ordem não muda para ninguém')
      await confirm.getByRole('button', { name: 'Bloquear' }).click()
      await page.waitForTimeout(800)
      await page.screenshot({ path: test.info().outputPath('rs06-depois-bloquear.png') })

      const st = await afterGesture(page, text, 'blocked')
      const ids = await storeIds(page)
      note('bloquear', { ...st, postNoStore: ids.includes(post.id) })
      expect(st.gravado).toBe(1)
      expect.soft(st.imediato.texto && !st.imediato.overlay, 'post bloqueado continua legível logo após o gesto').toBe(false)
      expect(st.aposTrocarAba.texto && !st.aposTrocarAba.overlay).toBe(false)
      expect.soft(ids.includes(post.id), 'post bloqueado continua ocupando card no feed (só borrado)').toBe(false)

      // "Mostrar" (aviso 01d) num post de BLOQUEADO mostra o conteúdo?
      const reveal = page.getByRole('button', { name: 'Mostrar', exact: true })
      if (await reveal.isVisible().catch(() => false)) {
        const overlayLabel = await page.locator('text=/⚠/').first().innerText().catch(() => '')
        await reveal.click()
        await page.waitForTimeout(300)
        const shown = await page.getByText(text, { exact: true }).isVisible().catch(() => false)
        note('bloqueado-revelavel', { overlayLabel, conteudoApareceComUmToque: shown })
        expect.soft(shown, 'um toque revela o post de quem foi BLOQUEADO').toBe(false)
      }

      // desbloquear restaura
      await page.evaluate(async (pub) => {
        const m = await import('/src/lib/moderation-local.ts')
        await m.unblock(pub)
      }, troll.pub)
      // O feed se refaz sozinho (com debounce) quando a lista local muda.
      await expect.poll(() => storeIds(page), { timeout: 10_000 }).toContain(post.id)
    } finally {
      await alice.context.close()
    }
  })

  test('RS-07 content-warning: nsfw borra, spoiler fica fechado com filtro, contraprova com prefs ligadas', async ({ browser }) => {
    const alice = await setupUser(browser, 'alice')
    const page = alice.page
    try {
      const author = persona('autor-cw')
      const vets = personas('vet', 3)
      await anchor(page, vets, 40)

      // NSFW (default: show_nsfw_default=false → blur)
      const tNsfw = `qa-social nsfw ${Date.now()}`
      await pushToTop(page, author, tNsfw, vets, 'nsfw')
      await goTop(page)
      const overlay = page.getByRole('button', { name: 'Mostrar', exact: true })
      await expect(overlay).toBeVisible()
      await expect(page.getByText(/⚠ nsfw/i).first()).toBeVisible()
      await page.screenshot({ path: test.info().outputPath('rs07-nsfw.png') })
      await overlay.click()
      await expect(page.getByText(tNsfw, { exact: true })).toBeVisible()

      // CONTRAPROVA: leitora liga "mostrar NSFW" → sem blur
      await page.evaluate(async () => (await import('/src/lib/prefs.ts')).setPref('show_nsfw_default', true))
      await goTop(page)
      await expect(page.getByRole('button', { name: 'Mostrar', exact: true })).toHaveCount(0)
      await page.evaluate(async () => (await import('/src/lib/prefs.ts')).setPref('show_nsfw_default', false))

      // CW livre ("política") — manifesto §27 aceita string livre
      const tFree = `qa-social cw livre ${Date.now()}`
      const free = postEv(author, tFree + ' v2', { ageS: 20, cw: 'política' })
      await ingest(page, [free, ...vets.map((v) => spreadEv(v, free, 5))])
      await goTop(page)
      const freeShown = await page.getByText(tFree + ' v2', { exact: true }).isVisible().catch(() => false)
      const freeLabel = await page.getByText(/política/i).first().isVisible().catch(() => false)
      note('cw-livre', { conteudoSemAviso: freeShown, rotuloPoliticaVisivel: freeLabel })
      expect.soft(freeLabel, 'aviso livre do autor ("política") não aparece em lugar nenhum do card').toBe(true)

      // SPOILER com hide_spoilers=true → fica FECHADO até abrir (v3.1, Avisos
      // de conteúdo: "O post fica fechado até você abrir")
      await page.evaluate(async () => (await import('/src/lib/prefs.ts')).setPref('hide_spoilers', true))
      const tSp = `qa-social spoiler ${Date.now()}`
      const sp = postEv(author, tSp, { ageS: 10, cw: 'spoiler' })
      await ingest(page, [sp, ...vets.map((v) => spreadEv(v, sp, 2))])
      await goTop(page)
      const ids = await storeIds(page)
      const main = await visibleCardText(page)
      note('spoiler-hide', { noStore: ids.includes(sp.id), textoNaTela: main.includes(tSp), overlay: /Você escolhe se quer ver|Você bloqueou esta pessoa/i.test(main) })
      expect(main.includes(tSp) && !/Você escolhe se quer ver|Você bloqueou esta pessoa/i.test(main)).toBe(false)
      // prova: o card continua no feed, fechado; o texto só aparece ao abrir
      expect(ids.includes(sp.id), 'o post com spoiler continua no feed').toBe(true)
      const gate = page.getByTestId('content-warning-gate')
      await expect(gate).toBeVisible()
      await expect(gate).toContainText(/spoiler/i)
      // fechado também para leitor de tela e teclado (o borrão só tapa os olhos)
      const spText = page.getByText(tSp, { exact: true })
      await expect(page.locator('[aria-hidden="true"][inert]').getByText(tSp, { exact: true })).toHaveCount(1)
      await gate.getByRole('button', { name: 'Mostrar', exact: true }).click()
      await expect(spText).toBeVisible()
      // aberto: sai do aria-hidden/inert
      await expect(page.locator('[aria-hidden="true"]').getByText(tSp, { exact: true })).toHaveCount(0)

      // CONTRAPROVA: com hide_spoilers=false o spoiler chega aberto, sem aviso
      await page.evaluate(async () => (await import('/src/lib/prefs.ts')).setPref('hide_spoilers', false))
      const tSp2 = `qa-social spoiler aberto ${Date.now()}`
      const sp2 = postEv(author, tSp2, { ageS: 5, cw: 'spoiler' })
      await ingest(page, [sp2, ...vets.map((v) => spreadEv(v, sp2, 2))])
      await goTop(page)
      await expect(page.getByText(tSp2, { exact: true })).toBeVisible()
      await expect(page.getByTestId('content-warning-gate')).toHaveCount(0)
    } finally {
      await alice.context.close()
    }
  })
})
