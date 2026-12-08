/**
 * De-para v3.1 — "Nomes de autor (kind 0)".
 * Prova: autor visto num evento Drift gera REQ kind 0 e o evento recebido
 * vai para a ingestão. Contraprova: autor já conhecido, repetido ou com
 * pubkey inválida não gera REQ; evento de outro autor/kind é descartado.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createProfileFetcher, BATCH_MS, CHUNK } from '../src/lib/profile-fetch'
import type { SignedEvent } from '../src/types/nostr'

const pk = (n: number) => n.toString(16).padStart(64, '0')
const ev = (pubkey: string, kind = 0): SignedEvent =>
  ({ id: 'x' + pubkey.slice(-6) + kind, pubkey, kind, created_at: 1, tags: [], content: '{"name":"Iara"}', sig: 's' }) as SignedEvent

describe('profile-fetch — kind 0 dos autores do feed', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  function setup(known: string[] = []) {
    const subs: { filter: Record<string, unknown>; onevent: (e: SignedEvent) => void }[] = []
    const ingested: SignedEvent[] = []
    const f = createProfileFetcher({
      subscribe: (filter, h) => {
        subs.push({ filter: filter as Record<string, unknown>, onevent: h.onevent })
        return () => {}
      },
      ingest: (e) => ingested.push(e),
      known: async (pubs) => new Set(pubs.filter((p) => known.includes(p))),
    })
    return { f, subs, ingested }
  }

  it('prova: autor novo vira REQ {kinds:[0], authors} e o evento é ingerido', async () => {
    const { f, subs, ingested } = setup()
    f.note(pk(1))
    f.note(pk(2))
    await vi.advanceTimersByTimeAsync(BATCH_MS + 1)
    expect(subs).toHaveLength(1)
    expect(subs[0].filter.kinds).toEqual([0])
    expect(subs[0].filter.authors).toEqual([pk(1), pk(2)])
    subs[0].onevent(ev(pk(1)))
    expect(ingested.map((e) => e.pubkey)).toEqual([pk(1)])
  })

  it('prova: mais de CHUNK autores são divididos em lotes', async () => {
    const { f, subs } = setup()
    for (let i = 1; i <= CHUNK + 5; i++) f.note(pk(i))
    await vi.advanceTimersByTimeAsync(BATCH_MS + 1)
    expect(subs.map((s) => (s.filter.authors as string[]).length)).toEqual([CHUNK, 5])
  })

  it('contraprova: autor já com metadata local não gera REQ', async () => {
    const { f, subs } = setup([pk(1)])
    f.note(pk(1))
    await vi.advanceTimersByTimeAsync(BATCH_MS + 1)
    expect(subs).toHaveLength(0)
  })

  it('contraprova: o mesmo autor não é pedido duas vezes na sessão', async () => {
    const { f, subs } = setup()
    f.note(pk(3))
    await vi.advanceTimersByTimeAsync(BATCH_MS + 1)
    f.note(pk(3))
    await vi.advanceTimersByTimeAsync(BATCH_MS + 1)
    expect(subs).toHaveLength(1)
  })

  it('contraprova: pubkey inválida é ignorada', async () => {
    const { f, subs } = setup()
    f.note('npub1xyz')
    f.note('')
    await vi.advanceTimersByTimeAsync(BATCH_MS + 1)
    expect(subs).toHaveLength(0)
  })

  it('contraprova: evento de outro autor ou outro kind não é ingerido', async () => {
    const { f, subs, ingested } = setup()
    f.note(pk(4))
    await vi.advanceTimersByTimeAsync(BATCH_MS + 1)
    subs[0].onevent(ev(pk(9)))
    subs[0].onevent(ev(pk(4), 9078))
    expect(ingested).toHaveLength(0)
  })
})
