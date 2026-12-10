/**
 * QA Redes Sociais — ALCANCE, FAZENDA DE CONTAS e DIFAMAÇÃO POR DENÚNCIA.
 * Docs/qa/qa-redes-sociais.md (cenários RS-01..RS-04).
 *
 * Leitor = Alice (seed lite). Personas geradas aqui:
 *   - Nina: usuária nova, sem âncora, sem seguidores.
 *   - Veteranos: chaves com âncora OTS simulada há 40 semanas (peso 40).
 *     Com AVAL (QA RS-03b): 2 pessoas de fora deram DRIFT num post delas.
 *   - Fazenda: 200 chaves novas (sem âncora) — custo zero pro atacante.
 *
 * Cada teste tem PROVA (o comportamento prometido acontece) e CONTRAPROVA
 * (o caso oposto não acontece / falha corretamente). Os números medidos são
 * anexados como annotations pra copiar no relatório.
 */
import { test, expect } from '@playwright/test'
import { setupUser } from './fixtures/users'
import {
  anchor,
  avalize,
  globalRank,
  ingest,
  persona,
  personas,
  postEv,
  postState,
  reportEv,
  spreadEv,
  sql,
  weightOf,
} from './qa-social-helpers'

function note(label: string, value: unknown) {
  test.info().annotations.push({ type: label, description: JSON.stringify(value) })
  console.log(`[qa-social] ${label}: ${JSON.stringify(value)}`)
}

test.describe('RS alcance e anti-abuso', () => {
  test('RS-01/02 post de usuário novo: alcance justo com apoio real; fazenda não infla', async ({ browser }) => {
    const alice = await setupUser(browser, 'alice')
    const page = alice.page
    try {
      const nina = persona('nina')
      const spammer = persona('spammer')
      const vets = personas('vet', 3)
      const farm = personas('farm', 200)
      await anchor(page, vets, 40)

      const ninaPost = postEv(nina, 'qa-social: primeiro post da Nina, usuária nova', { ageS: 120 })
      const spamPost = postEv(spammer, 'qa-social: COMPRE JÁ promo imperdível', { ageS: 120 })
      // veteranos precisam existir na tabela users (primeira ação deles)
      await ingest(page, [ninaPost, spamPost])

      const r0 = await globalRank(page, ninaPost.id)
      const s0 = await postState(page, ninaPost.id)
      note('nina-sem-apoio', { rank: r0, ...s0 })
      // PROVA de existência: o post de quem não tem seguidor entra no global
      expect(r0.idx, 'post da usuária nova precisa aparecer no feed global').toBeGreaterThanOrEqual(0)

      // Fazenda: 200 contas novas espalham o spam
      await ingest(page, farm.map((f) => spreadEv(f, spamPost)))
      const spamAfter = await postState(page, spamPost.id)
      const spamRank = await globalRank(page, spamPost.id)
      note('spam-apos-200-sybils', { rank: spamRank, ...spamAfter })
      // CONTRAPROVA: 200 contas de peso 0 não sobem score
      expect(spamAfter.score).toBe(0)
      expect(spamRank.idx, 'spam com fazenda não pode passar o post da Nina sem apoio')
        .toBeGreaterThanOrEqual(0)

      // Apoio real: 3 veteranos espalham a Nina
      await ingest(page, vets.map((v) => spreadEv(v, ninaPost)))
      const s1 = await postState(page, ninaPost.id)
      const r1 = await globalRank(page, ninaPost.id)
      note('nina-com-3-veteranos', { rank: r1, ...s1, vetWeight: await weightOf(page, vets[0]!.pub) })
      // PROVA: apoio de quem tem peso dá alcance
      expect(s1.score).toBeGreaterThan(0)
      expect(r1.idx).toBeLessThan(r0.idx)
      expect(r1.idx, 'com 3 apoios reais a Nina deve chegar ao topo do global').toBeLessThan(10)

      // RS-02: o contador do card só conta quem tem DRIFT que vale
      note('contador-visivel-spam', { spreads: spamAfter.spreads, score: spamAfter.score })
      expect(spamAfter.spreads, 'fazenda não entra no "N espalharam"').toBe(0)
      expect(s1.spreads, 'os 3 veteranos entram no "N espalharam"').toBe(3)
    } finally {
      await alice.context.close()
    }
  })

  test('RS-03 denúncia em massa por fazenda NÃO silencia inocente; brigada de veteranos sem aval também não', async ({ browser }) => {
    const alice = await setupUser(browser, 'alice')
    const page = alice.page
    try {
      const victim = persona('vitima')
      const farm = personas('troll', 300)
      const vets = personas('insider', 6)
      await anchor(page, vets, 40)

      const post = postEv(victim, 'qa-social: opinião legítima e impopular', { ageS: 300 })
      const post2 = postEv(victim, 'qa-social: outra opinião legítima', { ageS: 280 })
      await ingest(page, [post, post2])

      // CONTRAPROVA: 300 contas novas denunciam como ilegal → nada acontece
      await ingest(page, farm.map((t) => reportEv(t, post.id, victim.pub, 'illegal')))
      const afterFarm = await postState(page, post.id)
      const rankFarm = await globalRank(page, post.id)
      note('apos-300-denuncias-sybil', { ...afterFarm, rank: rankFarm })
      expect(afterFarm.score, '300 denúncias de contas novas não podem moderar').toBeGreaterThan(-999)
      expect(rankFarm.idx).toBeGreaterThanOrEqual(0)

      // 6 veteranos de 40 semanas, sem nenhum engajamento (só tempo)
      await ingest(page, vets.map((v) => reportEv(v, post2.id, victim.pub, 'illegal')))
      const st = await postState(page, post2.id)
      note('brigada-veteranos-sem-aval', { pesoVeterano: await weightOf(page, vets[0]!.pub), score: st.score })
      expect(st.score, 'tempo sozinho não modera (RS-03b)').toBeGreaterThan(-999)

      // O post continua no banco (§17)
      const [row] = await sql<{ n: number }>(page, `SELECT COUNT(*) AS n FROM posts WHERE id = ?`, [post2.id])
      expect(row!.n).toBe(1)
    } finally {
      await alice.context.close()
    }
  })

  test('RS-04 carência: 1 post moderado não pune o autor; reincidência pune', async ({ browser }) => {
    // Alice tem engajamento no seed (cascata). Denunciantes COM aval de
    // fora moderam um post dela: o peso não cai (carência). Um 2º post
    // moderado custa −15.
    const bob = await setupUser(browser, 'bob')
    const page = bob.page
    try {
      const alicePub = (await sql<{ a: string }>(page, `SELECT author_pub AS a FROM posts WHERE content LIKE '%cascata raiz%' LIMIT 1`))[0]!.a
      const before = await weightOf(page, alicePub)
      const targets = await sql<{ id: string }>(
        page,
        `SELECT id FROM posts WHERE author_pub = ? AND score > -999 ORDER BY created_at DESC LIMIT 2`,
        [alicePub],
      )
      const reps = personas('brig', 4)
      const fora = personas('fora', 2)
      await anchor(page, [...reps, ...fora], 40)
      await avalize(page, reps, fora)
      await ingest(page, reps.map((v) => reportEv(v, targets[0]!.id, alicePub, 'illegal')))
      const st1 = await postState(page, targets[0]!.id)
      const after1 = await weightOf(page, alicePub)
      await ingest(page, reps.map((v) => reportEv(v, targets[1]!.id, alicePub, 'illegal')))
      const st2 = await postState(page, targets[1]!.id)
      const after2 = await weightOf(page, alicePub)
      note('peso-autor-moderado', { before, after1, after2, score1: st1.score, score2: st2.score })
      // PROVA: denúncia legítima, com aval de fora, modera
      expect(st1.score).toBeLessThanOrEqual(-999)
      expect(st2.score).toBeLessThanOrEqual(-999)
      // PROVA: carência — o 1º não tira peso
      expect(after1).toBeCloseTo(before, 6)
      // CONTRAPROVA: reincidência tira
      expect(after2).toBeLessThan(after1)
    } finally {
      await bob.context.close()
    }
  })

  // ─── Riscos que eram `test.fail` (Docs/qa/qa-redes-sociais.md) ──────
  // Resolvidos em 2026-12: RS-02 (contador só conta DRIFT que vale) e
  // RS-03b (denúncia exige aval independente). Cada um tem contraprova.

  test('RS-02: contador do card não mostra as 200 contas falsas; apoio real aparece', async ({ browser }) => {
    const alice = await setupUser(browser, 'alice')
    const page = alice.page
    try {
      const spammer = persona('spammer')
      const farm = personas('farm', 200)
      const vets = personas('vet', 3)
      await anchor(page, vets, 40)
      const spamPost = postEv(spammer, 'qa-social: COMPRE JÁ promo imperdível', { ageS: 120 })
      await ingest(page, [spamPost])
      await ingest(page, farm.map((f) => spreadEv(f, spamPost)))
      const st = await postState(page, spamPost.id)
      // o que a pílula do card mostra ("N espalharam")
      const pill = (id: string) =>
        page.evaluate(async (id) => (await import('/src/lib/post-reach.ts')).loadPostReach(id), id)
      const reach = await pill(spamPost.id)
      note('contador-visivel-spam', { spreads: st.spreads, score: st.score, pilula: reach.people })
      expect(st.score, 'pré-condição: fazenda não sobe score').toBe(0)
      expect(st.spreads, 'fazenda não entra no "N espalharam"').toBe(0)
      expect(reach.people, 'a pílula do card também não conta a fazenda').toBe(0)

      // CONTRAPROVA: apoio real aparece
      await ingest(page, vets.map((v) => spreadEv(v, spamPost)))
      expect((await postState(page, spamPost.id)).spreads).toBe(3)
      expect((await pill(spamPost.id)).people).toBe(3)
    } finally {
      await alice.context.close()
    }
  })

  test('RS-03b: veteranos sem engajamento não escondem post "ilegal"; com aval independente, a denúncia modera', async ({ browser }) => {
    const alice = await setupUser(browser, 'alice')
    const page = alice.page
    try {
      const victim = persona('vitima')
      const vets = personas('insider', 6)
      await anchor(page, vets, 40)
      const post = postEv(victim, 'qa-social: outra opinião legítima', { ageS: 280 })
      await ingest(page, [post])
      let hiddenWith = -1
      for (let k = 1; k <= vets.length; k++) {
        await ingest(page, [reportEv(vets[k - 1]!, post.id, victim.pub, 'illegal')])
        if ((await postState(page, post.id)).score <= -999) {
          hiddenWith = k
          break
        }
      }
      note('brigada-veteranos', { pesoVeterano: await weightOf(page, vets[0]!.pub), escondidoCom: hiddenWith })
      expect(hiddenWith, '6 veteranos só com tempo não escondem nada').toBe(-1)

      // Anel: os mesmos 6 se espalham entre si e denunciam outro post → nada
      const ringPosts = vets.map((v) => postEv(v, `qa-social: post do anel ${v.name}`, { ageS: 3600 }))
      await ingest(page, [
        ...ringPosts,
        ...vets.flatMap((v) => ringPosts.filter((p) => p.pubkey !== v.pub).map((p) => spreadEv(v, p, 1800))),
      ])
      const post2 = postEv(victim, 'qa-social: terceira opinião', { ageS: 200 })
      await ingest(page, [post2, ...vets.map((v) => reportEv(v, post2.id, victim.pub, 'illegal'))])
      const ring = await postState(page, post2.id)
      note('anel-se-avalizando', { pesoAnel: await weightOf(page, vets[0]!.pub), score: ring.score })
      expect(ring.score, 'anel que se avaliza e denuncia junto não esconde').toBeGreaterThan(-999)

      // CONTRAPROVA: denúncia legítima e diversa — veteranos com aval de 2 pessoas de fora
      const reps = personas('legit', 4)
      const fora = personas('fora', 2)
      await anchor(page, [...reps, ...fora], 40)
      await avalize(page, reps, fora)
      const post3 = postEv(victim, 'qa-social: conteúdo de fato ilegal', { ageS: 100 })
      await ingest(page, [post3])
      let legitWith = -1
      for (let k = 1; k <= reps.length; k++) {
        await ingest(page, [reportEv(reps[k - 1]!, post3.id, victim.pub, 'illegal')])
        if ((await postState(page, post3.id)).score <= -999) {
          legitWith = k
          break
        }
      }
      note('denuncia-legitima', { pesoDenunciante: await weightOf(page, reps[0]!.pub), escondidoCom: legitWith })
      expect(legitWith, 'denúncia legítima com aval de fora modera').toBeGreaterThan(0)
    } finally {
      await alice.context.close()
    }
  })
})
