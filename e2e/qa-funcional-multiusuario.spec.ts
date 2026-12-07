/**
 * qa-funcional-multiusuario.spec.ts — rodada QA funcional (2026-12).
 *
 * PROVA + CONTRAPROVA de ponta a ponta com 2 usuários (Alice e Bob) em
 * BrowserContexts isolados (storage/OPFS próprios = dois aparelhos).
 *
 * Transporte: sob `?dev-seed` o publish é hermético (no-op, não vaza pra
 * relays públicos). Então o "relay" aqui é simulado: o evento ASSINADO
 * pela camada real do app de um usuário (`protocol.ts` → `signDriftEvent`)
 * é entregue ao outro pela porta real de ingestão (`events.ts:onNostrEvent`,
 * a mesma que sync.ts/WebRTC usam: kind → relógio → schema → assinatura →
 * persist). O que NÃO é coberto: o transporte WSS/WebRTC em si (sessão Infra).
 *
 * Rodar:  npx playwright test -c e2e/qa-funcional.playwright.config.ts
 */

import { test, expect, type Page } from '@playwright/test'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import { nip19 } from 'nostr-tools'
import { setupUser, type UserSession } from './fixtures/users'

type Ev = {
  id: string
  pubkey: string
  created_at: number
  kind: number
  tags: string[][]
  content: string
  sig: string
}

// ── helpers ─────────────────────────────────────────────────────────

/** SELECT no SQLite real da página (hook DEV-only `__driftDb`). */
async function sql<T = Record<string, unknown>>(
  page: Page,
  q: string,
  params: unknown[] = [],
): Promise<T[]> {
  return page.evaluate(
    async ([q, params]) => {
      const db = (window as unknown as {
        __driftDb: { exec: (s: string, p: unknown[]) => Promise<unknown[]> }
      }).__driftDb
      return db.exec(q as string, params as unknown[])
    },
    [q, params] as const,
  ) as Promise<T[]>
}

/** Entrega um evento pela porta real de ingestão (simula chegada via relay). */
async function ingest(page: Page, ev: Ev): Promise<void> {
  await page.evaluate(async (ev) => {
    const path = '/src/lib/events.ts'
    const m = await import(/* @vite-ignore */ path)
    await m.onNostrEvent(ev)
  }, ev)
}

/** Chama uma função de `src/lib/protocol.ts` na página (assina com a identidade ativa). */
async function protocol(page: Page, fn: string, input: unknown): Promise<Ev> {
  return page.evaluate(
    async ([fn, input]) => {
      const path = '/src/lib/protocol.ts'
      const m = await import(/* @vite-ignore */ path)
      return m[fn as string](input)
    },
    [fn, input] as const,
  ) as Promise<Ev>
}

async function myPub(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const path = '/src/lib/identity.ts'
    const m = await import(/* @vite-ignore */ path)
    return (await m.getOrCreateIdentity()).npub as string
  })
}

const count = async (page: Page, q: string, params: unknown[] = []) =>
  (await sql<{ n: number }>(page, q, params))[0]?.n ?? -1

/** Espera a recomputação agendada (scheduleRankingRecompute) assentar. */
async function settledScore(page: Page, postId: string): Promise<number> {
  let last = NaN
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(400)
    const s = (await sql<{ score: number }>(page, 'SELECT score FROM posts WHERE id=?', [postId]))[0]
      ?.score
    if (s === last) return s as number
    last = s as number
  }
  return last
}

function resign(ev: Omit<Ev, 'id' | 'sig' | 'pubkey'>, sk: Uint8Array): Ev {
  return finalizeEvent(
    { kind: ev.kind, tags: ev.tags, content: ev.content, created_at: ev.created_at },
    sk,
  ) as Ev
}

const now = () => Math.floor(Date.now() / 1000)

// ── suite ───────────────────────────────────────────────────────────

test.describe.configure({ mode: 'serial' })

test.describe('QA funcional — 2 usuários (Alice ↔ Bob)', () => {
  let alice: UserSession
  let bob: UserSession
  let post: Ev // post da Alice com 2 subposts, criado no teste 2

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(180_000)
    alice = await setupUser(browser, 'alice')
    bob = await setupUser(browser, 'bob')
  })

  test.afterAll(async () => {
    await alice?.context.close().catch(() => {})
    await bob?.context.close().catch(() => {})
  })

  test('1. identidade: cada usuário assina com a própria chave; nsec inválida é recusada', async () => {
    const a = await myPub(alice.page)
    const b = await myPub(bob.page)
    // PROVA: as duas identidades são distintas e hex-64.
    expect(a).toMatch(/^[0-9a-f]{64}$/)
    expect(b).toMatch(/^[0-9a-f]{64}$/)
    expect(a).not.toBe(b)

    // CONTRAPROVA: importar nsec inválida lança e NÃO troca a identidade.
    for (const bad of ['npub1qqqq', 'nsec1invalidobech32', '   ']) {
      const err = await bob.page.evaluate(async (bad) => {
        const path = '/src/lib/identity.ts'
        const m = await import(/* @vite-ignore */ path)
        try {
          await m.setIdentityFromNsec(bad)
          return null
        } catch (e) {
          return String((e as Error).message)
        }
      }, bad)
      expect(err, `nsec "${bad}" deveria ser recusada`).toMatch(/inválida/i)
    }
    expect(await myPub(bob.page)).toBe(b)
  })

  test('2. post com 2 subposts: aparece pra Bob; versões adulteradas NÃO aparecem', async () => {
    const tag = `qa-post-${Date.now()}`
    post = await protocol(alice.page, 'createPost', {
      subposts: [
        { text: `${tag} parte 1`, layout: 'text' },
        { text: `${tag} parte 2`, layout: 'text' },
      ],
    })
    expect(post.kind).toBe(9078)
    expect(post.pubkey).toBe(await myPub(alice.page))

    // Nota: sob dev-seed o publish é no-op e o próprio autor só vê o post
    // quando ele "volta" — entregamos pros dois (relay simulado).
    await ingest(alice.page, post)
    await ingest(bob.page, post)

    // PROVA: Bob tem o post, com os 2 subposts e autoria da Alice.
    const rows = await sql<{ author_pub: string; content: string }>(
      bob.page,
      'SELECT author_pub, content FROM posts WHERE id=?',
      [post.id],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]!.author_pub).toBe(post.pubkey)
    expect(JSON.parse(rows[0]!.content).subposts).toHaveLength(2)

    // CONTRAPROVA 1: conteúdo adulterado com a assinatura original.
    const tampered: Ev = {
      ...post,
      content: post.content.replace('parte 1', 'parte FALSA'),
    }
    // CONTRAPROVA 2: mesma assinatura, pubkey trocada pra de Bob (falsificação de autoria).
    const spoofed: Ev = { ...post, pubkey: await myPub(bob.page) }
    // CONTRAPROVA 3: assinado corretamente, mas created_at 1 dia no futuro.
    const sk = generateSecretKey()
    const future = resign({ ...post, created_at: now() + 86_400 }, sk)
    // CONTRAPROVA 4: assinado corretamente, mas sem a tag drift-version.
    const noVersion = resign(
      { ...post, created_at: now(), tags: post.tags.filter((t) => t[0] !== 'drift-version') },
      sk,
    )
    for (const [label, ev] of [
      ['conteúdo adulterado', tampered],
      ['pubkey falsificada', spoofed],
      ['created_at futuro', future],
      ['sem drift-version', noVersion],
    ] as const) {
      await ingest(bob.page, ev)
      // nenhuma linha nova com a marca do teste além do post legítimo…
      const extra = await count(
        bob.page,
        'SELECT COUNT(*) AS n FROM posts WHERE content LIKE ? AND id<>?',
        [`%${tag}%`, post.id],
      )
      expect(extra, `${label}: NÃO deveria persistir como post novo`).toBe(0)
      // …e o post legítimo segue intacto (mesmo id não sobrescreve conteúdo/autor).
      const orig = (await sql<{ content: string; author_pub: string }>(
        bob.page,
        'SELECT content, author_pub FROM posts WHERE id=?',
        [post.id],
      ))[0]!
      expect(orig.content, `${label}: conteúdo original intacto`).not.toContain('FALSA')
      expect(orig.author_pub, `${label}: autoria intacta`).toBe(post.pubkey)
    }

    // CONTRAPROVA 5: reentregar o MESMO post não duplica.
    await ingest(bob.page, post)
    expect(await count(bob.page, 'SELECT COUNT(*) AS n FROM posts WHERE id=?', [post.id])).toBe(1)
  })

  test('3. DRIFT de Bob conta uma vez; DRIFT repetido/reentregue NÃO conta duas', async () => {
    const before = await settledScore(bob.page, post.id)
    const spread = await protocol(bob.page, 'spreadPost', {
      postId: post.id,
      authorPub: post.pubkey,
    })
    expect(spread.kind).toBe(9079)
    await ingest(bob.page, spread)
    await ingest(alice.page, spread)

    const q = 'SELECT COUNT(*) AS n FROM spreads WHERE post_id=?'
    // PROVA: 1 spread nos dois aparelhos.
    expect(await count(bob.page, q, [post.id])).toBe(1)
    expect(await count(alice.page, q, [post.id])).toBe(1)
    const after = await settledScore(bob.page, post.id)

    // CONTRAPROVA: reentrega do mesmo evento + 2º DRIFT do Bob (novo evento).
    await ingest(bob.page, spread)
    await bob.page.waitForTimeout(1100) // created_at em segundos → 2º evento mais novo
    const spread2 = await protocol(bob.page, 'spreadPost', {
      postId: post.id,
      authorPub: post.pubkey,
    })
    await ingest(bob.page, spread2)
    expect(await count(bob.page, q, [post.id])).toBe(1)
    const again = await settledScore(bob.page, post.id)
    expect(again, 'DRIFT duplicado não deve mudar o score além do 1º').toBeCloseTo(after, 6)

    // Contexto (não-assert): score subiu? Depende do peso do Bob.
    test.info().annotations.push({
      type: 'score',
      description: `antes=${before} depois=${after} duplicado=${again}`,
    })
  })

  test('4. SINK: última ação vale (LWW); SINK atrasado mais velho NÃO sobrescreve', async () => {
    const bobPub = await myPub(bob.page)
    const spreads = 'SELECT COUNT(*) AS n FROM spreads WHERE post_id=? AND spreader_pub=?'
    const buries = 'SELECT COUNT(*) AS n FROM buries WHERE post_id=? AND burier_pub=?'

    // CONTRAPROVA primeiro: um SINK com created_at ANTERIOR ao DRIFT do Bob
    // (chegou atrasado). Fica gravado, mas a ação líquida segue DRIFT.
    const latest = (await sql<{ created_at: number }>(
      bob.page,
      'SELECT created_at FROM spreads WHERE post_id=? AND spreader_pub=?',
      [post.id, bobPub],
    ))[0]!.created_at
    const bobSk = nip19.decode(bob.nsec).data as Uint8Array
    const oldBury = finalizeEvent(
      { kind: 9080, tags: [['e', post.id]], content: '', created_at: latest - 60 },
      bobSk,
    ) as Ev
    if (oldBury) {
      await ingest(bob.page, oldBury as Ev)
      const net = await bob.page.evaluate(async (postId) => {
        const db = (window as unknown as {
          __driftDb: { exec: (s: string, p: unknown[]) => Promise<unknown[]> }
        }).__driftDb
        const rows = await db.exec(
          `SELECT spreader_pub AS user_pub, created_at, event_id, 'spread' AS kind FROM spreads WHERE post_id=?
           UNION ALL SELECT burier_pub, created_at, event_id, 'bury' FROM buries WHERE post_id=?`,
          [postId, postId],
        )
        const path = '/src/lib/ranking.ts'
        const m = await import(/* @vite-ignore */ path)
        return Object.fromEntries(m.selectLatestActionByUser(rows))
      }, post.id)
      expect(net[bobPub], 'SINK mais velho não pode vencer DRIFT mais novo').toBe('spread')
    }

    // PROVA: SINK novo do Bob vira a ação líquida e o score cai.
    const scoreSpread = await settledScore(bob.page, post.id)
    await bob.page.waitForTimeout(1100)
    const bury = await protocol(bob.page, 'buryPost', { postId: post.id })
    expect(bury.kind).toBe(9080)
    expect(bury.tags.find((t) => t[0] === 'p'), 'SINK não notifica o autor (sem tag p)').toBeUndefined()
    await ingest(bob.page, bury)
    expect(await count(bob.page, buries, [post.id, bobPub])).toBe(1)
    expect(await count(bob.page, spreads, [post.id, bobPub])).toBe(1) // evento antigo segue existindo
    const scoreBury = await settledScore(bob.page, post.id)
    expect(scoreBury).toBeLessThanOrEqual(scoreSpread)

    // CONTRAPROVA: SINK não mexe no peso da Alice (autor não é punido).
    const w = async () =>
      (await sql<{ weight: number }>(bob.page, 'SELECT weight FROM users WHERE npub=?', [post.pubkey]))[0]
        ?.weight
    const w1 = await w()
    await bob.page.waitForTimeout(1500)
    expect(await w()).toBe(w1)
  })

  test('5. comentário de Bob chega pra Alice; comentário adulterado/sem post NÃO entra', async () => {
    const text = `qa-comment-${Date.now()}`
    const c = await protocol(bob.page, 'commentOnPost', {
      postId: post.id,
      postAuthorPub: post.pubkey,
      replyTo: post.id,
      replyToKind: '9078',
      replyToAuthorPub: post.pubkey,
      text: text,
    }).catch((e) => ({ error: String(e) }) as unknown as Ev)
    expect((c as unknown as { error?: string }).error, 'commentOnPost falhou').toBeUndefined()
    expect(c.kind).toBe(1111)
    await ingest(alice.page, c)

    // PROVA
    const rows = await sql<{ content: string; post_id: string }>(
      alice.page,
      'SELECT content, post_id FROM comments WHERE id=?',
      [c.id],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]!.post_id).toBe(post.id)
    expect(rows[0]!.content).toBe(text)

    // CONTRAPROVA: texto adulterado com a assinatura original.
    const bad: Ev = { ...c, content: `${text} adulterado` }
    await ingest(alice.page, bad)
    expect(
      await count(alice.page, 'SELECT COUNT(*) AS n FROM comments WHERE content=?', [bad.content]),
    ).toBe(0)

    // CONTRAPROVA: o próprio cliente recusa comentário acima do limite de chars.
    const tooLong = await protocol(bob.page, 'commentOnPost', {
      postId: post.id,
      postAuthorPub: post.pubkey,
      replyTo: post.id,
      replyToKind: '9078',
      replyToAuthorPub: post.pubkey,
      text: 'x'.repeat(5000),
    })
      .then(() => 'aceitou')
      .catch(() => 'recusou')
    expect(tooLong).toBe('recusou')
  })

  test('6. denúncia: registra 1 por denunciante; repetir NÃO soma; identidade nova pesa 0', async () => {
    const r = await protocol(bob.page, 'reportPost', {
      postId: post.id,
      authorPub: post.pubkey,
      reason: 'spam',
    })
    expect(r.kind).toBe(9081)
    await ingest(alice.page, r)
    await ingest(bob.page, r)
    const q = 'SELECT COUNT(*) AS n, SUM(weight) AS w FROM reports WHERE post_id=?'
    const first = (await sql<{ n: number; w: number }>(alice.page, q, [post.id]))[0]!
    // PROVA
    expect(first.n).toBe(1)

    // CONTRAPROVA: 2ª denúncia do mesmo Bob (outro motivo) não cria 2ª linha nem soma peso.
    await bob.page.waitForTimeout(1100)
    const r2 = await protocol(bob.page, 'reportPost', {
      postId: post.id,
      authorPub: post.pubkey,
      reason: 'harassment',
    })
    await ingest(alice.page, r2)
    await ingest(alice.page, r)
    const second = (await sql<{ n: number; w: number }>(alice.page, q, [post.id]))[0]!
    expect(second.n).toBe(1)
    expect(second.w).toBeCloseTo(first.w, 6)

    // CONTRAPROVA: identidade recém-criada (peso ~0) denuncia → peso 0.
    const sk = generateSecretKey()
    // mesmas tags que o app gera, reassinadas pela chave nova
    const real = resign({ ...r, created_at: now() }, sk)
    await ingest(alice.page, real)
    const s = await sql<{ weight: number }>(
      alice.page,
      'SELECT weight FROM reports WHERE post_id=? AND reporter_pub=?',
      [post.id, getPublicKey(sk)],
    )
    expect(s, 'denúncia de identidade nova deve ser registrada').toHaveLength(1)
    expect(s[0]!.weight, 'peso da denúncia de identidade nova (<20)').toBe(0)
  })

  test('7. "apagar" (NIP-09 kind 5): pedido do autor hoje é ignorado; pedido de terceiro também', async () => {
    // Guia (FAQ "Posso apagar…") fala em publicar NIP-09. O app não emite nem
    // processa kind 5 (KIND_DISPATCH sem 5). Este teste DOCUMENTA o estado atual.
    const aliceSk = nip19.decode(alice.nsec).data as Uint8Array
    const bobSk = nip19.decode(bob.nsec).data as Uint8Array
    const delByAuthor = finalizeEvent(
      { kind: 5, created_at: now(), tags: [['e', post.id], ['k', '9078']], content: 'qa: apagar' },
      aliceSk,
    ) as Ev
    const delByOther = finalizeEvent(
      { kind: 5, created_at: now(), tags: [['e', post.id]], content: 'qa: apagar post alheio' },
      bobSk,
    ) as Ev
    await ingest(bob.page, delByOther)
    // CONTRAPROVA (correta em qualquer desenho): terceiro não apaga post alheio.
    expect(await count(bob.page, 'SELECT COUNT(*) AS n FROM posts WHERE id=? AND score > -999', [post.id])).toBe(1)
    await ingest(bob.page, delByAuthor)
    const still = await count(bob.page, 'SELECT COUNT(*) AS n FROM posts WHERE id=? AND score > -999', [post.id])
    test.info().annotations.push({
      type: 'nip09',
      description: `post segue visível após kind 5 do autor: ${still === 1}`,
    })
    // Estado atual (design "publish forever"): segue visível.
    expect(still).toBe(1)
  })

})
