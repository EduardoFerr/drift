// @vitest-environment jsdom
/**
 * Rodada 2 · F1 · item 4 (autor tocável) + defeito 12 (avatar ao vivo).
 *
 * Prova: tocar no autor dispara `drift:open-profile` com a chave; nome e
 * iniciais seguem o kind 0 ao vivo (trocar o metadata troca o chip); o
 * alvo tem 44 px e nome acessível "Abrir perfil de …"; o toque não vaza
 * para o gesto do card.
 * Contraprova: na prévia (CardModeContext preview) não há botão nem
 * evento; a pílula de alcance também fica inerte; no PostViewer em prévia
 * Drift/Sink/Conversa não chamam nada e o menu não abre.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createElement } from 'react'
import { render, cleanup, fireEvent, act } from '@testing-library/react'
import type { UserMetadata } from '../src/types/drift'

const meta = vi.hoisted(() => ({ current: null as Partial<UserMetadata> | null }))

vi.mock('../src/lib/db', () => ({
  db: { get: vi.fn(async () => null), exec: vi.fn(async () => []), run: vi.fn(async () => {}) },
}))
vi.mock('../src/lib/post-reach', () => ({
  loadPostReach: vi.fn(async () => ({ people: 3, cities: 2 })),
  reachPeopleLabel: (n: number) => (n === 1 ? 'espalhou' : 'espalharam'),
  reachCitiesLabel: (n: number) => (n === 1 ? 'cidade' : 'cidades'),
}))
vi.mock('../src/lib/profiles', () => ({
  useUserMetadata: () => meta.current,
}))

import { AuthorChip } from '../src/components/UI/AuthorChip'
import { ReachPill } from '../src/components/Post/ReachPill'
import { CardModeContext } from '../src/components/Post/card-mode'
import { OPEN_PROFILE_EVENT, openProfile } from '../src/lib/open-profile'
import { FEED_CARD_FRAME_CLASS } from '../src/components/Post/feed-card-frame'
import { readFileSync } from 'node:fs'

const PUB = 'ab'.repeat(32)

function m(displayName: string | null, name: string | null = null): Partial<UserMetadata> {
  return { npub: PUB, displayName, name, picture: null }
}

function listen() {
  const got: string[] = []
  const on = (e: Event) => got.push((e as CustomEvent<{ pub: string }>).detail.pub)
  window.addEventListener(OPEN_PROFILE_EVENT, on)
  return { got, off: () => window.removeEventListener(OPEN_PROFILE_EVENT, on) }
}

afterEach(() => {
  cleanup()
  meta.current = null
})

describe('autor tocável — prova', () => {
  it('contrato: OPEN_PROFILE_EVENT e openProfile(pub)', () => {
    expect(OPEN_PROFILE_EVENT).toBe('drift:open-profile')
    const l = listen()
    openProfile(PUB)
    l.off()
    expect(l.got).toEqual([PUB])
  })

  it('tocar no autor dispara o evento com a chave', () => {
    meta.current = m('Ana Ribeiro')
    const l = listen()
    const { getByRole } = render(createElement(AuthorChip, { authorPub: PUB, alias: 'Ana' }))
    const btn = getByRole('button', { name: 'Abrir perfil de Ana Ribeiro' })
    fireEvent.click(btn)
    l.off()
    expect(l.got).toEqual([PUB])
    expect(btn.className).toMatch(/\bmin-h-11\b/)
    expect(btn.className).toMatch(/\bpointer-events-auto\b/)
    expect(btn.getAttribute('data-no-longpress')).toBe('true')
  })

  it('o toque não vaza para o gesto do card (pointerdown para no chip)', () => {
    meta.current = m('Ana')
    const parentDown = vi.fn()
    const { getByRole } = render(
      createElement('div', { onPointerDown: parentDown }, createElement(AuthorChip, { authorPub: PUB })),
    )
    fireEvent.pointerDown(getByRole('button'))
    expect(parentDown).not.toHaveBeenCalled()
  })

  it('nome e iniciais vêm do kind 0 ao vivo; trocar o metadata troca o chip', () => {
    meta.current = m('Ana Ribeiro')
    const { container, rerender, getByRole } = render(
      createElement(AuthorChip, { authorPub: PUB, alias: 'nome congelado' }),
    )
    expect(container.textContent).toContain('Ana Ribeiro')
    expect(container.textContent).not.toContain('nome congelado')
    expect(container.textContent).toContain('AR')
    act(() => {
      meta.current = m('Bia Souza')
    })
    rerender(createElement(AuthorChip, { authorPub: PUB, alias: 'nome congelado' }))
    expect(container.textContent).toContain('Bia Souza')
    expect(container.textContent).toContain('BS')
    expect(getByRole('button').getAttribute('aria-label')).toBe('Abrir perfil de Bia Souza')
  })

  it('sem kind 0: usa o alias do post como reserva (iniciais do alias)', () => {
    meta.current = null
    const { container } = render(createElement(AuthorChip, { authorPub: PUB, alias: 'Caio Lima' }))
    expect(container.textContent).toContain('Caio Lima')
    expect(container.textContent).toContain('CL')
  })

  it('moldura do feed: App.tsx usa a mesma constante', () => {
    const app = readFileSync('src/App.tsx', 'utf8')
    expect(app).toMatch(/import \{ FeedCardFrame \} from '\.\/components\/Feed\/FeedCardFrame'/)
    expect(app).toContain('<FeedCardFrame ')
    const frame = readFileSync('src/components/Feed/FeedCardFrame.tsx', 'utf8')
    expect(frame).toMatch(/import \{ FEED_CARD_FRAME_CLASS \} from '\.\.\/Post\/feed-card-frame'/)
    expect(frame).toContain('className={FEED_CARD_FRAME_CLASS}')
    expect(FEED_CARD_FRAME_CLASS).toBe('relative h-full w-full overflow-hidden rounded-[20px] bg-drift-surface')
  })
})

describe('autor tocável — contraprova (prévia)', () => {
  function inPreview(child: ReturnType<typeof createElement>) {
    return createElement(CardModeContext.Provider, { value: { preview: true } }, child)
  }

  it('na prévia o autor é <span>: sem botão, sem evento', () => {
    meta.current = m('Ana Ribeiro')
    const l = listen()
    const { container } = render(inPreview(createElement(AuthorChip, { authorPub: PUB })))
    expect(container.querySelector('button')).toBeNull()
    fireEvent.click(container.firstElementChild!)
    l.off()
    expect(l.got).toEqual([])
    expect(container.textContent).toContain('Ana Ribeiro')
  })

  it('na prévia a pílula de alcance não é botão e não abre caminho', () => {
    const got: string[] = []
    const on = () => got.push('path')
    window.addEventListener('drift:open-path', on)
    const { container, getByTestId } = render(inPreview(createElement(ReachPill, { postId: 'x', spreads: 0 })))
    expect(container.querySelector('button')).toBeNull()
    fireEvent.click(getByTestId('reach-pill'))
    window.removeEventListener('drift:open-path', on)
    expect(got).toEqual([])
  })

  it('fora da prévia a pílula continua botão', () => {
    const { container } = render(createElement(ReachPill, { postId: 'x', spreads: 0 }))
    expect(container.querySelector('button')).not.toBeNull()
  })
})

describe('PostViewer em prévia — contraprova', () => {
  it('Drift, Sink e Conversa não chamam nada; ⋯ e segurar não abrem o menu', async () => {
    const { PostViewer } = await import('../src/components/Post/PostViewer')
    const { LazyMotion, domAnimation } = await import('framer-motion')
    const onSpread = vi.fn()
    const onBury = vi.fn()
    const post = {
      id: 'f'.repeat(64),
      authorPub: PUB,
      content: '{}',
      subposts: [
        { id: 'a', type: 'text' as const, text: 'Parte um', imageUrl: null, order: 0, layout: 'text' as const },
        { id: 'b', type: 'text' as const, text: 'Parte dois', imageUrl: null, order: 1, layout: 'text' as const },
      ],
      createdAt: Math.floor(Date.now() / 1000),
      category: null,
      location: null,
      client: null,
      contentWarning: null,
      score: 0,
      spreads: 0,
      buries: 0,
    }
    vi.useFakeTimers()
    const { getByRole, queryByRole, container } = render(
      createElement(
        LazyMotion,
        { features: domAnimation },
        createElement(PostViewer, {
          post,
          isMine: true,
          pendingAction: null,
          onSpread,
          onBury,
          onClose: () => {},
          preview: true,
        }),
      ),
    )
    fireEvent.click(getByRole('button', { name: 'Drift' }))
    fireEvent.click(getByRole('button', { name: 'Sink' }))
    fireEvent.click(getByRole('button', { name: 'Conversa' }))
    fireEvent.click(getByRole('button', { name: 'menu do post' }))
    expect(onSpread).not.toHaveBeenCalled()
    expect(onBury).not.toHaveBeenCalled()
    // segurar 600 ms no card não abre menu nem mostra anel
    const card = container.querySelector('[data-testid="post-card-body"]') as HTMLElement
    fireEvent.pointerDown(card, { clientX: 50, clientY: 50, button: 0 })
    expect(container.querySelector('[data-testid="hold-ring"]')).toBeNull()
    act(() => {
      vi.advanceTimersByTime(600)
    })
    expect(queryByRole('button', { name: 'fechar menu do post' })).toBeNull()
    for (const name of ['Drift', 'Sink', 'Conversa']) {
      expect(getByRole('button', { name }).getAttribute('aria-disabled')).toBe('true')
    }
    vi.useRealTimers()
  })

  it('fora da prévia, segurar 500 ms mostra o anel e abre o menu', async () => {
    const { PostViewer } = await import('../src/components/Post/PostViewer')
    const { LazyMotion, domAnimation } = await import('framer-motion')
    const post = {
      id: 'e'.repeat(64),
      authorPub: PUB,
      content: '{}',
      subposts: [{ id: 'a', type: 'text' as const, text: 'Oi', imageUrl: null, order: 0, layout: 'text' as const }],
      createdAt: Math.floor(Date.now() / 1000),
      category: null,
      location: null,
      client: null,
      contentWarning: null,
      score: 0,
      spreads: 0,
      buries: 0,
    }
    vi.useFakeTimers()
    const { queryByRole, container } = render(
      createElement(
        LazyMotion,
        { features: domAnimation },
        createElement(PostViewer, {
          post,
          isMine: true,
          pendingAction: null,
          onSpread: () => {},
          onBury: () => {},
          onClose: () => {},
        }),
      ),
    )
    const card = container.querySelector('[data-testid="post-card-body"]') as HTMLElement
    fireEvent.pointerDown(card, { clientX: 50, clientY: 50, button: 0 })
    expect(container.querySelector('[data-testid="hold-ring"]')).not.toBeNull()
    act(() => {
      vi.advanceTimersByTime(500)
    })
    expect(queryByRole('button', { name: 'fechar menu do post' })).not.toBeNull()
    vi.useRealTimers()
  })
})
