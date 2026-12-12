import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Modo fechado (`?dev-seed`): nada sai da máquina. Revisão do PR #25
 * (2026-12-12) achou saídas que ignoravam o modo — pool de relays (leitura,
 * `get`, rebroadcast), teste de saúde, upload de foto com NIP-98 assinado e
 * o status em Ajustes dizendo "Nenhum relay respondeu". Cada caso tem prova
 * (modo ligado: nada sai) e contraprova (modo desligado: sai como antes).
 */

const { execMock, publishMock, recordErr } = vi.hoisted(() => ({
  execMock: vi.fn(),
  publishMock: vi.fn(),
  recordErr: vi.fn(),
}))

vi.mock('../src/lib/db', () => ({ db: { exec: execMock, run: vi.fn(), get: vi.fn() } }))
vi.mock('../src/lib/relays', () => ({
  activeRelays: () => ['wss://relay.test'],
  activeReadRelays: () => ['wss://relay.test'],
  activeWriteRelays: () => ['wss://relay.test'],
  recordRelayError: recordErr,
  recordRelayOk: vi.fn(),
  useRelaysStore: { getState: () => ({ list: [] }) },
}))
vi.mock('../src/lib/relay-health', () => ({ getHealth: () => undefined, isDemoted: () => false }))
vi.mock('../src/lib/identity', () => ({
  getOrCreateIdentity: async () => ({ nsec: '1'.repeat(64), npub: 'a'.repeat(64) }),
  nsecHexToBytes: (h: string) => Uint8Array.from(h.match(/../g)!.map((b) => parseInt(b, 16))),
}))
vi.mock('../src/lib/prefs', () => ({ getPrefs: () => ({}) }))

import { setHermeticPublish } from '../src/lib/hermetic'
import { pool, wssTransport } from '../src/lib/transport/wss'
import { rebroadcastToRelay } from '../src/lib/rebroadcast'
import { uploadImage, HERMETIC_UPLOAD_PATH } from '../src/lib/upload'
import { relayStatusShort, relayStatusSummary } from '../src/lib/relay-status'

const ok = () =>
  vi.fn(async () => new Response(JSON.stringify({ status: 'success', data: [{ url: 'https://img.test/a.jpg' }] }), { status: 200, headers: { 'content-type': 'application/json' } }))
const png = () => new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' })

beforeEach(() => {
  execMock.mockReset().mockResolvedValue([{ raw: JSON.stringify({ id: 'e1', pubkey: 'a'.repeat(64), kind: 9078, created_at: 1, tags: [], content: '', sig: 's' }) }])
  publishMock.mockReset()
  recordErr.mockReset()
})
afterEach(() => {
  setHermeticPublish(false)
  vi.unstubAllGlobals()
})

describe('modo fechado · pool de relays', () => {
  it('prova: ligado, o pool recusa conexão para ler e publicar', () => {
    setHermeticPublish(true)
    expect(pool.allowConnectingToRelay?.('wss://relay.test', ['read', []])).toBe(false)
    expect(pool.allowConnectingToRelay?.('wss://relay.test', ['write', {} as never])).toBe(false)
  })
  it('contraprova: desligado, o pool conecta', () => {
    expect(pool.allowConnectingToRelay?.('wss://relay.test', ['read', []])).toBe(true)
  })
  it('prova: ligado, `pool.publish` falha sem abrir conexão', async () => {
    setHermeticPublish(true)
    const ws = vi.fn()
    vi.stubGlobal('WebSocket', ws)
    const [p] = pool.publish(['wss://relay.test'], { id: 'x' } as never)
    await expect(p).rejects.toMatch(/allowConnectingToRelay/)
    expect(ws).not.toHaveBeenCalled()
  })
})

describe('modo fechado · teste de saúde', () => {
  it('prova: ligado, não testa e não grava falha', async () => {
    setHermeticPublish(true)
    const f = vi.fn()
    vi.stubGlobal('fetch', f)
    const r = await wssTransport.health!(1000)
    expect(r).toEqual([{ url: 'wss://relay.test', ok: false, latencyMs: null }])
    expect(f).not.toHaveBeenCalled()
    expect(recordErr).not.toHaveBeenCalled()
  })
  it('contraprova: desligado, a sonda roda (e grava a falha)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline') }))
    await wssTransport.health!(1000)
    expect(recordErr).toHaveBeenCalled()
  })
})

describe('modo fechado · rebroadcast', () => {
  it('prova: ligado, nem lê os eventos', async () => {
    setHermeticPublish(true)
    expect(await rebroadcastToRelay('wss://relay.test', 'a'.repeat(64))).toEqual({ sent: 0, failed: 0, durationMs: 0 })
    expect(execMock).not.toHaveBeenCalled()
  })
  it('contraprova: desligado, lê os eventos para republicar', async () => {
    vi.spyOn(pool, 'publish').mockReturnValue([Promise.resolve('ok')])
    await rebroadcastToRelay('wss://relay.test', 'a'.repeat(64))
    expect(execMock).toHaveBeenCalled()
  })
})

describe('modo fechado · upload de foto', () => {
  it('prova: ligado, vai para a própria origem e sem NIP-98', async () => {
    setHermeticPublish(true)
    const f = ok()
    vi.stubGlobal('fetch', f)
    await uploadImage(png())
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(HERMETIC_UPLOAD_PATH)
    expect(url.startsWith('/')).toBe(true)
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined()
  })
  it('contraprova: desligado, vai para o nostr.build com NIP-98', async () => {
    const f = ok()
    vi.stubGlobal('fetch', f)
    await uploadImage(png())
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://nostr.build/api/v2/upload/files')
    expect((init.headers as Record<string, string>).Authorization).toMatch(/^Nostr /)
  })
})

describe('modo fechado · status em Ajustes', () => {
  const s = { total: 3, responding: 0, checking: 0 }
  it('prova: ligado, diz "modo fechado" em vez de "Nenhum relay respondeu"', () => {
    setHermeticPublish(true)
    expect(relayStatusShort(s)).toBe('3 relays · modo fechado')
    expect(relayStatusSummary(s).title).toBe('Modo fechado (testes)')
  })
  it('contraprova: desligado, mostra a falha', () => {
    expect(relayStatusSummary(s).title).toBe('Nenhum relay respondeu')
  })
})
