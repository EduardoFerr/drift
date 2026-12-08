/**
 * De-para v3.1 — F25–F26 (Drift e Sink com Desfazer) e F113–F114
 * (teclado). Prova e contraprova das regras puras; o botão e o gesto
 * têm teste de componente em drift-sink-viewer.test.tsx.
 */
import { describe, it, expect, vi } from 'vitest'
import { createDeferredAction, UNDO_WINDOW_MS } from '../src/lib/deferred-action'
import { decideShortcut, type ShortcutContext } from '../src/lib/drift-shortcuts'
import { retreatCursor } from '../src/lib/feed-cursor'

function setup() {
  vi.useFakeTimers()
  const runs: string[] = []
  const changes: (string | null)[] = []
  const d = createDeferredAction({
    run: (k, id) => runs.push(`${k}:${id}`),
    onChange: (p) => changes.push(p ? `${p.kind}:${p.postId}` : null),
  })
  return { d, runs, changes }
}

describe('Drift/Sink com Desfazer — prova', () => {
  it('Drift agenda e só assina depois de 5 s', () => {
    const { d, runs } = setup()
    d.schedule('spread', 'a')
    vi.advanceTimersByTime(UNDO_WINDOW_MS - 1)
    expect(runs).toEqual([])
    vi.advanceTimersByTime(1)
    expect(runs).toEqual(['spread:a'])
    vi.useRealTimers()
  })

  it('Sink segue a mesma janela', () => {
    const { d, runs, changes } = setup()
    d.schedule('bury', 'b')
    expect(changes).toEqual(['bury:b'])
    vi.advanceTimersByTime(UNDO_WINDOW_MS)
    expect(runs).toEqual(['bury:b'])
    expect(changes.at(-1)).toBeNull()
    vi.useRealTimers()
  })

  it('nova ação confirma a anterior na hora, sem perder o pedido', () => {
    const { d, runs } = setup()
    d.schedule('spread', 'a')
    d.schedule('spread', 'b')
    expect(runs).toEqual(['spread:a'])
    vi.advanceTimersByTime(UNDO_WINDOW_MS)
    expect(runs).toEqual(['spread:a', 'spread:b'])
    vi.useRealTimers()
  })

  it('página escondida (flush) confirma a pendente', () => {
    const { d, runs } = setup()
    d.schedule('spread', 'a')
    d.flush()
    expect(runs).toEqual(['spread:a'])
    vi.useRealTimers()
  })
})

describe('Drift/Sink com Desfazer — contraprova', () => {
  it('Desfazer em 5 s não publica nada', () => {
    const { d, runs } = setup()
    d.schedule('spread', 'a')
    vi.advanceTimersByTime(4000)
    expect(d.undo()).toBe(true)
    vi.advanceTimersByTime(UNDO_WINDOW_MS * 2)
    expect(runs).toEqual([])
    vi.useRealTimers()
  })

  it('Desfazer sem nada pendente não faz nada', () => {
    const { d, runs } = setup()
    expect(d.undo()).toBe(false)
    expect(runs).toEqual([])
    vi.useRealTimers()
  })
})

const ctx = (over: Partial<ShortcutContext> = {}): ShortcutContext => ({
  enabled: true,
  inTextField: false,
  layerOpen: false,
  confirm: null,
  ...over,
})

describe('Teclado D/S + Enter — prova', () => {
  it('D pergunta e Enter confirma o drift', () => {
    expect(decideShortcut('d', ctx())).toEqual({ type: 'ask', kind: 'spread' })
    expect(decideShortcut('Enter', ctx({ confirm: 'spread' }))).toEqual({ type: 'commit', kind: 'spread' })
  })
  it('S pergunta e Enter confirma o sink', () => {
    expect(decideShortcut('S', ctx())).toEqual({ type: 'ask', kind: 'bury' })
    expect(decideShortcut('Enter', ctx({ confirm: 'bury' }))).toEqual({ type: 'commit', kind: 'bury' })
  })
  it('Esc cancela a pergunta', () => {
    expect(decideShortcut('Escape', ctx({ confirm: 'spread' }))).toEqual({ type: 'cancel' })
  })
})

describe('Teclado D/S + Enter — contraprova', () => {
  it('D sozinho nunca grava', () => {
    expect(decideShortcut('d', ctx()).type).toBe('ask')
    expect(decideShortcut('Enter', ctx()).type).toBe('none')
  })
  it('outra tecla com a pergunta aberta só fecha, não grava', () => {
    expect(decideShortcut('x', ctx({ confirm: 'spread' }))).toEqual({ type: 'cancel' })
  })
  it('ignorado em campo de texto, com folha aberta e com atalhos desligados', () => {
    expect(decideShortcut('d', ctx({ inTextField: true })).type).toBe('none')
    expect(decideShortcut('d', ctx({ layerOpen: true })).type).toBe('none')
    expect(decideShortcut('d', ctx({ enabled: false })).type).toBe('none')
    expect(decideShortcut('Enter', ctx({ enabled: false, confirm: 'spread' })).type).toBe('none')
  })
  it('Ctrl/Cmd+D (favorito do navegador) não é atalho', () => {
    expect(decideShortcut('d', ctx(), { meta: true }).type).toBe('none')
    expect(decideShortcut('d', ctx(), { ctrl: true }).type).toBe('none')
  })
})

describe('Arrastar ↓ volta um post (retreatCursor)', () => {
  const posts = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
  it('prova: volta para o anterior', () => {
    expect(retreatCursor({ postId: 'c', atEnd: false }, posts, 2)).toEqual({ postId: 'b', atEnd: false })
  })
  it('contraprova: no primeiro post fica no primeiro; no fim volta ao último visto', () => {
    expect(retreatCursor({ postId: 'a', atEnd: false }, posts, 0)).toEqual({ postId: 'a', atEnd: false })
    expect(retreatCursor({ postId: 'c', atEnd: true }, posts, 2)).toEqual({ postId: 'c', atEnd: false })
  })
})
