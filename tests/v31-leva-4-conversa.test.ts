// @vitest-environment jsdom
/**
 * Redesign v3.1 — leva 4 · Conversa (F50, F55–F56; telas 03a, 03b).
 *
 * Prova: tela própria (FullPageCard "Conversa") com resumo do post e campo
 * "Comentar…" fixo; comentário que chega ao vivo fica guardado atrás de
 * "1 comentário novo" e, ao tocar, entra sem pular a leitura (a âncora
 * mantém a posição); "Responder" abre a folha "Respondendo a …".
 * Contraprova: sem comentários → estado vazio, sem aviso; os comentários
 * do próprio leitor nunca ficam guardados; fechar devolve o foco ao botão
 * que abriu.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { createElement, useState } from 'react'
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react'
import type { CommentNode } from '../src/lib/thread-cursor'

const H = vi.hoisted(() => ({ forest: [] as unknown[], loading: false }))

vi.mock('../src/lib/db', () => ({
  db: { exec: async () => [], get: async () => undefined, run: async () => {} },
}))
vi.mock('../src/hooks/useThread', async () => {
  const { buildThreadIndex } = await import('../src/lib/comments')
  return {
    useThread: () => ({
      forest: H.forest,
      index: buildThreadIndex(H.forest as never),
      loading: H.loading,
    }),
  }
})
vi.mock('../src/lib/protocol', () => ({
  commentOnPost: vi.fn(async () => {}),
  COMMENT_MAX_CHARS: 250,
  COMMENT_IMAGE_ONLY_PLACEHOLDER: '📷',
}))
// jsdom não mede altura: a lista virtual renderiza todos os itens.
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: (o: { count: number; getItemKey: (i: number) => unknown }) => ({
    getTotalSize: () => o.count * 88,
    getVirtualItems: () =>
      Array.from({ length: o.count }, (_, i) => ({ index: i, key: o.getItemKey(i), start: i * 88, end: (i + 1) * 88, size: 88 })),
    measureElement: () => {},
    getOffsetForIndex: (i: number) => [i * 88, 'start'],
    scrollToOffset: () => {},
  }),
}))
vi.mock('../src/lib/profiles', () => ({
  useUserMetadata: (pub: string | null) =>
    pub === 'c'.repeat(64) ? { displayName: 'Carla Nunes' } : null,
}))

import { holdBackNew, newCommentsLabel, countComments } from '../src/components/Post/thread-hold'
import { ThreadView, anchoredScrollTop } from '../src/components/Post/ThreadView'
import { ThreadHeader } from '../src/components/Post/ThreadHeader'
import { useIdentitiesStore } from '../src/lib/identities'

const POST = 'p'.repeat(64)
const ME = 'e'.repeat(64)
const CARLA = 'c'.repeat(64)
const DIEGO = 'd'.repeat(64)

function node(id: string, author: string, created: number, replies: CommentNode[] = [], reply_to = POST): CommentNode {
  return {
    id: id.padEnd(64, '0'),
    post_id: POST,
    reply_to,
    author_pub: author,
    content: `comentário ${id}`,
    created_at: created,
    score: 0,
    replies,
  }
}

const NOW = 1_800_000_000

beforeEach(() => {
  H.forest = []
  H.loading = false
  useIdentitiesStore.setState({ list: [{ npub: ME, npubBech32: 'npub1me', label: 'Eu', createdAt: 1, imported: false }], activeNpub: ME } as never)
})
afterEach(() => cleanup())

describe('leva 4 · conversa — prova', () => {
  it('comentário que chega ao vivo fica guardado atrás de "1 comentário novo"', () => {
    const forest = [node('1', CARLA, NOW - 600), node('2', DIEGO, NOW + 5)]
    const r = holdBackNew(forest, NOW, new Set([ME]))
    expect(r.held).toBe(1)
    expect(r.forest.map((n) => n.author_pub)).toEqual([CARLA])
    expect(newCommentsLabel(r.held)).toBe('1 comentário novo')
    expect(newCommentsLabel(3)).toBe('3 comentários novos')
    // Tocar no aviso avança a base: tudo entra.
    expect(holdBackNew(forest, NOW + 10, new Set([ME])).held).toBe(0)
  })

  it('respostas a um comentário novo ficam guardadas junto e contam', () => {
    const forest = [node('1', CARLA, NOW - 600), node('2', DIEGO, NOW + 5, [node('3', CARLA, NOW + 9)])]
    expect(holdBackNew(forest, NOW, new Set()).held).toBe(2)
    expect(countComments(forest)).toBe(3)
  })

  it('ao tocar, entra sem pular: a âncora fica no mesmo lugar da tela', () => {
    // âncora começava em 400 com rolagem 430; entrou um comentário de 90 px acima
    expect(anchoredScrollTop(400, 430, 490)).toBe(520)
    // nada mudou acima: rolagem igual
    expect(anchoredScrollTop(400, 430, 400)).toBe(430)
  })

  it('ao vivo na tela: chega comentário → aviso aparece; tocar → entra', async () => {
    const t = Math.floor(Date.now() / 1000)
    H.forest = [node('1', CARLA, t - 600)]
    const props = { postId: POST, postAuthorPub: 'f'.repeat(64), onClose: vi.fn() }
    const { rerender } = render(createElement(ThreadView, props))
    expect(document.querySelector('[data-new-comments="true"]')).toBeNull()
    H.forest = [node('1', CARLA, t - 600), node('2', DIEGO, t + 30)]
    rerender(createElement(ThreadView, { ...props }))
    const pill = screen.getByRole('button', { name: '1 comentário novo' })
    expect(document.body.textContent).not.toContain('comentário 2')
    await act(async () => {
      vi.setSystemTime(Date.now() + 60_000)
      fireEvent.click(pill)
      vi.useRealTimers()
    })
    expect(document.body.textContent).toContain('comentário 2')
    expect(document.querySelector('[data-new-comments="true"]')).toBeNull()
  })

  it('aviso no topo: tocar chama "mostrar novos"', () => {
    const onShowNew = vi.fn()
    render(createElement(ThreadHeader, { total: 2, newCount: 1, onShowNew }))
    fireEvent.click(screen.getByRole('button', { name: '1 comentário novo' }))
    expect(onShowNew).toHaveBeenCalledTimes(1)
  })

  it('tela "Conversa" com resumo do post, comentários e "Comentar…" fixo', () => {
    H.forest = [node('1', CARLA, NOW - 600)]
    const post = {
      id: POST, authorPub: 'f'.repeat(64), authorAlias: 'Ana Ribeiro', content: '',
      subposts: [{ id: 's', type: 'text', text: 'Pôr do sol do Eixo.', imageUrl: null, order: 0, layout: 'text' }],
      createdAt: NOW, category: null, location: null, client: 'drift-official', contentWarning: null,
      score: 0, spreads: 0, buries: 0,
    }
    render(createElement(ThreadView, { postId: POST, postAuthorPub: post.authorPub, post: post as never, onClose: vi.fn() }))
    expect(screen.getByRole('heading', { name: 'Conversa' })).toBeTruthy()
    expect(screen.getByRole('dialog', { name: 'Conversa' })).toBeTruthy()
    expect(document.body.textContent).toContain('Pôr do sol do Eixo.')
    expect(document.body.textContent).toContain('· Ana Ribeiro')
    expect(screen.getByRole('button', { name: 'Comentar…' })).toBeTruthy()
  })

  it('"Responder" abre a folha "Respondendo a Carla"', async () => {
    H.forest = [node('1', CARLA, NOW - 600)]
    render(createElement(ThreadView, { postId: POST, postAuthorPub: 'f'.repeat(64), onClose: vi.fn() }))
    const responder = await screen.findByRole('button', { name: /responder a Carla Nunes/ })
    await act(async () => {
      fireEvent.click(responder)
    })
    expect(screen.getByRole('heading', { name: /Respondendo a Carla/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Responder' })).toBeTruthy()
  })

  it('a Conversa usa a primitiva de tela cheia (sem overlay manual)', () => {
    const src = readFileSync('src/components/Post/ThreadView.tsx', 'utf8')
    expect(src).toMatch(/<FullPageCard\b/)
    expect(src).not.toMatch(/fixed inset-0/)
  })
})

describe('leva 4 · conversa — contraprova', () => {
  it('sem comentários: estado vazio e nenhum aviso de novos', () => {
    H.forest = []
    render(createElement(ThreadView, { postId: POST, postAuthorPub: 'f'.repeat(64), onClose: vi.fn() }))
    expect(document.querySelector('[data-thread-empty="true"]')).toBeTruthy()
    expect(screen.getByText('Ninguém comentou ainda.')).toBeTruthy()
    expect(document.querySelector('[data-new-comments="true"]')).toBeNull()
  })

  it('só comentários novos e nada para ler: mostra direto, sem aviso', () => {
    const forest = [node('2', DIEGO, NOW + 5)]
    const r = holdBackNew(forest, NOW, new Set())
    expect(r.held).toBe(0)
    expect(r.forest).toBe(forest)
  })

  it('comentário do próprio leitor nunca fica guardado', () => {
    const forest = [node('1', CARLA, NOW - 600), node('2', ME, NOW + 5)]
    const r = holdBackNew(forest, NOW, new Set([ME]))
    expect(r.held).toBe(0)
    expect(r.forest).toHaveLength(2)
  })

  it('aviso com 0 novos não existe', () => {
    render(createElement(ThreadHeader, { total: 2, newCount: 0, onShowNew: vi.fn() }))
    expect(document.querySelector('[data-new-comments="true"]')).toBeNull()
  })

  it('fechar devolve o foco ao botão que abriu', async () => {
    H.forest = [node('1', CARLA, NOW - 600)]
    function Host() {
      const [open, setOpen] = useState(false)
      return createElement(
        'div',
        null,
        createElement('button', { onClick: () => setOpen(true) }, 'Abrir conversa'),
        open && createElement(ThreadView, { postId: POST, postAuthorPub: 'f'.repeat(64), onClose: () => setOpen(false) }),
      )
    }
    render(createElement(Host))
    const opener = screen.getByRole('button', { name: 'Abrir conversa' })
    opener.focus()
    await act(async () => {
      fireEvent.click(opener)
    })
    expect(document.activeElement).not.toBe(opener)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /voltar · fechar Conversa/ }))
    })
    expect(document.activeElement).toBe(opener)
  })
})
