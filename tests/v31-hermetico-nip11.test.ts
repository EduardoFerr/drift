import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setHermeticPublish } from '../src/lib/hermetic'
import { isHermeticPublish as viaNostr } from '../src/lib/nostr'
import { probeRelayReachable, _resetProbeCacheForTests } from '../src/lib/relay-probe'
import { fetchNip11 } from '../src/lib/relay-directory'

/**
 * Modo hermético (`?dev-seed`) não pode tocar relay nenhum — nem pelo
 * pedido HTTP do NIP-11. Achado 2026-12-12: abrir Ajustes pedia o NIP-11
 * a relay.damus.io, nos.lol e relay.primal.net com o modo ligado.
 */
const okFetch = () =>
  vi.fn(async () => new Response('{"name":"x"}', { status: 200, headers: { 'content-type': 'application/nostr+json' } }))

describe('modo hermético · NIP-11', () => {
  beforeEach(() => _resetProbeCacheForTests())
  afterEach(() => {
    setHermeticPublish(false)
    vi.unstubAllGlobals()
  })

  it('a chave é a mesma vista por nostr.ts', () => {
    setHermeticPublish(true)
    expect(viaNostr()).toBe(true)
    setHermeticPublish(false)
    expect(viaNostr()).toBe(false)
  })

  it('prova: ligado, a sonda não faz pedido', async () => {
    setHermeticPublish(true)
    const f = okFetch()
    const r = await probeRelayReachable('wss://relay.damus.io', 3000, Date.now, f as unknown as typeof fetch)
    expect(f).not.toHaveBeenCalled()
    expect(r.reachable).toBe(false)
  })

  it('contraprova: desligado, a sonda faz o pedido', async () => {
    const f = okFetch()
    const r = await probeRelayReachable('wss://relay.damus.io', 3000, Date.now, f as unknown as typeof fetch)
    expect(f).toHaveBeenCalledTimes(1)
    expect(r.reachable).toBe(true)
  })

  it('prova: ligado, o diretório não busca NIP-11', async () => {
    setHermeticPublish(true)
    const f = okFetch()
    vi.stubGlobal('fetch', f)
    const r = await fetchNip11('wss://nos.lol')
    expect(f).not.toHaveBeenCalled()
    expect(r.ok).toBe(false)
  })

  it('contraprova: desligado, o diretório busca NIP-11', async () => {
    const f = okFetch()
    vi.stubGlobal('fetch', f)
    const r = await fetchNip11('wss://nos.lol')
    expect(f).toHaveBeenCalledTimes(1)
    expect(r.ok).toBe(true)
  })
})
