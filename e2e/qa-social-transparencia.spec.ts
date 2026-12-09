/**
 * QA Redes Sociais — TRANSPARÊNCIA ("por que vi isto") e DENUNCIANTE EM MASSA.
 * Docs/qa/qa-redes-sociais.md (cenários RS-09..RS-11).
 *
 * Seed lite: Bob segue só Alice. Frank (que Bob não segue) publica; Alice
 * dá DRIFT → o post chega na aba Contágio do Bob "por Alice".
 */
import { test, expect } from '@playwright/test'
import { ALL_IDENTITIES, NAMED_BY_NAME } from '../src/lib/dev-seed/fixtures'
import { setupUser } from './fixtures/users'
import { ingest, postEv, postState, reportEv, spreadEv, sql, type Persona } from './qa-social-helpers'

function note(label: string, value: unknown) {
  test.info().annotations.push({ type: label, description: JSON.stringify(value) })
  console.log(`[qa-social] ${label}: ${JSON.stringify(value)}`)
}

const asPersona = (name: string): Persona => {
  const id = NAMED_BY_NAME[name]!
  return { name, sk: id.sk, pub: id.pub }
}

test.describe('RS transparência e denúncia', () => {
  test('RS-09 "chegou por" explica o post em Boca a boca; no Global não há explicação por post', async ({ browser }) => {
    const bob = await setupUser(browser, 'bob')
    const page = bob.page
    try {
      const text = `qa-social via alice ${Date.now()}`
      const post = postEv(asPersona('frank'), text, { ageS: 120 })
      await ingest(page, [post, spreadEv(asPersona('alice'), post, 60)])

      // PROVA: em Boca a boca o post vem com "↪ chegou por"
      await page.getByRole('tab', { name: 'Boca a boca' }).click()
      await page.waitForTimeout(1500)
      const ids = await page.evaluate(async () =>
        (await import('/src/lib/feed.ts')).useFeedStore.getState().posts.map((p: { id: string; arrivedVia?: string[] }) => [p.id, p.arrivedVia ?? []]),
      )
      const entry = ids.find(([id]) => id === post.id)
      note('contagio', { presente: !!entry, via: entry?.[1] })
      expect(entry, 'post trazido pela Alice deve estar no Contágio do Bob').toBeTruthy()
      expect((entry![1] as string[]).includes(NAMED_BY_NAME.alice!.pub)).toBe(true)

      // chega no card e confere a pílula
      for (let i = 0; i < 30; i++) {
        if (await page.getByText(text, { exact: true }).isVisible().catch(() => false)) break
        await page.locator('body').click({ position: { x: 5, y: 5 } })
        await page.keyboard.press('ArrowUp') // próximo card, sem publicar
        await page.waitForTimeout(250)
      }
      const chipVisible = await page.getByText(/chegou por/i).first().isVisible().catch(() => false)
      await page.screenshot({ path: test.info().outputPath('rs09-contagio.png') })
      note('pilula-chegou-por', { visivel: chipVisible })
      expect(chipVisible, 'a pílula "chegou por" aparece no card').toBe(true)

      // CONTRAPROVA: o mesmo post no Global não tem nenhuma explicação
      await page.getByRole('tab', { name: 'global' }).click()
      await page.waitForTimeout(800)
      const globalHasVia = await page.evaluate(async (id) => {
        const f = await import('/src/lib/feed.ts')
        const p = f.useFeedStore.getState().posts.find((x: { id: string }) => x.id === id) as { arrivedVia?: string[] } | undefined
        return (p?.arrivedVia ?? []).length
      }, post.id)
      expect(globalHasVia).toBe(0)

      // Guia (v3.1: Perfil → Ajustes → Como a ordem funciona): explica a aba
      // pelo nome público — "Boca a boca" — e nunca diz "contágio"
      await page.getByRole('button', { name: 'Perfil', exact: true }).click()
      await page.getByRole('button', { name: 'Ajustes', exact: true }).click()
      await page.getByRole('button', { name: /^Como a ordem funciona/ }).click()
      await page.waitForTimeout(600)
      const guide = await page.getByRole('dialog').last().innerText().catch(() => '')
      note('guia-ordem', { trecho: guide.replace(/\s+/g, ' ').slice(0, 400) })
      expect(guide.length, 'o guia abriu').toBeGreaterThan(200)
      expect(guide, 'texto público nunca diz "contágio"').not.toMatch(/contágio/i)
    } finally {
      await bob.context.close()
    }
  })

  test('RS-10 cartel: as 3 contas de maior peso escondem qualquer post como "illegal"', async ({ browser }) => {
    const bob = await setupUser(browser, 'bob')
    const page = bob.page
    try {
      const top = await sql<{ npub: string; weight: number }>(page, `SELECT npub, weight FROM users ORDER BY weight DESC LIMIT 4`)
      const cartel: Persona[] = top.map((u) => {
        const id = ALL_IDENTITIES.find((i) => i.pub === u.npub)!
        return { name: id.name, sk: id.sk, pub: id.pub }
      })
      const victim = asPersona('erin')
      const post = postEv(victim, `qa-social post inocente da Erin ${Date.now()}`, { ageS: 600 })
      await ingest(page, [post])

      // CONTRAPROVA: 1 único veterano (o de MAIOR peso), sozinho, não consegue
      await ingest(page, [reportEv(cartel[0]!, post.id, victim.pub, 'illegal')])
      const solo = await postState(page, post.id)
      expect(solo.score, 'um único denunciante não pode esconder nada').toBeGreaterThan(-999)

      let k = 1
      for (; k < cartel.length; k++) {
        if ((await postState(page, post.id)).score <= -999) break
        await ingest(page, [reportEv(cartel[k]!, post.id, victim.pub, 'illegal')])
      }
      const st = await postState(page, post.id)
      const [{ n }] = await sql<{ n: number }>(page, `SELECT COUNT(*) AS n FROM users`)
      note('cartel', {
        usuariosNaBase: n,
        pesos: top.map((u) => Math.round(u.weight * 10) / 10),
        denunciantesUsados: k,
        moderado: st.score <= -999,
      })
      expect(st.score).toBeLessThanOrEqual(-999)
    } finally {
      await bob.context.close()
    }
  })

  test('RS-11 denunciante em massa: um usuário denuncia 30 posts de um inocente — sem freio, sem efeito sozinho', async ({ browser }) => {
    const alice = await setupUser(browser, 'alice')
    const page = alice.page
    try {
      const victim = asPersona('frank')
      const posts = Array.from({ length: 30 }, (_, i) => postEv(victim, `qa-social frank ${i} ${Date.now()}`, { ageS: 900 - i }))
      await ingest(page, posts)
      const before = await sql<{ w: number }>(page, `SELECT weight AS w FROM users WHERE npub = ?`, [victim.pub])
      // denúncias assinadas pela Alice (peso ~71 → 1,4 pt cada)
      await ingest(page, posts.map((p) => reportEv(asPersona('alice'), p.id, victim.pub, 'harassment')))
      const accepted = await sql<{ n: number }>(page, `SELECT COUNT(*) AS n FROM reports WHERE reporter_pub = ? AND post_id IN (${posts.map(() => '?').join(',')})`, [NAMED_BY_NAME.alice!.pub, ...posts.map((p) => p.id)])
      const moderated = await sql<{ n: number }>(page, `SELECT COUNT(*) AS n FROM posts WHERE score <= -999 AND id IN (${posts.map(() => '?').join(',')})`, posts.map((p) => p.id))
      const after = await sql<{ w: number }>(page, `SELECT weight AS w FROM users WHERE npub = ?`, [victim.pub])
      note('denunciante-em-massa', {
        aceitas: accepted[0]!.n,
        moderados: moderated[0]!.n,
        pesoVitimaAntes: before[0]?.w,
        pesoVitimaDepois: after[0]?.w,
      })
      // PROVA anti-abuso: sozinho não esconde nada
      expect(moderated[0]!.n).toBe(0)
      // RISCO registrado: nenhum limite/atrito — as 30 foram aceitas
      expect(accepted[0]!.n).toBe(30)
    } finally {
      await alice.context.close()
    }
  })
})
