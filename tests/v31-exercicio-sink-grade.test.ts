// @vitest-environment jsdom
/**
 * Bug B5 (exercício em produção, v3.1): post aberto pela grade de um perfil
 * entra por cima do feed (`deepLinkedPost`) e não está em `posts`. Sink nele:
 * o evento saía, mas o botão não ficava "Sink dado", o post ficava na tela;
 * Drift: "Drift dado" voltava a "Drift".
 *
 * Causa: `myActions` só era montado a partir de `posts`; e o Sink só tirava
 * o post da lista (`sessionBuriedIds`), não do post aberto por cima.
 *
 * PROVA: com o post por cima fora da lista, a janela de Desfazer mostra o
 * aviso, o botão fica "Sink dado"/"Drift dado" durante e DEPOIS da
 * confirmação, e o Sink tira o post de cima (volta ao feed).
 * CONTRA-PROVA: Desfazer não marca nada; Drift não tira o post da tela;
 * Sink num post da lista não mexe no post aberto por cima de outro.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react'
import { createElement, useRef, useState } from 'react'
import { readFileSync } from 'node:fs'
import type { Post } from '../src/types/drift'
import {
  dropSunkOverlay,
  myActionIds,
  useMyActions,
  type MyAction,
} from '../src/components/Feed/useMyActions'
import { createDeferredAction, type DeferredKind, type PendingDeferred } from '../src/lib/deferred-action'
import { UndoToast } from '../src/components/Feed/UndoToast'

const post = (id: string): Post => ({ id: id.repeat(64), authorPub: 'c'.repeat(64) }) as unknown as Post
const FEED = [post('1'), post('2')]
const GRID = post('9') // aberto pela grade do perfil — fora da lista
const NPUB = 'a'.repeat(64)

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

/** "Banco local": o que publishOwnAction grava via onNostrEvent. */
function fakeDb() {
  const rows = new Map<string, MyAction>()
  return { rows, lookup: vi.fn(async (id: string) => rows.get(id) ?? null) }
}

/**
 * Mesmo arranjo do App: pending/pendingDeferred/myActions decidem o botão
 * (rótulos do PostViewer), UndoToast real, deferred-action real; a
 * confirmação faz o que handleSpread/handleBury fazem no sucesso.
 */
function Harness({ db }: { db: ReturnType<typeof fakeDb> }) {
  const [overlay, setOverlay] = useState<Post | null>(GRID)
  const [pendingDeferred, setPendingDeferred] = useState<PendingDeferred | null>(null)
  const [myActions, mark] = useMyActions(FEED, overlay, NPUB, db.lookup)
  const runRef = useRef<(k: DeferredKind, id: string) => void>(() => {})
  runRef.current = (kind, id) => {
    db.rows.set(id, kind) // publicado e gravado localmente
    if (kind === 'bury') setOverlay((cur) => dropSunkOverlay(cur, id))
    mark(id, kind)
  }
  const deferred = useRef(
    createDeferredAction({ run: (k, id) => runRef.current(k, id), onChange: setPendingDeferred }),
  ).current
  const current = overlay ?? FEED[0]!
  const my = pendingDeferred?.postId === current.id ? pendingDeferred.kind : (myActions[current.id] ?? null)
  return createElement(
    'div',
    null,
    createElement('p', { 'data-testid': 'current' }, current.id.slice(0, 1)),
    createElement('button', { onClick: () => deferred.schedule('spread', current.id) }, my === 'spread' ? 'Drift dado' : 'Drift'),
    createElement('button', { onClick: () => deferred.schedule('bury', current.id) }, my === 'bury' ? 'Sink dado' : 'Sink'),
    createElement(UndoToast, { pending: pendingDeferred, onUndo: () => deferred.undo() }),
  )
}

describe('B5 · Sink/Drift no post aberto pela grade do perfil', () => {
  it('PROVA: o post por cima entra na consulta de "minha ação"', async () => {
    expect(myActionIds(FEED, GRID)).toEqual([FEED[0]!.id, FEED[1]!.id, GRID.id])
    expect(myActionIds(FEED, FEED[1]!)).toHaveLength(2)
    const db = fakeDb()
    db.rows.set(GRID.id, 'bury')
    const { result } = renderHook(() => useMyActions(FEED, GRID, NPUB, db.lookup))
    await waitFor(() => expect(result.current[0][GRID.id]).toBe('bury'))
  })

  it('PROVA: Sink → aviso com Desfazer, "Sink dado" e, confirmado, o post sai', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const db = fakeDb()
    render(createElement(Harness, { db }))
    expect(screen.getByTestId('current').textContent).toBe('9')
    act(() => screen.getByRole('button', { name: 'Sink' }).click())
    expect(screen.getByTestId('undo-toast').textContent).toMatch(/Sink sai em/)
    expect(screen.getByRole('button', { name: 'Sink dado' })).toBeTruthy()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000)
    })
    expect(screen.queryByTestId('undo-toast')).toBeNull()
    // Saiu da tela: volta ao card do feed (como no feed normal).
    expect(screen.getByTestId('current').textContent).toBe('1')
    expect(db.rows.get(GRID.id)).toBe('bury')
  })

  it('PROVA: Drift → "Drift dado" continua depois da confirmação (não volta a "Drift")', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const db = fakeDb()
    render(createElement(Harness, { db }))
    act(() => screen.getByRole('button', { name: 'Drift' }).click())
    expect(screen.getByTestId('undo-toast').textContent).toMatch(/Drift sai em/)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000)
    })
    // CONTRA-PROVA: Drift não tira o post da tela.
    expect(screen.getByTestId('current').textContent).toBe('9')
    expect(screen.getByRole('button', { name: 'Drift dado' })).toBeTruthy()
    // E segue "dado" depois de nova consulta ao banco.
    await waitFor(() => expect(db.lookup).toHaveBeenCalledWith(GRID.id, NPUB))
    expect(screen.getByRole('button', { name: 'Drift dado' })).toBeTruthy()
  })

  it('CONTRA-PROVA: Desfazer não publica nem marca; o post fica', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const db = fakeDb()
    render(createElement(Harness, { db }))
    act(() => screen.getByRole('button', { name: 'Sink' }).click())
    act(() => screen.getByRole('button', { name: 'Desfazer' }).click())
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000)
    })
    expect(db.rows.size).toBe(0)
    expect(screen.getByTestId('current').textContent).toBe('9')
    expect(screen.getByRole('button', { name: 'Sink' })).toBeTruthy()
  })

  it('CONTRA-PROVA: Sink em outro post não tira o post aberto por cima', () => {
    expect(dropSunkOverlay(GRID, FEED[0]!.id)).toBe(GRID)
    expect(dropSunkOverlay(GRID, GRID.id)).toBeNull()
    expect(dropSunkOverlay(null, GRID.id)).toBeNull()
  })

  it('o App usa o mapa com o post por cima e marca/limpa na confirmação', () => {
    const app = readFileSync('src/App.tsx', 'utf8')
    expect(app).toMatch(/useMyActions\(posts, deepLinkedPost,/)
    const spread = app.slice(app.indexOf('async function handleSpread'), app.indexOf('async function handleBury'))
    expect(spread.indexOf('await spreadPost(')).toBeLessThan(spread.indexOf("markMyAction(post.id, 'spread')"))
    const bury = app.slice(app.indexOf('async function handleBury'), app.indexOf('deferredRunRef.current ='))
    expect(bury).toMatch(/setDeepLinkedPost\(\(cur\) => dropSunkOverlay\(cur, post\.id\)\)/)
    expect(bury.indexOf('await buryPost(')).toBeLessThan(bury.indexOf("markMyAction(post.id, 'bury')"))
  })
})
