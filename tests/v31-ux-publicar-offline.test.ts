// @vitest-environment jsdom
/**
 * UX v3.1 · item 2 — publicar offline.
 *
 * PROVA: sem rede, `createPost` nem tenta os relays e falha na hora com
 * reason 'offline' (o App põe na fila); online, a espera total tem prazo
 * (PUBLISH_DEADLINE_MS ≈ 8 s) e, se um relay aceitar depois, a fila
 * reenvia na hora. O aviso é discreto (role=status), some sozinho e tem
 * "Ver fila".
 * CONTRAPROVA: o App não abre mais o modal "Post na fila"; com rede e
 * relay respondendo rápido, nada muda.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'

const h = vi.hoisted(() => ({
  publish: vi.fn(),
  flush: vi.fn(async () => ({ sent: 1, pending: 0 })),
}))

vi.mock('../src/lib/nostr', () => ({
  signDriftEvent: vi.fn(async (input: { kind: number; tags: string[][]; content: string }) => ({
    id: '0'.repeat(64),
    pubkey: 'a'.repeat(64),
    created_at: 1714000000,
    kind: input.kind,
    tags: input.tags,
    content: input.content,
    sig: 'f'.repeat(128),
  })),
  publishToRelays: (...a: unknown[]) => h.publish(...a),
  isHermeticPublish: () => false,
}))
vi.mock('../src/lib/outbox', () => ({ flushOutbox: (id?: string) => h.flush(id) }))
vi.mock('../src/lib/events', () => ({ onNostrEvent: async () => {} }))

import { createPost, PublishFailedError, PUBLISH_DEADLINE_MS } from '../src/lib/protocol'
import { QueuedNotice, QUEUED_NOTICE_MS } from '../src/components/Outbox/QueuedNotice'

const input = { subposts: [{ type: 'text' as const, text: 'oi' }] }
const setOnline = (v: boolean) => Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => v })

beforeEach(() => {
  h.publish.mockReset()
  h.flush.mockClear()
  setOnline(true)
})
afterEach(() => {
  vi.useRealTimers()
  cleanup()
})

describe('createPost offline e com prazo', () => {
  it('PROVA: sem rede → falha na hora com reason offline, sem tocar nos relays', async () => {
    setOnline(false)
    const err = await createPost(input as never).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(PublishFailedError)
    expect((err as PublishFailedError).reason).toBe('offline')
    expect((err as PublishFailedError).event.kind).toBe(9078)
    expect(h.publish).not.toHaveBeenCalled()
  })

  it('PROVA: online, relay que não responde → cai na fila no prazo (~8 s), não antes', async () => {
    expect(PUBLISH_DEADLINE_MS).toBeGreaterThanOrEqual(6_000)
    expect(PUBLISH_DEADLINE_MS).toBeLessThanOrEqual(8_000)
    vi.useFakeTimers()
    let resolveLate!: (r: unknown) => void
    h.publish.mockReturnValue(new Promise((r) => (resolveLate = r)))
    let settled: unknown = 'pendente'
    const p = createPost(input as never).then(
      () => 'ok',
      (e: unknown) => e,
    )
    void p.then((v) => (settled = v))
    await vi.advanceTimersByTimeAsync(PUBLISH_DEADLINE_MS - 100)
    expect(settled).toBe('pendente')
    await vi.advanceTimersByTimeAsync(200)
    expect(settled).toBeInstanceOf(PublishFailedError)
    expect((settled as PublishFailedError).reason).toBe('timeout')

    // Um relay aceita depois do prazo: a fila reenvia esse post na hora.
    resolveLate({ ok: 1, failed: 0, perRelay: [{ url: 'wss://a', ok: true }] })
    await vi.runAllTimersAsync()
    expect(h.flush).toHaveBeenCalledWith('0'.repeat(64))
  })

  it('CONTRAPROVA: online e relay rápido → publica normal, sem fila', async () => {
    h.publish.mockResolvedValue({ ok: 1, failed: 0, perRelay: [{ url: 'wss://a', ok: true }] })
    await expect(createPost(input as never)).resolves.toMatchObject({ kind: 9078 })
    expect(h.flush).not.toHaveBeenCalled()
  })
})

describe('aviso da fila', () => {
  it('PROVA: role=status, texto do offline, "Ver fila" abre a fila; some sozinho', () => {
    vi.useFakeTimers()
    const onOpenQueue = vi.fn()
    const onDone = vi.fn()
    render(createElement(QueuedNotice, { reason: 'offline', onOpenQueue, onDone }))
    const status = screen.getByRole('status')
    expect(status.textContent).toContain('Sem conexão. O post sai sozinho quando a rede voltar.')
    expect(screen.queryByRole('dialog')).toBeNull()
    act(() => {
      vi.advanceTimersByTime(QUEUED_NOTICE_MS)
    })
    expect(onDone).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Ver fila' }))
    expect(onOpenQueue).toHaveBeenCalledTimes(1)
  })

  it('CONTRAPROVA: o App não abre mais o modal "Post na fila"', () => {
    const app = readFileSync('src/App.tsx', 'utf8')
    expect(app).not.toMatch(/title:\s*'Post na fila'/)
    expect(app).toMatch(/<QueuedNotice /)
  })
})
