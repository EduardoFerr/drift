/**
 * Helpers da sessão QA Redes Sociais (Docs/qa/qa-redes-sociais.md).
 *
 * Simula multiusuário DENTRO de uma página: personas são chaves Nostr
 * geradas no processo do teste; seus eventos (POST/SPREAD/BURY/REPORT)
 * são assinados aqui e entram pelo pipeline real (`onNostrEvent`, com
 * verificação Schnorr) como se tivessem chegado de um relay. O boot usa
 * `?dev-seed=lite`, que é hermético (nada sai pros relays públicos).
 *
 * "Veterano" = chave com âncora OpenTimestamps simulada há N semanas
 * (mesma técnica do seed: linha em `ots_anchors`). Sem âncora = conta nova
 * (peso 0), que é o que uma fazenda de contas tem de graça.
 */
import { expect, type Page } from '@playwright/test'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure'

export interface Persona {
  name: string
  sk: Uint8Array
  pub: string
}

export function persona(name: string): Persona {
  const sk = generateSecretKey()
  return { name, sk, pub: getPublicKey(sk) }
}

export function personas(prefix: string, n: number): Persona[] {
  return Array.from({ length: n }, (_, i) => persona(`${prefix}${i}`))
}

const now = () => Math.floor(Date.now() / 1000)
let seq = 0

export type SignedEv = ReturnType<typeof finalizeEvent>

export function postEv(
  p: Persona,
  text: string,
  opts: { ageS?: number; cw?: string } = {},
): SignedEv {
  const id = `qa-${Date.now()}-${++seq}`
  const tags: string[][] = [['drift-version', '1'], ['client', 'drift-official']]
  if (opts.cw) tags.push(['content-warning', opts.cw])
  return finalizeEvent(
    {
      kind: 9078,
      created_at: now() - (opts.ageS ?? 60),
      tags,
      content: JSON.stringify({
        subposts: [{ id, type: 'text', text, imageUrl: null, order: 0, layout: 'text' }],
      }),
    },
    p.sk,
  )
}

export function spreadEv(p: Persona, post: SignedEv, ageS = 30): SignedEv {
  return finalizeEvent(
    { kind: 9079, created_at: now() - ageS, tags: [['e', post.id], ['p', post.pubkey]], content: '' },
    p.sk,
  )
}

export function buryEv(p: Persona, post: SignedEv, ageS = 30): SignedEv {
  return finalizeEvent(
    { kind: 9080, created_at: now() - ageS, tags: [['e', post.id]], content: '' },
    p.sk,
  )
}

export function reportEv(
  p: Persona,
  postId: string,
  authorPub: string,
  reason: 'illegal' | 'spam' | 'harassment',
  ageS = 20,
): SignedEv {
  return finalizeEvent(
    {
      kind: 9081,
      created_at: now() - ageS,
      tags: [['e', postId], ['p', authorPub], ['reason', reason]],
      content: '',
    },
    p.sk,
  )
}

/** Ingere pelo pipeline real (com verify) e recalcula ranking/moderação. */
export async function ingest(page: Page, evs: SignedEv[]): Promise<void> {
  await page.evaluate(async (evs) => {
    const e = await import('/src/lib/events.ts')
    for (const ev of evs) await e.onNostrEvent(ev)
    await new Promise((r) => setTimeout(r, 200))
    await e.recalcAllScores()
  }, evs)
}

export async function recalc(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const e = await import('/src/lib/events.ts')
    await e.recalcAllScores()
  })
}

export async function sql<R>(page: Page, query: string, params: unknown[] = []): Promise<R[]> {
  return page.evaluate(
    async ({ query, params }) => {
      const w = window as unknown as { __driftDb?: { exec: (s: string, p?: unknown[]) => Promise<unknown[]> } }
      if (!w.__driftDb) throw new Error('window.__driftDb ausente — dev-seed não ativo?')
      return w.__driftDb.exec(query, params)
    },
    { query, params },
  ) as Promise<R[]>
}

/** Âncora OTS simulada há `weeks` semanas (= antiguidade provada). */
export async function anchor(page: Page, ps: Persona[], weeks: number): Promise<void> {
  const t = now() - Math.round(weeks * 7 * 86400)
  for (const p of ps) {
    await sql(
      page,
      `INSERT OR IGNORE INTO ots_anchors (target_event_id, author_pub, block_height, block_time, proof_event_id)
       VALUES (?, ?, 0, ?, 'qa-social')`,
      [`qa-anchor-${p.pub}`, p.pub, t],
    )
  }
}

export interface PostState {
  score: number
  spreads: number
  buries: number
}

export async function postState(page: Page, id: string): Promise<PostState> {
  const [r] = await sql<PostState>(page, `SELECT score, spreads, buries FROM posts WHERE id = ?`, [id])
  expect(r, `post ${id.slice(0, 8)} não está no banco`).toBeTruthy()
  return r!
}

export async function weightOf(page: Page, pub: string): Promise<number> {
  const [r] = await sql<{ w: number }>(page, `SELECT weight AS w FROM users WHERE npub = ?`, [pub])
  return r?.w ?? 0
}

/** Posição (0-based) no feed global canônico e tamanho dele. */
export async function globalRank(page: Page, id: string): Promise<{ idx: number; n: number }> {
  return page.evaluate(async (id) => {
    const f = await import('/src/lib/feed.ts')
    const posts = await f.getGlobalFeed(5000)
    return { idx: posts.findIndex((p: { id: string }) => p.id === id), n: posts.length }
  }, id)
}

/** Base ativa ponderada e limiares, como o motor usa. */
export async function moderationContext(page: Page): Promise<{ active: number; spam: number; illegal: number }> {
  return page.evaluate(async () => {
    const m = await import('/src/lib/moderation.ts')
    const w = window as unknown as { __driftDb: { exec: (s: string) => Promise<{ n: number }[]> } }
    // a base ativa ponderada não é persistida; aproximamos por users com peso
    const rows = await w.__driftDb.exec(`SELECT COUNT(*) AS n FROM users`)
    const n = rows[0]?.n ?? 0
    return { active: n, spam: m.getReportThreshold(n, 'spam'), illegal: m.getReportThreshold(n, 'illegal') }
  })
}

/**
 * Aval independente (QA RS-03b): cada denunciante publica 1 post e
 * `endorsers` (pessoas de fora, já ancoradas) dão DRIFT nele. Sem isto a
 * denúncia de quem só tem tempo de âncora vale 0.
 */
export async function avalize(page: Page, reporters: Persona[], endorsers: Persona[]): Promise<void> {
  const own = reporters.map((r) => postEv(r, `qa-social: post de ${r.name}`, { ageS: 3600 }))
  await ingest(page, [...own, ...own.flatMap((p) => endorsers.map((e) => spreadEv(e, p, 1800)))])
}

/** Vai pra aba e devolve os ids na ordem que a UI tem no store. */
export async function tabIds(page: Page, tab: 'global' | 'following' | 'trending' | 'contagio'): Promise<string[]> {
  return page.evaluate(async (tab) => {
    const f = await import('/src/lib/feed.ts')
    await f.setFeedTab(tab)
    await f.refreshFeed()
    return f.useFeedStore.getState().posts.map((p: { id: string }) => p.id)
  }, tab)
}
