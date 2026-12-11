// @vitest-environment jsdom
/**
 * Revisão do PR #16 (2026-12-10).
 *
 * A1 — PROVA: com relay aceitando, Drift e Sink saem e entram no banco local
 * pela porta canônica. CONTRA-PROVA: sem rede, relay recusando ou sem
 * resposta no prazo, `spreadPost`/`buryPost` falham com `PublishFailedError`
 * (o App põe o evento assinado na fila e avisa) e NADA é gravado como se
 * tivesse saído. Antes o resultado era ignorado e a tela dizia "Drift enviado".
 * B2/B3: Lente arredonda valor antigo; chip diz "Sem permissão".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'

const h = vi.hoisted(() => ({
  publish: vi.fn(),
  local: vi.fn(async () => {}),
}))

vi.mock('../src/lib/nostr', () => ({
  signDriftEvent: vi.fn(async (input: { kind: number; tags: string[][]; content: string }) => ({
    id: '1'.repeat(64),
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
vi.mock('../src/lib/outbox', () => ({ flushOutbox: async () => ({ sent: 0, pending: 0 }) }))
vi.mock('../src/lib/events', () => ({ onNostrEvent: (...a: unknown[]) => h.local(...a) }))

import { spreadPost, buryPost, PublishFailedError } from '../src/lib/protocol'
import { queuedNoticeText } from '../src/components/Outbox/QueuedNotice'
import { locationChipText } from '../src/components/Map/MapScreen'

const P = { postId: 'b'.repeat(64), authorPub: 'c'.repeat(64) }
const setOnline = (v: boolean) => Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => v })
const OK = { ok: 1, failed: 0, perRelay: [{ url: 'wss://r', ok: true }] }
const NO = { ok: 0, failed: 1, perRelay: [{ url: 'wss://r', ok: false, error: 'blocked' }] }

beforeEach(() => {
  h.publish.mockReset()
  h.local.mockClear()
  setOnline(true)
})
afterEach(() => vi.useRealTimers())

describe('A1 · Drift e Sink com a regra do post', () => {
  it('PROVA: relay aceita → Drift sai e entra no banco local', async () => {
    h.publish.mockResolvedValue(OK)
    const ev = await spreadPost(P)
    expect(ev.kind).toBe(9079)
    expect(h.local).toHaveBeenCalledWith(ev)
  })
  it('PROVA: relay aceita → Sink sai e entra no banco local', async () => {
    h.publish.mockResolvedValue(OK)
    const ev = await buryPost({ postId: P.postId })
    expect(ev.kind).toBe(9080)
    expect(h.local).toHaveBeenCalledWith(ev)
  })
  it('CONTRA-PROVA: sem rede → falha na hora (offline), sem tocar relays nem gravar', async () => {
    setOnline(false)
    const err = await spreadPost(P).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(PublishFailedError)
    expect((err as PublishFailedError).reason).toBe('offline')
    expect((err as PublishFailedError).event.kind).toBe(9079)
    expect(h.publish).not.toHaveBeenCalled()
    expect(h.local).not.toHaveBeenCalled()
  })
  it('CONTRA-PROVA: nenhum relay aceitou → falha (rejected), sem gravar', async () => {
    h.publish.mockResolvedValue(NO)
    const err = await spreadPost(P).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(PublishFailedError)
    expect((err as PublishFailedError).reason).toBeUndefined()
    expect(h.local).not.toHaveBeenCalled()
  })
  it('CONTRA-PROVA: Sink sem rede também falha (o App põe na fila)', async () => {
    setOnline(false)
    expect(await buryPost({ postId: P.postId }).catch((e: unknown) => e)).toBeInstanceOf(PublishFailedError)
  })
  it('CONTRA-PROVA: relay mudo → timeout no prazo', async () => {
    vi.useFakeTimers()
    h.publish.mockReturnValue(new Promise(() => {}))
    const p = spreadPost(P).catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(8_100)
    const err = await p
    expect((err as PublishFailedError).reason).toBe('timeout')
    expect(h.local).not.toHaveBeenCalled()
  })
  it('o App só diz "Drift enviado" depois de spreadPost resolver; falha vai para a fila', () => {
    const app = readFileSync('src/App.tsx', 'utf8')
    const body = app.slice(app.indexOf('async function handleSpread'), app.indexOf('async function handleBury'))
    expect(body.indexOf('await spreadPost(')).toBeLessThan(body.indexOf('setDriftSent('))
    const catchPart = body.slice(body.indexOf('} catch (err)'))
    expect(catchPart).toMatch(/enqueue\(err\.event/)
    expect(catchPart).not.toMatch(/setDriftSent\(\{/)
  })
  it('aviso da fila fala de Drift quando é Drift', () => {
    expect(queuedNoticeText('offline', 'drift')).toMatch(/O Drift ficou na fila de reenvio/)
    expect(queuedNoticeText('offline')).toMatch(/O post ficou na fila/)
  })
})

describe('B3 · chip do local', () => {
  it('PROVA: permissão negada com local ligado → "Sem permissão"', () => {
    expect(locationChipText('city', true)).toBe('Seu local: Sem permissão')
  })
  it('CONTRA-PROVA: sem negação, mostra a escolha; desligado continua "Desligado"', () => {
    expect(locationChipText('city', false)).toBe('Seu local: Cidade')
    expect(locationChipText('off', true)).toBe('Seu local: Desligado')
  })
})
