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

  beforeEach(() => {
    vi.resetModules()
    state.following = new Set()
    vi.doMock('../src/lib/db', () => ({
      db: { exec: vi.fn(async () => []), run: vi.fn(), get: vi.fn(async () => null), batch: vi.fn() },
    }))
    vi.doMock('../src/lib/follows', () => ({
      useFollowsStore: { getState: () => ({ following: state.following }) },
    }))
    vi.doMock('../src/lib/identity', () => ({ getCurrentNpub: vi.fn(async () => ME) }))
  })

  async function load() {
    const feed = await import('../src/lib/feed')
    feed.useFeedStore.setState({ unseenByTab: { global: 0, following: 0, trending: 0, contagio: 0 } })
    return feed
  }

  it('PROVA: quem não segue ninguém não ganha "novo" em Seguindo nem em Boca a boca', async () => {
    const feed = await load()
    await feed.bumpUnseenCount({ kind: 'post', authorPub: ANA, createdAt: Math.floor(Date.now() / 1000) })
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

  it('unseenTabsFor: autor seguido entra em Seguindo', async () => {
    const { unseenTabsFor } = await load()
    const tabs = unseenTabsFor({ authorPub: ANA, createdAt: NOW - 60 }, { me: ME, following: new Set([ANA]), nowSec: NOW })
    expect(tabs).toContain('following')
    expect(tabs).not.toContain('contagio')
  })

  it('CONTRAPROVA: post cru nunca conta em Boca a boca; sem seguir nunca em Seguindo', async () => {
    const { unseenTabsFor } = await load()
    for (const following of [new Set<string>(), new Set([ANA]), new Set([BIA])]) {
      const tabs = unseenTabsFor({ authorPub: ANA, createdAt: NOW - 10 }, { me: ME, following, nowSec: NOW })
      expect(tabs).not.toContain('contagio')
      if (!following.has(ANA)) expect(tabs).not.toContain('following')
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

  it('Boca a boca soma quando alguém que você segue espalha post de outra pessoa', async () => {
    state.following = new Set([BIA])
    const feed = await load()
    await feed.bumpUnseenCount({ kind: 'spread', spreaderPub: BIA, postId: HEX('1') })
    expect(feed.useFeedStore.getState().unseenByTab).toEqual({ global: 0, following: 0, trending: 0, contagio: 1 })
  })

  it('CONTRAPROVA: espalhar de quem você não segue não soma em Boca a boca', async () => {
    state.following = new Set()
    const feed = await load()
    await feed.bumpUnseenCount({ kind: 'spread', spreaderPub: BIA, postId: HEX('1') })
    expect(feed.useFeedStore.getState().unseenByTab.contagio).toBe(0)
  })

  it('CONTRAPROVA: espalhar um post seu não soma em Boca a boca', async () => {
    state.following = new Set([BIA])
    vi.doMock('../src/lib/db', () => ({
      db: { exec: vi.fn(async () => []), run: vi.fn(), get: vi.fn(async () => ({ author_pub: ME })), batch: vi.fn() },
    }))
    const feed = await load()
    await feed.bumpUnseenCount({ kind: 'spread', spreaderPub: BIA, postId: HEX('1') })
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

  it('POST novo → bumpUnseenCount({kind:"post", autor, data}) uma vez, mesmo com eco do relay', async () => {
    const { onNostrEvent } = await import('../src/lib/events')
    const post = ev(9078, HEX('7'), ANA, [['drift-version', '1']], JSON.stringify({ subposts: [{ id: '1', text: 'oi' }] }))
    await onNostrEvent(post)
    await onNostrEvent(post) // eco
    expect(bump).toHaveBeenCalledTimes(1)
    expect(bump).toHaveBeenCalledWith({ kind: 'post', authorPub: ANA, createdAt: T })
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
