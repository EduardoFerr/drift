/**
 * Leitura do feed a partir do SQLite.
 *
 * Esta camada existe para que a UI nunca toque em SQL diretamente.
 * Mantém o resto do app desacoplado do schema.
 *
 * Filtra posts moderados (score = -999) e ordena por score DESC.
 * Para MVP suportamos apenas a aba 'global' — 'following' e 'trending'
 * entram na Fase 4.
 *
 * Reatividade: a store `useFeedStore` mantém o array de posts atual.
 * `invalidateFeed()` (debounced 150ms) é chamado em `onNostrEvent`
 * após cada persist; ele dispara um refresh do SQLite. UI consome
 * via hook e re-renderiza apenas quando o feed real muda — sem poll.
 */

import { create } from 'zustand'
import { db } from './db'
import { hiddenReason, isHidden, useModLocalStore } from './moderation-local'
import { useFollowsStore } from './follows'
import { getCurrentNpub } from './identity'
import { normalizeLayout } from '../types/drift'
import { parseImetaTag as parseImetaTagSync, type BlobMeta } from './nip94'
import { FEED_INITIAL_LIMIT, FEED_QUEUE_CAP } from '../config/constants'
import { scaledSec } from '../config/time-scale'
import type {
  Post,
  Subpost,
  GeoPoint,
  ContentWarning,
  FeedTab,
  RenderHint,
  UserPrefs,
} from '../types/drift'

/**
 * Decay temporal aplicado na LEITURA (correção de D1, auditoria
 * 2026-10-13).
 *
 * Antes, o feed ordenava por `posts.score`, uma coluna materializada que
 * só era reescrita quando chegava evento novo NAQUELE post. A idade
 * usada no cálculo congelava no instante do último spread, então o decay
 * nunca acontecia: um post de 48h com spreads concentrados na 1ª hora
 * ficava gravado 125× acima do valor correto, permanentemente. O feed
 * virava um pódio imóvel — exatamente o que o manifesto §24 diz evitar.
 *
 * Agora `posts.score_base` guarda só o numerador (invariante no tempo) e
 * o divisor é calculado aqui, a cada leitura. Nenhum job periódico
 * reescreve a tabela; o tempo passa porque a query sabe que horas são.
 *
 * `now` entra por parâmetro, nunca via relógio implícito — manifesto §7
 * (determinismo): mesma entrada, mesma saída.
 *
 * Réplica exata de `scoring.ts:decayDivisor`. A paridade entre as duas
 * é travada por `tests/score-decay-parity.test.ts`, que roda a SQL e o
 * TS sobre os mesmos inputs. `pow()` está disponível no build pinado do
 * sqlite-wasm (verificado em runtime no Chromium).
 *
 * `max(0, idade)` espelha o `Math.max(0, ageHours)` do TS. Sem ele
 * (auditoria 2026-11-03, C1), `created_at` no futuro dava divisor < 2^1.5
 * — boost de até ~89× com +1h54 — e, além de +2h, `pow` de base negativa
 * virava NULL e jogava o post pro fim. O gate de `MAX_FUTURE_SKEW_SECONDS`
 * já barra o grosso; o clamp fecha a janela de tolerância.
 */
/** 1 hora do app em segundos reais (3600 com escala 1; ver config/time-scale.ts). */
const APP_HOUR_S = scaledSec(3600)
/** Literal REAL do SQLite: 3600 → "3600.0" (texto idêntico ao de antes com escala 1). */
const sqlReal = (n: number): string => (Number.isInteger(n) ? `${n}.0` : String(n))
const DECAYED_SCORE = `(p.score_base / pow(max(0, (? - p.created_at) / ${sqlReal(APP_HOUR_S)}) + 2, 1.5))`

/**
 * O valor decaído é SELECIONADO como `score_now` e é ele que vira
 * `Post.score` em `rowToPost`. Isso não é detalhe de implementação: se
 * a UI exibisse a coluna materializada enquanto o feed ordena pelo
 * valor decaído, o número mostrado não explicaria a ordem — a mesma
 * incoerência que o manifesto §22 (algoritmo legível) proíbe.
 *
 * Ordenar pelo ALIAS (e não repetir a expressão) mantém um único `?`
 * de relógio por query, na posição do SELECT, que vem antes dos
 * parâmetros do WHERE e do LIMIT.
 */
const SCORE_NOW = `${DECAYED_SCORE} AS score_now`

/** Ordenação canônica do feed — manifesto §8 exige o `id ASC` final
 *  como desempate determinístico. */
const FEED_ORDER = `ORDER BY score_now DESC, p.created_at DESC, p.id ASC`

/** Relógio em unix seconds, no formato que a SQL espera. */
function nowSeconds(now: number): number {
  return Math.floor(now / 1000)
}

const REFRESH_DEBOUNCE_MS = 150
/** Janela do Trending — só posts publicados nas últimas N horas. */
const TRENDING_WINDOW_HOURS = 24

// ─── Queries puras ───────────────────────────────────────────────────

interface PostRow {
  id: string
  author_pub: string
  content: string
  created_at: number
  category: string | null
  location: string | null
  client: string | null
  content_warning: string | null
  /** Score materializado. Serve o sentinela -999, o VIRAL_PIN_THRESHOLD
   *  e o `reports_confirmed`. NÃO é o que ordena o feed desde D1. */
  score: number
  /** Numerador invariante no tempo, como gravado. */
  score_base: number
  /** Score COM o decay aplicado, calculado na query. É o que ordena o
   *  feed e o que a UI exibe. */
  score_now: number
  spreads: number
  buries: number
  /** raw_event JSON — usado pra extrair tags `imeta` no read path (B.2). */
  raw_event: string
  /**
   * Lily Sprint N+2 P2.11 — campos opt-in vindos do LEFT JOIN
   * `users_metadata` por `author_pub = npub`. Null quando o autor nunca
   * publicou kind 0 (modo Anônimo §5.3). Apenas decorativos — NÃO
   * participam de score/ranking (manifesto §22 LOCK_VIA_TEST).
   */
  author_name: string | null
  author_display_name: string | null
  author_picture: string | null
}

/**
 * Lily Sprint N+2 P2.11 — colunas do SELECT compartilhadas entre as
 * queries de feed. Sempre LEFT JOIN com `users_metadata` pra popular
 * `author_*` (decorativo opt-in, §5.3). LEFT (não INNER) preserva posts
 * de autores em modo Anônimo — não some do feed por falta de kind 0.
 *
 * Index `idx_users_metadata_nip05` existe; PK `npub` faz o JOIN ser O(1)
 * por row. Cost negligenciável vs cost da query base.
 */
const POST_SELECT = `SELECT
    p.id, p.author_pub, p.content, p.created_at, p.category, p.location,
    p.client, p.content_warning, p.score, p.score_base, ${SCORE_NOW},
    p.spreads, p.buries, p.raw_event,
    um.name AS author_name, um.display_name AS author_display_name,
    um.picture AS author_picture
  FROM posts p
  LEFT JOIN users_metadata um ON um.npub = p.author_pub`

export async function getGlobalFeed(limit = 50, now = Date.now()): Promise<Post[]> {
  const rows = await db.exec<PostRow>(
    `${POST_SELECT}
     WHERE p.score > -999
     ${FEED_ORDER}
     LIMIT ?`,
    [nowSeconds(now), limit],
  )
  return rows.map(rowToPost)
}

/**
 * Feed restrito a authors que o user atual está seguindo (NIP-02).
 * Manifesto §24: ranking dentro continua determinístico — só mudamos
 * o conjunto, não a ordem.
 *
 * Se o user não segue ninguém, retorna vazio. Não há fallback "global"
 * — UI mostra estado vazio com call-to-action pra seguir.
 */
export async function getFollowingFeed(limit = 50, now = Date.now()): Promise<Post[]> {
  const followingSet = useFollowsStore.getState().following
  if (followingSet.size === 0) return []

  const placeholders = Array.from(followingSet).map(() => '?').join(',')
  const rows = await db.exec<PostRow>(
    `${POST_SELECT}
     WHERE p.score > -999 AND p.author_pub IN (${placeholders})
     ${FEED_ORDER}
     LIMIT ?`,
    [nowSeconds(now), ...followingSet, limit],
  )
  return rows.map(rowToPost)
}

/**
 * Feed Trending — posts recentes (últimas 24h) ordenados por score.
 * Captura "o que está pegando" sem virar viés histórico.
 *
 * Diferença vs Global: filtro temporal estrito. Posts antigos com
 * score acumulado alto somem; posts novos com bom score aparecem.
 */
export async function getTrendingFeed(limit = 50, now = Date.now()): Promise<Post[]> {
  const cutoffSeconds = Math.floor((now - TRENDING_WINDOW_HOURS * APP_HOUR_S * 1000) / 1000)
  const rows = await db.exec<PostRow>(
    `${POST_SELECT}
     WHERE p.score > -999 AND p.created_at >= ?
     ${FEED_ORDER}
     LIMIT ?`,
    [nowSeconds(now), cutoffSeconds, limit],
  )
  return rows.map(rowToPost)
}

/**
 * Aba Contágio (manifesto §24 emendado; Docs/algoritmos.md §9): o CONJUNTO
 * é o que chegou ao leitor pelas pessoas que ele segue — DRIFTs de
 * contatos somando 0,8, com teto para vínculos fracos, vacina e quarentena
 * dos contatos (src/lib/contagion.ts). A ORDEM continua a canônica: mesmas
 * entradas, mesmo feed, recalculável por qualquer um.
 *
 * Sem follows não há contágio: retorna vazio e a UI convida a seguir.
 */
export async function getContagionFeed(limit = 50, now = Date.now()): Promise<Post[]> {
  const follows = useFollowsStore.getState().following
  if (follows.size === 0) return []
  const viewer = await getCurrentNpub()
  if (!viewer) return []
  // Sob demanda: a aba é opcional, quem nunca a abre não baixa o motor.
  const { computeContagionFor } = await import('./contagion-data')
  const verdicts = await computeContagionFor(viewer, follows, nowSeconds(now))
  const ids = [...verdicts.values()].filter((v) => v.pass).map((v) => v.postId).sort()
  if (ids.length === 0) return []
  // Um parâmetro só (json_each): sem teto de parâmetros do SQLite, por
  // maior que seja o conjunto.
  const rows = await db.exec<PostRow>(
    `${POST_SELECT}
     WHERE p.score > -999 AND p.id IN (SELECT value FROM json_each(?))
     ${FEED_ORDER}
     LIMIT ?`,
    [nowSeconds(now), JSON.stringify(ids), limit],
  )
  // "Quem trouxe" viaja com o post: a pílula mostra e a denúncia pune
  // exatamente o que foi calculado nesta leitura (sem estado à parte).
  return rows.map((row) => {
    const post = rowToPost(row)
    const via = verdicts.get(post.id)?.viaAll ?? []
    return via.length > 0 ? { ...post, arrivedVia: via } : post
  })
}

/**
 * V9.20 — busca um Post pelo id no SQLite local. Usado pelo handler
 * de deep-link (`?p=<nevent>`) em App.tsx pra abrir PostViewer modal
 * com o post linkado depois do onNostrEvent ter materializado o row.
 * Retorna null se id não existir (ainda) localmente.
 */
export async function getPostById(id: string, now = Date.now()): Promise<Post | null> {
  // O `POST_SELECT` carrega o `?` do relógio (SCORE_NOW) ANTES do WHERE.
  // Passar só `[id]` punha o id no lugar do relógio e deixava `p.id = ?`
  // sem valor: a busca voltava sempre vazia (UX v3.1, item 10).
  const row = await db.get<PostRow>(
    `${POST_SELECT}
     WHERE p.id = ?
     LIMIT 1`,
    [nowSeconds(now), id],
  )
  return row ? rowToPost(row) : null
}

/**
 * Dispatcher por tab — usado por `refreshFeed` pra escolher a query
 * correta baseado em `useFeedStore.tab`.
 */
async function getFeedByTab(tab: FeedTab, limit: number): Promise<Post[]> {
  switch (tab) {
    case 'global':
      return getGlobalFeed(limit)
    case 'following':
      return getFollowingFeed(limit)
    case 'trending':
      return getTrendingFeed(limit)
    case 'contagio':
      return getContagionFeed(limit)
  }
}

/** A ação LÍQUIDA do usuário corrente no post (a mais recente; no empate
 *  exato, o SINK — igual ao ranking canônico). Usado para destacar o botão
 *  e decidir se um DRIFT desfaz um SINK. Antes devolvia 'spread' se
 *  existisse qualquer spread, e DRIFT→SINK→DRIFT virava no-op. */
export async function getMyAction(
  postId: string,
  npub: string,
): Promise<'spread' | 'bury' | null> {
  const sp = await db.get<{ t: number }>(
    `SELECT created_at AS t FROM spreads WHERE post_id = ? AND spreader_pub = ? LIMIT 1`,
    [postId, npub],
  )
  const bu = await db.get<{ t: number }>(
    `SELECT created_at AS t FROM buries WHERE post_id = ? AND burier_pub = ? LIMIT 1`,
    [postId, npub],
  )
  if (bu && (!sp || bu.t >= sp.t)) return 'bury'
  if (sp) return 'spread'
  return null
}

// ─── Store reativa ───────────────────────────────────────────────────

interface FeedStore {
  posts: Post[]
  loaded: boolean
  /** Limite atual da query — FEED_INITIAL_LIMIT default, pode crescer
   *  com paginação (Tinder N/2 refill — vide BACKLOG). */
  limit: number
  /** Tab ativa do feed. Default 'global'. */
  tab: FeedTab
  /**
   * Timestamp ms da última `refreshFeed()` completa. Usado por UI pra
   * mostrar badge "atualizado há X" (Lily Tinder-audit 2026-05-21,
   * Item 3). `null` antes do primeiro refresh.
   *
   * Manifesto §28 OK: local-only, zero export. Apenas indicador visual
   * pro user — não persistido, não compartilhado.
   */
  snapshotTs: number | null
  /**
   * A primeira carga da aba atual falhou (ex.: o arquivo do motor da aba
   * Contágio sumiu do servidor depois de um deploy). A lista fica vazia e a
   * UI oferece recarregar — nunca os posts da aba anterior sob o rótulo
   * desta.
   */
  failed: boolean
  /**
   * Contador de POSTs novos recebidos via subscribe desde a última vez
   * que o user "marcou como visto" (refresh manual ou tab change).
   * Por tab — cada um conta separadamente. UI mostra badge "+N novos"
   * no botão refresh quando > 0. Reset em `markFeedSeen()`.
   *
   * Increment em `bumpUnseenCount(ev)` chamado de `events.ts`
   * (persistPost / persistSpread) APÓS detectar insert genuíno (sets
   * locais descartam duplicatas cross-relay). Cada aba só soma se o
   * evento de fato entraria nela (`unseenTabsFor`). Manifesto §6.
   */
  unseenByTab: Record<FeedTab, number>
}

export const useFeedStore = create<FeedStore>(() => ({
  posts: [],
  loaded: false,
  limit: FEED_INITIAL_LIMIT,
  tab: 'global',
  snapshotTs: null,
  failed: false,
  unseenByTab: { global: 0, following: 0, trending: 0, contagio: 0 },
}))

/** O mínimo de um post para decidir em que abas ele entra. */
export interface UnseenPost {
  authorPub: string
  /** unix seconds (created_at do evento). */
  createdAt: number
}

export interface UnseenContext {
  /** Chave da identidade ativa (hex). `null` se ainda não há identidade. */
  me: string | null
  following: ReadonlySet<string>
  nowSec: number
}

/**
 * Janela em que post de quem você segue entra direto em Boca a boca.
 * Espelho de `CONTAGION.DIRECT_WINDOW_S` (contagion.ts): o motor só é
 * baixado quando a aba é aberta, então o valor é repetido aqui e um teste
 * (tests/v31-r2-feed.test.ts) trava a igualdade.
 */
export const UNSEEN_DIRECT_WINDOW_S = scaledSec(72 * 3600)

/**
 * Em que abas um post recém-chegado conta como "novo" (rodada 2, item 8).
 * Antes o contador somava nas quatro abas para qualquer post, e quem não
 * seguia ninguém via "1 novo" em Seguindo e em Boca a boca, vazias.
 *
 * - o próprio post não conta (você acabou de publicar, já sabe);
 * - Global: sempre;
 * - Seguindo: só se você segue o autor;
 * - Em alta: só dentro de `TRENDING_WINDOW_HOURS`;
 * - Boca a boca: post de quem você segue, com até `UNSEEN_DIRECT_WINDOW_S`,
 *   entra direto na aba (contagion.ts) e por isso conta aqui. Post de
 *   quem você não segue só conta quando o motor da aba diz que ele passou
 *   (ver `bumpUnseenCount`).
 *
 * Pura: mesma entrada, mesma saída (manifesto §7).
 */
export function unseenTabsFor(p: UnseenPost, ctx: UnseenContext): FeedTab[] {
  if (ctx.me && p.authorPub === ctx.me) return []
  const tabs: FeedTab[] = ['global']
  const age = ctx.nowSec - p.createdAt
  if (ctx.following.has(p.authorPub)) {
    tabs.push('following')
    if (age <= UNSEEN_DIRECT_WINDOW_S) tabs.push('contagio')
  }
  if (age <= TRENDING_WINDOW_HOURS * APP_HOUR_S) tabs.push('trending')
  return tabs
}

/**
 * Posts já contados em Boca a boca nesta sessão: cada post soma no máximo
 * 1, por mais Drifts que cheguem depois (contar por post, não por evento).
 * FIFO com teto para não crescer sem limite.
 */
const countedContagio = new Set<string>()
const COUNTED_CONTAGIO_CAP = 5000

/** Marca o post como contado em Boca a boca. `false` se já estava. */
function claimContagio(postId: string): boolean {
  if (countedContagio.has(postId)) return false
  if (countedContagio.size >= COUNTED_CONTAGIO_CAP) {
    const oldest = countedContagio.values().next().value
    if (oldest) countedContagio.delete(oldest)
  }
  countedContagio.add(postId)
  return true
}

/** Soma 1 nas abas em que o post entra. Substitui o antigo "soma em todas". */
export function bumpUnseenFor(p: UnseenPost, ctx: UnseenContext): void {
  const tabs = unseenTabsFor(p, ctx)
  if (tabs.length === 0) return
  useFeedStore.setState((s) => {
    const next = { ...s.unseenByTab }
    for (const t of tabs) next[t] += 1
    return { unseenByTab: next }
  })
}

/** Soma 1 em Boca a boca. */
export function bumpContagioUnseen(): void {
  useFeedStore.setState((s) => ({
    unseenByTab: { ...s.unseenByTab, contagio: s.unseenByTab.contagio + 1 },
  }))
}

/**
 * O motor de Boca a boca (contagion.ts) passou a mostrar `postId` por
 * causa deste evento? Mesmo cálculo da aba (`getContagionFeed`): vínculo
 * ≥ 0,8 (quem você só segue vale 0,5 e, somado, no máximo 0,5), post
 * fresco, Drift dentro da janela, nunca post seu.
 *
 * - `spreaderPub` dado: compara o veredito com e sem o Drift dessa pessoa
 *   — só conta se foi este Drift que fez o post entrar (post que já estava
 *   na aba, ou que entrou direto pelo autor, não conta de novo);
 * - `spreaderPub` null (o post acabou de chegar): passou = é novo na aba
 *   (cobre o Drift que chegou antes do post).
 */
async function contagioPassedBy(
  postId: string,
  spreaderPub: string | null,
  me: string,
  following: ReadonlySet<string>,
  nowSec: number,
): Promise<boolean> {
  const [{ loadContagionInput }, { computeContagion }] = await Promise.all([
    import('./contagion-data'),
    import('./contagion'),
  ])
  const input = await loadContagionInput(me, following, nowSec)
  if (!computeContagion(input).get(postId)?.pass) return false
  if (spreaderPub === null) return true
  const without = {
    ...input,
    actions: input.actions.filter((a) => !(a.postId === postId && a.actor === spreaderPub)),
  }
  return !computeContagion(without).get(postId)?.pass
}

/** O que `events.ts` informa ao contador quando um evento novo entra. */
export type UnseenEvent =
  | { kind: 'post'; postId: string; authorPub: string; createdAt: number }
  | { kind: 'spread'; spreaderPub: string; postId: string }

/**
 * Porta de entrada do contador para `events.ts` (POST e SPREAD novos,
 * já sem duplicata entre relays). Monta o contexto (quem é você, quem
 * você segue, agora) e decide as abas. O nome antigo foi mantido para
 * os mocks de `feed` nos testes do pipeline de eventos continuarem
 * válidos. Nunca lança: contador é enfeite, não pode derrubar o evento.
 *
 * Boca a boca soma no máximo 1 por post, e só quando o post de fato
 * entra na aba: direto (autor seguido, post recente) ou pelo motor.
 */
export async function bumpUnseenCount(ev: UnseenEvent): Promise<void> {
  try {
    const me = await getCurrentNpub()
    const following = useFollowsStore.getState().following
    const nowSec = nowSeconds(Date.now())
    if (ev.kind === 'post') {
      const ctx = { me, following, nowSec }
      const tabs = unseenTabsFor({ authorPub: ev.authorPub, createdAt: ev.createdAt }, ctx)
      if (tabs.length === 0) return
      // Direto: conta uma vez só por post.
      const direct = tabs.includes('contagio')
      const counted = direct ? claimContagio(ev.postId) : false
      useFeedStore.setState((s) => {
        const next = { ...s.unseenByTab }
        for (const t of tabs) if (t !== 'contagio' || counted) next[t] += 1
        return { unseenByTab: next }
      })
      // Não seguido: o Drift pode ter chegado antes do post. Só pergunta
      // ao motor se alguém já espalhou este post (evita custo à toa).
      if (direct || !me || following.size === 0 || countedContagio.has(ev.postId)) return
      const spread = await db.get<{ x: number }>(`SELECT 1 AS x FROM spreads WHERE post_id = ? LIMIT 1`, [ev.postId])
      if (!spread) return
      if ((await contagioPassedBy(ev.postId, null, me, following, nowSec)) && claimContagio(ev.postId)) bumpContagioUnseen()
      return
    }
    if (!me || ev.spreaderPub === me || !following.has(ev.spreaderPub)) return
    if (countedContagio.has(ev.postId)) return
    if ((await contagioPassedBy(ev.postId, ev.spreaderPub, me, following, nowSec)) && claimContagio(ev.postId)) {
      bumpContagioUnseen()
    }
  } catch (err) {
    console.debug('[feed] contador de novos ignorou um evento:', err)
  }
}

/**
 * Marca a tab ATUAL como "vista" — zera o contador. Chamado pelo botão
 * refresh manual e por tap-on-active-tab (FeedTabs). NÃO chamado por
 * `invalidateFeed` automático (preserva acúmulo entre boot/idle).
 */
export function markFeedSeen(): void {
  useFeedStore.setState((s) => ({
    unseenByTab: { ...s.unseenByTab, [s.tab]: 0 },
  }))
}

/**
 * Troca a tab do feed. Dispara refresh imediato pra a nova query
 * carregar — UI vê transição. Manifesto §24: cada tab é só uma view
 * sobre os mesmos dados, score determinístico inalterado.
 *
 * Zera unseenByTab[newTab] no switch — user trocou pra ela, vai ver o
 * conteúdo, dot indicator deve sumir imediatamente. Sem isso, badge
 * persiste mesmo após user "ver" a tab (criava sensação de "sempre tem
 * novo").
 * User feedback 2026-05-08.
 */
export async function setFeedTab(tab: FeedTab): Promise<void> {
  if (useFeedStore.getState().tab === tab) return
  useFeedStore.setState((s) => ({
    tab,
    loaded: false,
    failed: false,
    unseenByTab: { ...s.unseenByTab, [tab]: 0 },
  }))
  await refreshFeed()
}

let refreshTimer: ReturnType<typeof setTimeout> | null = null
let refreshInFlight = false
let refreshPending = false
let feedHolds = 0
let refreshHeld = false

/**
 * Segura a atualização do feed enquanto uma folha que mora num card está
 * aberta (ex.: "chegou por", aba Contágio): um evento do relay recalcularia
 * a aba e tiraria o card — e a folha junto — da tela no meio da ação. Os
 * refreshes pedidos nesse meio-tempo viram um só, ao soltar. Devolve a
 * função que solta (idempotente).
 */
export function holdFeed(): () => void {
  feedHolds++
  let released = false
  return () => {
    if (released) return
    released = true
    feedHolds--
    if (feedHolds === 0 && refreshHeld) {
      refreshHeld = false
      invalidateFeed()
    }
  }
}

/**
 * Sinaliza que o feed precisa ser recarregado do SQLite. Debounced —
 * múltiplas invalidações em janela de 150ms colapsam em 1 query.
 *
 * Chamado por `onNostrEvent` após persistir POST/SPREAD/BURY/REPORT.
 * Re-querying o SQLite e diff-ando contra o estado é mais simples e
 * robusto do que tentar atualizar incrementalmente o array de posts.
 */
// Bloquear/silenciar/desfazer (menu do card ou config → listas) muda a
// store; o feed se refaz na hora, sem esperar troca de aba (QA RS-05/06).
useModLocalStore.subscribe((now, before) => {
  if (now.blocked !== before.blocked || now.muted !== before.muted) invalidateFeed()
})

export function invalidateFeed(): void {
  if (refreshTimer) return
  refreshTimer = setTimeout(() => {
    refreshTimer = null
    void refreshFeed()
  }, REFRESH_DEBOUNCE_MS)
}

/**
 * Força refresh imediato (sem debounce). Útil em fluxos de UI que
 * precisam ver dados atualizados sincronamente — ex: depois de
 * `location.reload()` ou clearLocal.
 */
export async function refreshFeed(): Promise<void> {
  // Folha aberta sobre um card (holdFeed): roda quando ela fechar.
  if (feedHolds > 0) {
    refreshHeld = true
    return
  }
  // Coalesce: se já tem refresh rolando, marca pendente e sai. Quando
  // o atual terminar, dispara mais um.
  if (refreshInFlight) {
    refreshPending = true
    return
  }
  refreshInFlight = true
  const { limit, tab } = useFeedStore.getState()
  try {
    // Bloqueio/silêncio local (manifesto §24): filtro de VISUALIZAÇÃO —
    // o autor sai da fila deste leitor; ordem e score dos demais não mudam.
    // Antes o card só virava "conteúdo marcado" com "toque pra revelar"
    // (QA RS-05/06).
    const rawPosts = (await getFeedByTab(tab, limit)).filter((p) => !isHidden(p.authorPub))
    // A aba pode ter mudado enquanto a query rodava (a do Contágio é a mais
    // lenta): descarta o resultado velho e refaz para a aba atual, em vez de
    // gravar posts de uma aba sob o rótulo de outra com `loaded = true`.
    if (useFeedStore.getState().tab !== tab) {
      refreshPending = true
      return
    }
    // Lily Tinder-audit 2026-05-21 (Item 2): cap defensivo Zustand vs OOM
    // mobile low-end. SQLite já tem MAX_POSTS_CACHE (cache.ts) — este é
    // defesa em camada no array da store. Posts vêm ordenados por score
    // DESC, então truncar slice(0, CAP) preserva os mais relevantes.
    const posts = rawPosts.length > FEED_QUEUE_CAP
      ? rawPosts.slice(0, FEED_QUEUE_CAP)
      : rawPosts
    useFeedStore.setState({
      posts,
      loaded: true,
      failed: false,
      snapshotTs: Date.now(), // Lily Item 3 — UI badge "atualizado há X"
    })
  } catch (err) {
    console.error('[feed] refresh failed:', err)
    // Primeira carga desta aba (logo depois da troca): os posts na store são
    // da aba anterior. Não deixa a lista errada sob o rótulo desta; a UI
    // mostra o erro com "recarregar". Num refresh da mesma aba, os posts
    // que estão lá são dela: ficam.
    const now = useFeedStore.getState()
    if (now.tab === tab && !now.loaded) useFeedStore.setState({ posts: [], loaded: true, failed: true })
  } finally {
    refreshInFlight = false
    if (refreshPending) {
      refreshPending = false
      void refreshFeed()
    }
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────

function rowToPost(row: PostRow): Post {
  const subposts = parseSubposts(row.content)
  // Track B.2 — attach imeta tags do raw_event aos subposts com imagem.
  // Convenção Drift (RFC §3.5.3): imetas aparecem na ordem dos subposts
  // que têm imageUrl. Subposts só-texto não consomem entrada da lista.
  attachImetasToSubposts(subposts, row.raw_event)
  // Lily Sprint N+2 P2.11 — picks decorativos opt-in vindos do LEFT JOIN
  // com `users_metadata`. Alias = display_name OR name (autores costumam
  // preencher um ou outro, mas display_name tem prioridade pela
  // convenção NIP-01). Validação anti-tracker do `picture` fica no
  // render layer (vide `isSafeAvatarUrl` no AuthorChip + ProfileModal).
  // Manifesto §22: campos NÃO entram em score/weight/ranking — LOCK_VIA_TEST.
  const authorAlias = row.author_display_name ?? row.author_name ?? undefined
  const authorAvatar = row.author_picture ?? undefined
  return {
    id: row.id,
    authorPub: row.author_pub,
    content: row.content,
    subposts,
    createdAt: row.created_at,
    category: row.category,
    location: parseLocation(row.location),
    client: row.client,
    contentWarning: row.content_warning,
    // O que a UI mostra é o valor decaído, o mesmo que ordena o feed.
    score: row.score_now,
    spreads: row.spreads,
    buries: row.buries,
    authorAlias,
    authorAvatar,
  }
}

/**
 * Vincula tags `imeta` do raw_event aos subposts correspondentes.
 * Mutativa pra evitar realocar — chama-se em hot path do feed (50/refresh).
 *
 * Falha de parse é silenciosa: subposts ficam sem `meta` e Image cai pro
 * `imageUrl` direto sem hash verify (compat retro).
 */
function attachImetasToSubposts(subposts: Subpost[], rawEvent: string): void {
  let event: { tags?: unknown }
  try {
    event = JSON.parse(rawEvent) as { tags?: unknown }
  } catch {
    return
  }
  if (!Array.isArray(event.tags)) return

  // parseImetaTag é puro e síncrono (string ops); import estático é OK
  // porque nip94.ts não tem deps pesadas (sem Helia).
  const tags = event.tags as string[][]
  const metas: BlobMeta[] = []
  for (const tag of tags) {
    if (!Array.isArray(tag) || tag[0] !== 'imeta') continue
    const meta = parseImetaTagSync(tag)
    if (meta) metas.push(meta)
  }
  if (metas.length === 0) return

  // Distribui em ordem pelos subposts COM imagem.
  let mi = 0
  for (const sp of subposts) {
    if (sp.imageUrl) {
      const m = metas[mi++]
      if (m) sp.meta = m
    }
  }
}


// ─── Filtros locais (manifesto §27) ──────────────────────────────────
//
// Aplicado NA RENDERIZAÇÃO, não na query do feed. Por quê: §24 exige
// score determinístico — a query do feed precisa ser idêntica entre
// usuários. O filtro pessoal é UI, não ranking.

const KNOWN_WARNINGS = new Set<ContentWarning>(['nsfw', 'violence', 'spoiler', 'ad'])

function isKnownWarning(v: string | null): v is ContentWarning {
  return v !== null && (KNOWN_WARNINGS as Set<string>).has(v)
}

/**
 * Decide blur/hide pra um post baseado em três sinais:
 *
 *   1. Bloqueio/silenciamento local do autor (§24, mais agressivo —
 *      hide total)
 *   2. Aviso declarado pelo autor (`post.contentWarning`, §27)
 *   3. Preferências locais do leitor (`UserPrefs`)
 *
 * Manifesto §24: filtros locais NÃO mudam score — query do feed
 * continua determinística entre clientes. Esse helper é aplicado **na
 * renderização** pra cada post.
 *
 * @param post - Post a renderizar
 * @param prefs - Preferências locais (`UserPrefs`)
 * @returns Hint pra UI: blur/hide + razão (pra tooltip/overlay)
 */
export function applyContentFilters(post: Post, prefs: UserPrefs): RenderHint {
  // Bloqueio/silenciamento local vence tudo — autor está na lista
  // pessoal do user, esconde antes de qualquer outra heurística.
  const modReason = hiddenReason(post.authorPub)
  if (modReason) {
    return { blur: false, hide: true, reason: null, modReason }
  }

  const cw = post.contentWarning
  if (!cw) return { blur: false, hide: false, reason: null }

  // Strings livres não-conhecidas: tratamos como genérico — sem blur/hide,
  // mas a UI ainda pode mostrar "marcado como X" se quiser.
  if (!isKnownWarning(cw)) return { blur: false, hide: false, reason: null }

  if (cw === 'nsfw' && !prefs.show_nsfw_default) {
    return { blur: true, hide: false, reason: 'nsfw' }
  }
  if (cw === 'violence' && !prefs.show_nsfw_default) {
    // Violência segue o mesmo toggle de NSFW por simplicidade — settings
    // pode separar em fase futura. Manifesto §27 não obriga separação.
    return { blur: true, hide: false, reason: 'violence' }
  }
  if (cw === 'spoiler' && prefs.hide_spoilers) {
    return { blur: false, hide: true, reason: 'spoiler' }
  }
  if (cw === 'ad' && prefs.hide_ads) {
    return { blur: false, hide: true, reason: 'ad' }
  }
  return { blur: false, hide: false, reason: null }
}

/**
 * Track C.6.2 — versão de `applyContentFilters` pra `CommentRecord`. Mesma
 * lógica determinística (manifesto §7) operando sobre os mesmos sinais
 * (block/mute do autor + content-warning + prefs locais), apenas com
 * shape de input diferente. Mantida paralela (em vez de polimórfica
 * via interface) pra preservar o tipo nominal `Post` no call-site da
 * feed e evitar refactor cross-cutting.
 */
export function applyContentFiltersComment(
  comment: { authorPub: string; contentWarning?: string | ContentWarning | null },
  prefs: UserPrefs,
): RenderHint {
  const modReason = hiddenReason(comment.authorPub)
  if (modReason) {
    return { blur: false, hide: true, reason: null, modReason }
  }
  const cw = comment.contentWarning ?? null
  if (!cw) return { blur: false, hide: false, reason: null }
  if (!isKnownWarning(cw)) return { blur: false, hide: false, reason: null }
  if (cw === 'nsfw' && !prefs.show_nsfw_default) {
    return { blur: true, hide: false, reason: 'nsfw' }
  }
  if (cw === 'violence' && !prefs.show_nsfw_default) {
    return { blur: true, hide: false, reason: 'violence' }
  }
  if (cw === 'spoiler' && prefs.hide_spoilers) {
    return { blur: false, hide: true, reason: 'spoiler' }
  }
  if (cw === 'ad' && prefs.hide_ads) {
    return { blur: false, hide: true, reason: 'ad' }
  }
  return { blur: false, hide: false, reason: null }
}


/**
 * @internal — exported pra testes (V4 LOCK_VIA_TEST `layout.fixture-legacy`,
 * `layout.unknown-value-fallback`, `layout.roundtrip`). Não usar fora de
 * tests/feed.ts. UI consome via `getGlobalFeed`/`getFollowingFeed`/etc.
 */
export function parseSubposts(content: string): Subpost[] {
  try {
    const parsed = JSON.parse(content) as { subposts?: unknown }
    if (!Array.isArray(parsed.subposts)) return []
    // V4: normaliza layout no read path (não muta content armazenado —
    // preserva fidelidade ao evento original da rede, mantém content ===
    // raw_event content, single defesa em camada antes da UI).
    // Posts antigos sem campo `layout` recebem DEFAULT_LAYOUT='portrait'
    // (compat retro). Valores desconhecidos ('cubist', etc.) também caem
    // pra DEFAULT_LAYOUT — defensa contra tag flooding ou cliente futuro
    // emitindo layout novo que este cliente não conhece.
    return parsed.subposts.filter(isSubpost).map(normalizeSubpostLayout)
  } catch {
    return []
  }
}

function isSubpost(v: unknown): v is Subpost {
  if (typeof v !== 'object' || v === null) return false
  const s = v as Record<string, unknown>
  return typeof s.id === 'string' && typeof s.order === 'number'
}

function normalizeSubpostLayout(s: Subpost): Subpost {
  // normalizeLayout faz o type guard + fallback determinístico (§7).
  // Tira o `?` opcional do tipo — UI nunca vê layout undefined.
  return { ...s, layout: normalizeLayout(s.layout) }
}

function parseLocation(raw: string | null): GeoPoint | null {
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as Partial<GeoPoint>
    if (typeof v.lat !== 'number' || typeof v.lng !== 'number') return null
    return {
      lat: v.lat,
      lng: v.lng,
      city: v.city ?? '',
      country: v.country ?? '',
    }
  } catch {
    return null
  }
}
