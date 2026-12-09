/**
 * Rodada 2 · F3 — feed (itens 3 e 8) e o pedido de abrir perfil (item 4).
 *
 * Item 8: o contador "novos" de cada aba só soma quando o post de fato
 * entraria naquela aba. Antes, `bumpUnseenCount()` somava nas quatro abas
 * para qualquer post, e quem não segue ninguém via "1 novo" em Seguindo e
 * em Boca a boca, que continuavam vazias.
 *
 * Item 3: `createPost` grava o próprio post no banco local pelo pipeline
 * canônico (`onNostrEvent`), sem depender do eco do relay.
 *
 * Tudo com dados sintéticos e banco/rede mockados.
 */
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const HEX = (c: string) => c.repeat(64)
const ME = HEX('e')
const ANA = HEX('a')
const BIA = HEX('b')
const NOW = 1_800_000_000

// ─── Item 8 · unseenTabsFor / bumpUnseenCount ───────────────────────────

describe('item 8 · contador "novos" por aba', () => {
  const state = { following: new Set<string>() }
  /** Entrada do motor de Boca a boca devolvida pelo mock de contagion-data. */
  const engine: { input: Partial<import('../src/lib/contagion').ContagionInput> } = { input: {} }
  /** Existe linha em `spreads` para o post (consulta barata antes do motor). */
  const spreadsTable = { has: false }

  beforeEach(() => {
    vi.resetModules()
    state.following = new Set()
    engine.input = {}
    spreadsTable.has = false
    vi.doMock('../src/lib/db', () => ({
      db: {
        exec: vi.fn(async () => []),
        run: vi.fn(),
        get: vi.fn(async (sql: string) => (/FROM spreads/.test(sql) && spreadsTable.has ? { x: 1 } : null)),
        batch: vi.fn(),
      },
    }))
    vi.doMock('../src/lib/follows', () => ({
      useFollowsStore: { getState: () => ({ following: state.following }) },
    }))
    vi.doMock('../src/lib/identity', () => ({ getCurrentNpub: vi.fn(async () => ME) }))
    vi.doMock('../src/lib/contagion-data', () => ({
      loadContagionInput: vi.fn(async (viewer: string, follows: ReadonlySet<string>, nowSec: number) => ({
        viewer,
        nowSec,
        follows,
        earned: new Map(),
        strikes: new Map(),
        actions: [],
        reports: [],
        posts: [],
        ...engine.input,
      })),
    }))
  })

  async function load() {
    const feed = await import('../src/lib/feed')
    feed.useFeedStore.setState({ unseenByTab: { global: 0, following: 0, trending: 0, contagio: 0 } })
    return feed
  }

  it('PROVA: quem não segue ninguém não ganha "novo" em Seguindo nem em Boca a boca', async () => {
    const feed = await load()
    await feed.bumpUnseenCount({ kind: 'post', postId: HEX('1'), authorPub: ANA, createdAt: Math.floor(Date.now() / 1000) })
    const u = feed.useFeedStore.getState().unseenByTab
    expect(u.following).toBe(0)
    expect(u.contagio).toBe(0)
    expect(u.global).toBe(1)
    expect(u.trending).toBe(1)
  })

  it('unseenTabsFor: sem seguir ninguém → só Global e Em alta', async () => {
    const { unseenTabsFor } = await load()
    expect(unseenTabsFor({ authorPub: ANA, createdAt: NOW - 60 }, { me: ME, following: new Set(), nowSec: NOW })).toEqual([
      'global',
      'trending',
    ])
  })

  it('achado 2 · PROVA: post recente de quem você segue entra direto em Boca a boca e acende o contador', async () => {
    const { unseenTabsFor } = await load()
    const tabs = unseenTabsFor({ authorPub: ANA, createdAt: NOW - 60 }, { me: ME, following: new Set([ANA]), nowSec: NOW })
    expect(tabs).toContain('following')
    expect(tabs).toContain('contagio')
  })

  it('achado 2 · a janela é a do motor (DIRECT_WINDOW_S)', async () => {
    const feed = await load()
    const { CONTAGION } = await import('../src/lib/contagion')
    expect(feed.UNSEEN_DIRECT_WINDOW_S).toBe(CONTAGION.DIRECT_WINDOW_S)
    const ctx = { me: ME, following: new Set([ANA]), nowSec: NOW }
    expect(feed.unseenTabsFor({ authorPub: ANA, createdAt: NOW - CONTAGION.DIRECT_WINDOW_S }, ctx)).toContain('contagio')
    expect(feed.unseenTabsFor({ authorPub: ANA, createdAt: NOW - CONTAGION.DIRECT_WINDOW_S - 1 }, ctx)).not.toContain('contagio')
  })

  it('achado 2 · bumpUnseenCount: post de quem você segue soma 1 em Boca a boca, uma vez por post', async () => {
    state.following = new Set([ANA])
    const feed = await load()
    const post = { kind: 'post' as const, postId: HEX('1'), authorPub: ANA, createdAt: Math.floor(Date.now() / 1000) - 60 }
    await feed.bumpUnseenCount(post)
    await feed.bumpUnseenCount(post)
    expect(feed.useFeedStore.getState().unseenByTab.contagio).toBe(1)
  })

  it('CONTRAPROVA: post cru de quem você não segue nunca conta em Boca a boca nem em Seguindo', async () => {
    const { unseenTabsFor } = await load()
    for (const following of [new Set<string>(), new Set([BIA])]) {
      const tabs = unseenTabsFor({ authorPub: ANA, createdAt: NOW - 10 }, { me: ME, following, nowSec: NOW })
      expect(tabs).not.toContain('contagio')
      expect(tabs).not.toContain('following')
    }
  })

  it('CONTRAPROVA: o próprio post não conta em aba nenhuma', async () => {
    const { unseenTabsFor } = await load()
    expect(unseenTabsFor({ authorPub: ME, createdAt: NOW }, { me: ME, following: new Set([ME]), nowSec: NOW })).toEqual([])
  })

  it('CONTRAPROVA: post com mais de 24 h não conta em Em alta', async () => {
    const { unseenTabsFor } = await load()
    const tabs = unseenTabsFor({ authorPub: ANA, createdAt: NOW - 24 * 3600 - 1 }, { me: ME, following: new Set(), nowSec: NOW })
    expect(tabs).toEqual(['global'])
    const dentro = unseenTabsFor({ authorPub: ANA, createdAt: NOW - 24 * 3600 + 60 }, { me: ME, following: new Set(), nowSec: NOW })
    expect(dentro).toContain('trending')
  })

  // ── achado 1 · Boca a boca só soma quando o motor da aba daria pass ──

  const CAU = HEX('c')
  const P = HEX('1')
  const nowS = () => Math.floor(Date.now() / 1000)
  const drift = (actor: string, ago = 60, postId = P) => ({ postId, actor, kind: 'spread' as const, createdAt: nowS() - ago })

  it('achado 1 · PROVA: Drift de vínculo conquistado (0,8) em post fresco soma 1', async () => {
    state.following = new Set([BIA])
    engine.input = { earned: new Map([[BIA, 1]]), actions: [drift(BIA)], posts: [{ id: P, author: ANA, createdAt: nowS() - 120 }] }
    const feed = await load()
    await feed.bumpUnseenCount({ kind: 'spread', spreaderPub: BIA, postId: P })
    expect(feed.useFeedStore.getState().unseenByTab).toEqual({ global: 0, following: 0, trending: 0, contagio: 1 })
  })

  it('achado 1 · CONTRAPROVA: Drift de quem você só segue (laço 0,5 < 0,8) não soma', async () => {
    state.following = new Set([BIA])
    engine.input = { actions: [drift(BIA)], posts: [{ id: P, author: ANA, createdAt: nowS() - 120 }] }
    const feed = await load()
    await feed.bumpUnseenCount({ kind: 'spread', spreaderPub: BIA, postId: P })
    expect(feed.useFeedStore.getState().unseenByTab.contagio).toBe(0)
  })

  it('achado 1 · CONTRAPROVA: dois Drifts no mesmo post contam 1 (por post, não por evento)', async () => {
    state.following = new Set([BIA, CAU])
    const posts = [{ id: P, author: ANA, createdAt: nowS() - 120 }]
    const earned = new Map([[BIA, 1], [CAU, 1]])
    const feed = await load()
    engine.input = { earned, actions: [drift(BIA)], posts }
    await feed.bumpUnseenCount({ kind: 'spread', spreaderPub: BIA, postId: P })
    engine.input = { earned, actions: [drift(BIA), drift(CAU)], posts }
    await feed.bumpUnseenCount({ kind: 'spread', spreaderPub: CAU, postId: P })
    expect(feed.useFeedStore.getState().unseenByTab.contagio).toBe(1)
  })

  it('achado 1 · CONTRAPROVA: post que já estava na aba não soma com um Drift a mais', async () => {
    state.following = new Set([BIA, CAU])
    const feed = await load()
    // BIA já tinha trazido o post (antes desta sessão); chega o Drift de CAU.
    engine.input = {
      earned: new Map([[BIA, 1], [CAU, 1]]),
      actions: [drift(BIA, 3600), drift(CAU)],
      posts: [{ id: P, author: ANA, createdAt: nowS() - 7200 }],
    }
    await feed.bumpUnseenCount({ kind: 'spread', spreaderPub: CAU, postId: P })
    expect(feed.useFeedStore.getState().unseenByTab.contagio).toBe(0)
  })

  it('achado 1 · CONTRAPROVA: Drift que chega antes do post não soma; o post, ao chegar, soma 1', async () => {
    state.following = new Set([BIA])
    const feed = await load()
    engine.input = { earned: new Map([[BIA, 1]]), actions: [drift(BIA)], posts: [] }
    await feed.bumpUnseenCount({ kind: 'spread', spreaderPub: BIA, postId: P })
    expect(feed.useFeedStore.getState().unseenByTab.contagio).toBe(0)
    // o post chega depois
    spreadsTable.has = true
    engine.input = { earned: new Map([[BIA, 1]]), actions: [drift(BIA)], posts: [{ id: P, author: ANA, createdAt: nowS() - 120 }] }
    await feed.bumpUnseenCount({ kind: 'post', postId: P, authorPub: ANA, createdAt: nowS() - 120 })
    expect(feed.useFeedStore.getState().unseenByTab.contagio).toBe(1)
  })

  it('achado 1 · CONTRAPROVA: post antigo (fora da janela do motor) não soma', async () => {
    state.following = new Set([BIA])
    engine.input = { earned: new Map([[BIA, 1]]), actions: [drift(BIA)], posts: [{ id: P, author: ANA, createdAt: nowS() - 97 * 3600 }] }
    const feed = await load()
    await feed.bumpUnseenCount({ kind: 'spread', spreaderPub: BIA, postId: P })
    expect(feed.useFeedStore.getState().unseenByTab.contagio).toBe(0)
  })

  it('achado 1 · CONTRAPROVA: Drift antigo (fora de 48 h) não soma', async () => {
    state.following = new Set([BIA])
    engine.input = {
      earned: new Map([[BIA, 1]]),
      actions: [drift(BIA, 49 * 3600)],
      posts: [{ id: P, author: ANA, createdAt: nowS() - 50 * 3600 }],
    }
    const feed = await load()
    await feed.bumpUnseenCount({ kind: 'spread', spreaderPub: BIA, postId: P })
    expect(feed.useFeedStore.getState().unseenByTab.contagio).toBe(0)
  })

  it('CONTRAPROVA: espalhar de quem você não segue não soma em Boca a boca', async () => {
    state.following = new Set()
    engine.input = { earned: new Map([[BIA, 1]]), actions: [drift(BIA)], posts: [{ id: P, author: ANA, createdAt: nowS() - 120 }] }
    const feed = await load()
    await feed.bumpUnseenCount({ kind: 'spread', spreaderPub: BIA, postId: P })
    expect(feed.useFeedStore.getState().unseenByTab.contagio).toBe(0)
  })

  it('CONTRAPROVA: espalhar um post seu não soma em Boca a boca', async () => {
    state.following = new Set([BIA])
    engine.input = { earned: new Map([[BIA, 1]]), actions: [drift(BIA)], posts: [{ id: P, author: ME, createdAt: nowS() - 120 }] }
    const feed = await load()
    await feed.bumpUnseenCount({ kind: 'spread', spreaderPub: BIA, postId: P })
    expect(feed.useFeedStore.getState().unseenByTab.contagio).toBe(0)
  })
})

// ─── events.ts chama o contador com o post / o espalhar ─────────────────

describe('item 8 · events.ts passa o evento ao contador', () => {
  const bump = vi.fn()
  /** Recente: o pipeline recusa evento muito no futuro. */
  const T = Math.floor(Date.now() / 1000) - 60

  beforeEach(() => {
    vi.resetModules()
    bump.mockReset()
    vi.doMock('../src/lib/db', () => ({
      db: {
        exec: vi.fn(async () => []),
        run: vi.fn(async () => undefined),
        get: vi.fn(async () => null),
        batch: vi.fn(async () => undefined),
      },
    }))
    vi.doMock('../src/lib/verify', () => ({ verifyEventAsync: vi.fn(async () => true) }))
    vi.doMock('../src/lib/feed', () => ({ invalidateFeed: vi.fn(), bumpUnseenCount: bump }))
    vi.doMock('../src/lib/comment-counts', () => ({ bumpCommentCount: vi.fn() }))
  })

  function ev(kind: number, id: string, pubkey: string, tags: string[][], content = ''): import('../src/types/nostr').SignedEvent {
    return { id, pubkey, created_at: T, kind, tags, content, sig: HEX('0') + HEX('0') }
  }

  it('POST novo → bumpUnseenCount({kind:"post", id, autor, data}) uma vez, mesmo com eco do relay', async () => {
    const { onNostrEvent } = await import('../src/lib/events')
    const post = ev(9078, HEX('7'), ANA, [['drift-version', '1']], JSON.stringify({ subposts: [{ id: '1', text: 'oi' }] }))
    await onNostrEvent(post)
    await onNostrEvent(post) // eco
    expect(bump).toHaveBeenCalledTimes(1)
    expect(bump).toHaveBeenCalledWith({ kind: 'post', postId: HEX('7'), authorPub: ANA, createdAt: T })
  })

  it('SPREAD novo → bumpUnseenCount({kind:"spread"}) uma vez, mesmo repetido por outro relay', async () => {
    const { onNostrEvent } = await import('../src/lib/events')
    const spread = ev(9079, HEX('8'), BIA, [['e', HEX('7')]])
    await onNostrEvent(spread)
    await onNostrEvent(spread)
    expect(bump).toHaveBeenCalledTimes(1)
    expect(bump).toHaveBeenCalledWith({ kind: 'spread', spreaderPub: BIA, postId: HEX('7') })
  })
})

// ─── Item 3 · createPost grava local ────────────────────────────────────

describe('item 3 · createPost grava o próprio post localmente', () => {
  const onNostrEvent = vi.fn(async () => undefined)
  const publish = vi.fn()

  beforeEach(() => {
    vi.resetModules()
    onNostrEvent.mockClear()
    publish.mockReset()
    vi.doMock('../src/lib/events', () => ({ onNostrEvent }))
    vi.doMock('../src/lib/nostr', () => ({
      signDriftEvent: vi.fn(async (input: { kind: number; tags: string[][]; content: string }) => ({
        id: HEX('9'),
        pubkey: ME,
        created_at: NOW,
        kind: input.kind,
        tags: input.tags,
        content: input.content,
        sig: HEX('f') + HEX('f'),
      })),
      publishToRelays: (...a: unknown[]) => publish(...a),
      isHermeticPublish: () => false,
    }))
  })

  it('PROVA: publicou → onNostrEvent(evento) exatamente 1 vez', async () => {
    publish.mockResolvedValue({ ok: 1, failed: 0, perRelay: [{ url: 'wss://a', ok: true }] })
    const { createPost } = await import('../src/lib/protocol')
    const event = await createPost({ subposts: [{ type: 'text', text: 'oi' }] } as never)
    expect(onNostrEvent).toHaveBeenCalledTimes(1)
    expect(onNostrEvent).toHaveBeenCalledWith(event)
  })

  it('CONTRAPROVA: nenhum relay aceitou → não grava local (vai para a fila)', async () => {
    publish.mockResolvedValue({ ok: 0, failed: 1, perRelay: [{ url: 'wss://a', ok: false, error: 'x' }] })
    const { createPost } = await import('../src/lib/protocol')
    await expect(createPost({ subposts: [{ type: 'text', text: 'oi' }] } as never)).rejects.toThrow()
    expect(onNostrEvent).not.toHaveBeenCalled()
  })

  it('CONTRAPROVA: falha ao gravar local não derruba a publicação', async () => {
    publish.mockResolvedValue({ ok: 1, failed: 0, perRelay: [{ url: 'wss://a', ok: true }] })
    onNostrEvent.mockRejectedValueOnce(new Error('banco ocupado'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { createPost } = await import('../src/lib/protocol')
    await expect(createPost({ subposts: [{ type: 'text', text: 'oi' }] } as never)).resolves.toBeDefined()
    warn.mockRestore()
  })
})

// ─── App.tsx: liga as peças (leitura do fonte) ──────────────────────────

describe('App.tsx · ligações de F3', () => {
  const APP = readFileSync('src/App.tsx', 'utf8')

  it('ouve drift:open-profile e empilha o ProfileScreen com a chave pedida', () => {
    expect(APP).toMatch(/import \{ OPEN_PROFILE_EVENT \} from '\.\/lib\/open-profile'/)
    expect(APP).toMatch(/addEventListener\(\s*OPEN_PROFILE_EVENT/)
    expect(APP).toMatch(/openPersonProfile/)
    expect(APP).toMatch(/pubkey:\s*pub/)
  })

  it('depois de publicar, foca o post novo (setFocusAfterPublish com o id do evento)', () => {
    expect(APP).toMatch(/const ev = await createPost\(/)
    expect(APP).toMatch(/setFocusAfterPublish\(ev\.id\)/)
  })

  it('Em alta diz 24 h (igual a TRENDING_WINDOW_HOURS), nunca 48 h', () => {
    const FEED = readFileSync('src/lib/feed.ts', 'utf8')
    expect(FEED).toMatch(/TRENDING_WINDOW_HOURS = 24\b/)
    expect(APP).not.toMatch(/48 h/)
    expect(APP).toMatch(/últimas 24 h/)
  })

  it('Boca a boca vazio para quem já segue explica a regra (seguir não basta; Drift abre)', () => {
    expect(APP).toContain(
      'Seguir abre o caminho, mas ainda não basta. Quando você dá Drift em algo de alguém que segue, os posts em que essa pessoa der Drift começam a chegar aqui.',
    )
  })

  it('CONTRAPROVA: texto público não usa a palavra "contágio"', () => {
    const strings = APP.match(/(['"`])(?:(?!\1).)*\1/g) ?? []
    const publicos = strings.filter((s) => /\s/.test(s) && /[A-Za-zÀ-ú]{3,}/.test(s))
    expect(publicos.filter((s) => /contágio/i.test(s))).toEqual([])
  })
})
