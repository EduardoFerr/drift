/**
 * QA-Infra — transporte WSS contra relays LOCAIS reais (sem rede pública).
 *
 * Arquivo de teste da sessão QA-Infra (Docs/qa/qa-infra.md). Exercita o
 * `wssTransport` de produção (`src/lib/transport/wss.ts`) com o
 * `SimplePool` real do nostr-tools 2.23.3 falando TCP com relays em
 * memória (`e2e/qa-infra-relay.ts`). Só `relays.ts` e `relay-probe.ts`
 * são substituídos (a lista de relays vira uma variável do teste).
 *
 * Convenção:
 *  - `it(...)`        → PROVA / CONTRAPROVA que vale hoje.
 *  - `it.fails(...)`  → comportamento CORRETO esperado que HOJE NÃO acontece
 *                       (bug confirmado). Quando o bug for corrigido, o
 *                       `it.fails` passa a falhar — troque por `it`.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { finalizeEvent, generateSecretKey } from 'nostr-tools/pure'
import { SimplePool } from 'nostr-tools/pool'
import {
  createRelayCore,
  deadRelayUrl,
  startWsRelay,
  type RelayCore,
  type WsRelay,
} from '../e2e/qa-infra-relay'

// ─── Mocks mínimos: só a fonte da lista de relays ───────────────────
const state = vi.hoisted(() => ({
  write: [] as string[],
  read: [] as string[],
  okCalls: [] as string[],
  errCalls: [] as string[],
}))

vi.mock('../src/lib/relays', () => ({
  activeWriteRelays: () => state.write,
  activeReadRelays: () => state.read,
  activeRelays: () => [...new Set([...state.read, ...state.write])],
  recordRelayOk: async (url: string) => {
    state.okCalls.push(url)
  },
  recordRelayError: async (url: string) => {
    state.errCalls.push(url)
  },
}))
vi.mock('../src/lib/relay-probe', () => ({
  probeRelayReachable: async () => ({ reachable: true }),
}))

const { wssTransport, pool } = await import('../src/lib/transport/wss')

// ─── Fixtures ───────────────────────────────────────────────────────
const sk = generateSecretKey()
function makePost(text: string) {
  return finalizeEvent(
    {
      kind: 9078,
      created_at: Math.floor(Date.now() / 1000),
      tags: [],
      content: JSON.stringify({ subposts: [{ text }] }),
    },
    sk,
  )
}

let honestA: WsRelay
let honestB: WsRelay
let rejecter: WsRelay
let silent: WsRelay
let liar: WsRelay
let dead: string
const unhandled: unknown[] = []
const onUnhandled = (r: unknown) => unhandled.push(r)

beforeAll(async () => {
  honestA = await startWsRelay(createRelayCore('honestA', 'honest'))
  honestB = await startWsRelay(createRelayCore('honestB', 'honest'))
  rejecter = await startWsRelay(createRelayCore('rejecter', 'reject'))
  silent = await startWsRelay(createRelayCore('silent', 'silent'))
  liar = await startWsRelay(createRelayCore('liar', 'liar'))
  dead = await deadRelayUrl()
  process.on('unhandledRejection', onUnhandled)
})

afterAll(async () => {
  process.off('unhandledRejection', onUnhandled)
  pool.destroy()
  await Promise.all([honestA, honestB, rejecter, silent, liar].map((r) => r.close()))
})

beforeEach(() => {
  state.okCalls.length = 0
  state.errCalls.length = 0
  unhandled.length = 0
})

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const norm = (u: string) => u.replace(/\/$/, '') + '/'

// ─── 1. Publicação em múltiplos relays ──────────────────────────────
describe('publish multi-relay', () => {
  it('PROVA: 2 relays honestos recebem e guardam o evento; ok=2', async () => {
    state.write = [honestA.url, honestB.url]
    const ev = makePost('prova multi-relay')
    const res = await wssTransport.publish(ev)
    expect(res.ok).toBe(2)
    await wait(300)
    expect(honestA.core.store.has(ev.id)).toBe(true)
    expect(honestB.core.store.has(ev.id)).toBe(true)
  })

  it('PROVA (INF-1 corrigido): relay que REJEITA, MUDO e FORA DO AR contam em failed; só o honesto conta ok', async () => {
    state.write = [honestA.url, rejecter.url, silent.url, dead]
    const ev = makePost('contraprova rejeição')
    const res = await wssTransport.publish(ev)
    console.log('[qa-infra] publish result =', JSON.stringify(res))
    expect(res.ok).toBe(1)
    expect(res.failed).toBe(3)
    expect(res.perRelay.find((p) => p.url === honestA.url)?.ok).toBe(true)
    // recordRelayOk só para o honesto; erro para os outros 3.
    expect(state.okCalls).toEqual([honestA.url])
    expect([...state.errCalls].sort()).toEqual([rejecter.url, silent.url, dead].sort())
    expect(rejecter.core.store.has(ev.id)).toBe(false)
  }, 20_000)

  it('PROVA: relay que rejeita conta em failed', async () => {
    state.write = [honestA.url, rejecter.url]
    const res = await wssTransport.publish(makePost('esperado rejeita'))
    expect(res.failed).toBe(1)
  })

  it('PROVA: relay fora do ar conta em failed e chama recordRelayError', async () => {
    state.write = [dead]
    const res = await wssTransport.publish(makePost('esperado morto'))
    expect(res.ok).toBe(0)
    expect(state.errCalls).toContain(dead)
  })

  it('CONTRAPROVA: a rejeição do relay é tratada (nenhum unhandledRejection)', async () => {
    state.write = [rejecter.url]
    await wssTransport.publish(makePost('unhandled'))
    await wait(800)
    const msgs = unhandled.map((u) => String(u instanceof Error ? u.message : u))
    expect(msgs.some((m) => m.includes('blocked: qa-infra reject'))).toBe(false)
  })

  it('CONTRAPROVA (prova que o conserto é viável): achatar o array e tratar "connection failure" separa ok de falha', async () => {
    const urls = [honestA.url, rejecter.url, dead]
    const ev = makePost('conserto')
    const settled = await Promise.allSettled(pool.publish(urls, ev))
    const ok = settled.map(
      (r) => r.status === 'fulfilled' && !String(r.value).startsWith('connection failure'),
    )
    console.log('[qa-infra] allSettled correto =', JSON.stringify(settled))
    expect(ok).toEqual([true, false, false])
  })

  it('RISCO: relay mentiroso (OK true sem guardar) passa — não há verificação read-after-write', async () => {
    state.write = [liar.url]
    const ev = makePost('mentira')
    const res = await wssTransport.publish(ev)
    await wait(300)
    expect(res.ok).toBe(1)
    expect(liar.core.store.has(ev.id)).toBe(false)
    const back = await pool.querySync([liar.url], { ids: [ev.id] }, { maxWait: 1500 })
    expect(back).toEqual([])
  })
})

// ─── 2. Leitura, relay caído e assinatura inválida ──────────────────
describe('subscribe multi-relay', () => {
  it('PROVA: lê de 2 relays, mesmo evento chega 1× (dedup) e EOSE dispara mesmo com 1 relay morto', async () => {
    const ev = makePost('leitura')
    honestA.core.store.set(ev.id, ev)
    honestB.core.store.set(ev.id, ev)
    state.read = [honestA.url, honestB.url, dead]
    const got: string[] = []
    let eose = false
    const unsub = wssTransport.subscribe(
      { kinds: [9078], ids: [ev.id] },
      { onevent: (e) => void got.push(e.id), oneose: () => (eose = true) },
    )
    await wait(4500)
    unsub()
    expect(got).toEqual([ev.id])
    expect(eose).toBe(true)
  })

  it('PROVA/CONTRAPROVA: relay forjador — evento com assinatura inválida ou id adulterado NÃO chega ao app; o válido chega', async () => {
    const forgerCore: RelayCore = createRelayCore('forger', 'forger')
    const forger = await startWsRelay(forgerCore)
    const valid = makePost('válido')
    const badSig = { ...makePost('sig ruim'), sig: valid.sig } // assinatura de outro evento
    const tampered = { ...makePost('original'), content: JSON.stringify({ subposts: [{ text: 'adulterado' }] }) }
    forgerCore.store.set(valid.id, valid)
    forgerCore.forged.push(badSig, tampered)
    state.read = [forger.url]
    const got: string[] = []
    const unsub = wssTransport.subscribe(
      { kinds: [9078] },
      { onevent: (e) => void got.push(e.id) },
    )
    await wait(1500)
    unsub()
    await forger.close()
    expect(got).toContain(valid.id)
    expect(got).not.toContain(badSig.id)
    expect(got).not.toContain(tampered.id)
  })
})

// ─── 3. Saúde de relay (consequência do bug de publish) ─────────────
describe('relay-health', () => {
  it('PROVA (INF-6 corrigido): relay morto acumula falha pelo publish → pode ser rebaixado', async () => {
    state.write = [dead]
    for (let i = 0; i < 5; i++) await wssTransport.publish(makePost(`p${i}`))
    expect(state.errCalls.filter((u) => u === dead).length).toBe(5)
    expect(state.okCalls.filter((u) => u === dead).length).toBe(0)
  }, 30_000)

  it('CONTRAPROVA: o health() (caminho separado) detecta o relay morto e chama recordRelayError', async () => {
    state.read = [dead]
    state.write = []
    const h = await wssTransport.health(1500)
    expect(h[0]?.ok).toBe(false)
    expect(state.errCalls).toContain(dead)
    void norm
  })
})
