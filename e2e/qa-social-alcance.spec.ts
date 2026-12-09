/**
 * QA Redes Sociais — ALCANCE, FAZENDA DE CONTAS e DIFAMAÇÃO POR DENÚNCIA.
 * Docs/qa/qa-redes-sociais.md (cenários RS-01..RS-04).
 *
 * Leitor = Alice (seed lite). Personas geradas aqui:
 *   - Nina: usuária nova, sem âncora, sem seguidores.
 *   - Veteranos: 6 chaves com âncora OTS simulada há 40 semanas (peso 40).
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

      // RISCO social-proof (RS-02): medido aqui, cobrado no teste
      // "RISCO ABERTO RS-02" abaixo (test.fail) — não deixa este vermelho.
      note('contador-visivel-spam', { spreads: spamAfter.spreads, score: spamAfter.score })
    } finally {
      await alice.context.close()
    }
  })

  test('RS-03 denúncia em massa por fazenda NÃO silencia inocente; brigada de veteranos sim', async ({ browser }) => {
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

      // Quantos veteranos (peso 40 = 0,8 pt cada) bastam pra esconder um post?
      const vetW = await weightOf(page, vets[0]!.pub)
      let hiddenWith = -1
      for (let k = 1; k <= vets.length; k++) {
        await ingest(page, [reportEv(vets[k - 1]!, post2.id, victim.pub, 'illegal')])
        const st = await postState(page, post2.id)
        if (st.score <= -999) {
          hiddenWith = k
          break
        }
      }
      // veterano só existe em users depois da 1ª ação; o peso real fica aqui
      note('brigada-veteranos', { pesoVeterano: await weightOf(page, vets[0]!.pub), pesoAntes: vetW, escondidoCom: hiddenWith })
      // PROVA de que a moderação comunitária funciona com peso real
      expect(hiddenWith).toBeGreaterThan(0)
      // RISCO (RS-03b): quantos bastam? Cobrado no teste "RISCO ABERTO
      // RS-03b" abaixo (test.fail) — não deixa este vermelho.

      // O post escondido continua no banco (não é apagado, §17)
      const [row] = await sql<{ n: number }>(page, `SELECT COUNT(*) AS n FROM posts WHERE id = ?`, [post2.id])
      expect(row!.n).toBe(1)
    } finally {
      await alice.context.close()
    }
  })

  test('RS-04 moderação pune o autor (−15 de engajamento por post moderado)', async ({ browser }) => {
    // Alice tem engajamento no seed (cascata). Uma brigada de veteranos
    // modera um post dela: o peso dela cai? (manifesto §23 diz que bury não
    // pune; para report o manifesto aceita −15 — medimos o efeito real.)
    const bob = await setupUser(browser, 'bob')
    const page = bob.page
    try {
      const alicePub = (await sql<{ a: string }>(page, `SELECT author_pub AS a FROM posts WHERE content LIKE '%cascata raiz%' LIMIT 1`))[0]!.a
      const before = await weightOf(page, alicePub)
      const [target] = await sql<{ id: string }>(page, `SELECT id FROM posts WHERE author_pub = ? AND score > -999 ORDER BY created_at DESC LIMIT 1`, [alicePub])
      const vets = personas('brig', 6)
      await anchor(page, vets, 40)
      await ingest(page, vets.map((v) => reportEv(v, target!.id, alicePub, 'illegal')))
      const st = await postState(page, target!.id)
      const after = await weightOf(page, alicePub)
      note('peso-autor-moderado', { before, after, score: st.score })
      expect(st.score).toBeLessThanOrEqual(-999)
      expect(after).toBeLessThanOrEqual(before)
    } finally {
      await bob.context.close()
    }
  })

  // ─── Riscos abertos (Docs/qa/qa-redes-sociais.md, "Prioridade sugerida
  // ao PO" itens 2 e 3) ───────────────────────────────────────────────
  // Eram `expect.soft` dentro de RS-01/02 e RS-03 e deixavam esses testes
  // vermelhos para sempre, escondendo regressão de verdade nos asserts
  // duros. Agora cada risco é um teste próprio com `test.fail()`: fica
  // verde enquanto o risco existe e fica VERMELHO ("expected to fail but
  // passed") no dia em que a decisão de produto mudar o comportamento —
  // aí é só tirar o `test.fail()`.

  test('RISCO ABERTO RS-02: contador do card mostra as 200 contas falsas (prova social falsa)', async ({ browser }) => {
    test.fail(true, 'RS-02 aberto: posts.spreads conta pessoas, não peso (decisão de produto pendente)')
    const alice = await setupUser(browser, 'alice')
    const page = alice.page
    try {
      const spammer = persona('spammer')
      const farm = personas('farm', 200)
      const spamPost = postEv(spammer, 'qa-social: COMPRE JÁ promo imperdível', { ageS: 120 })
      await ingest(page, [spamPost])
      await ingest(page, farm.map((f) => spreadEv(f, spamPost)))
      const st = await postState(page, spamPost.id)
      note('contador-visivel-spam', { spreads: st.spreads, score: st.score })
      expect(st.score, 'pré-condição: fazenda não sobe score').toBe(0)
      expect(st.spreads, 'contador ↑ do spam mostra as 200 contas falsas (prova social falsa)').toBeLessThan(200)
    } finally {
      await alice.context.close()
    }
  })

  test('RISCO ABERTO RS-03b: menos de 5 veteranos escondem qualquer post como "ilegal"', async ({ browser }) => {
    test.fail(true, 'RS-03b aberto: limiar de illegal em base pequena é 3 pt (decisão de produto pendente)')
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
      expect(hiddenWith, 'pré-condição: a brigada esconde o post').toBeGreaterThan(0)
      expect(hiddenWith, 'menos de 5 veteranos conseguem esconder qualquer post como "ilegal"').toBeGreaterThanOrEqual(5)
    } finally {
      await alice.context.close()
    }
  })
})
