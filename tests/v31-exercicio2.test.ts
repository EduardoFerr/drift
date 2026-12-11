// @vitest-environment jsdom
/**
 * Exercício 2 em produção (2026-12-11), achados corrigidos aqui:
 *
 *  - N1 / item e: com relay.damus.io em espera (rebaixado depois de falhas
 *    seguidas: o app não publica nem lê nele), Ajustes › Rede dizia
 *    "Tudo certo · Seus posts saem para 3 relays", porque o teste HTTP
 *    (NIP-11) do damus responde 200.
 *  - N4: Mapa › Este post como lista dizia "1 hora" para um post de 17 min.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { cleanup, render } from '@testing-library/react'

vi.mock('../src/lib/db', () => ({
  db: { exec: async () => [], get: async () => undefined, run: async () => {}, batch: async () => {} },
}))

import { computeRelayStatus, relayOk, relayStatusShort, relayStatusSummary } from '../src/lib/relay-status'
import type { RelayRecord } from '../src/lib/relays'
import { derivePostPath } from '../src/lib/post-path'
import { postMapModel } from '../src/lib/map-view'
import { MapList } from '../src/components/Map/MapScreen'

afterEach(cleanup)

const NOW = 1_800_000_000_000
const rec = (url: string): RelayRecord =>
  ({ url, read: true, write: true, enabled: true, lastOkAt: NOW - 1000, lastErr: null, lastErrAt: null }) as unknown as RelayRecord
const LIST = [rec('wss://relay.primal.net'), rec('wss://nos.lol'), rec('wss://relay.damus.io')]
const probes = Object.fromEntries(LIST.map((r) => [r.url, { reachable: true, latencyMs: 200, at: NOW }]))
const emDeEspera = (url: string) =>
  url === 'wss://relay.damus.io'
    ? { lastFailureAt: NOW - 60_000, lastSuccessAt: NOW - 30_000, demotedUntil: NOW + 15 * 60_000 }
    : { lastFailureAt: null, lastSuccessAt: NOW - 1000, demotedUntil: 0 }

describe('N1 · relay em espera não conta como "tudo certo"', () => {
  it('PROVA: damus em espera, mesmo com o HTTP respondendo, vira "2 de 3 respondendo"', () => {
    const s = computeRelayStatus(LIST, probes, emDeEspera, NOW)
    expect(s.byUrl['wss://relay.damus.io']!.ok).toBe(false)
    expect(s.responding).toBe(2)
    expect(s.writing).toBe(2)
    const sum = relayStatusSummary(s, s.writing)
    expect(sum.title).toBe('2 de 3 respondendo')
    expect(sum.text).toMatch(/saem para 2 relays/)
    expect(relayStatusShort(s)).toBe('2 de 3 respondendo')
  })

  it('CONTRAPROVA: a espera acabou → volta a valer o teste ("Tudo certo", 3 relays)', () => {
    const passou = (url: string) => ({ ...emDeEspera(url), demotedUntil: NOW - 1 })
    const s = computeRelayStatus(LIST, probes, passou, NOW)
    expect(s.responding).toBe(3)
    expect(s.writing).toBe(3)
    expect(relayStatusSummary(s, s.writing).title).toBe('Tudo certo')
  })

  it('CONTRAPROVA: sem informação de espera, relayOk segue igual', () => {
    expect(relayOk(LIST[0]!, { reachable: true, latencyMs: 10, at: NOW }, { lastFailureAt: null, lastSuccessAt: NOW }, NOW)).toBe(true)
    expect(relayOk(LIST[0]!, { reachable: true, latencyMs: 10, at: NOW }, null, NOW)).toBe(true)
  })
})

describe('N4 · lista do Mapa › Este post usa a mesma duração dos Anéis', () => {
  const nowSec = Math.floor(NOW / 1000)
  const path = (ageSec: number) =>
    derivePostPath({
      post: { id: 'p', authorPub: 'ana', createdAt: nowSec - ageSec, location: { lat: -23.55, lng: -46.63 } },
      spreads: [],
    })
  const text = (ageSec: number) => {
    const p = path(ageSec)
    const { container } = render(createElement(MapList, { mode: 'post', model: postMapModel(p, nowSec), path: p }))
    return container.querySelector('section p')!.textContent!.replace(/\s+/g, ' ')
  }

  it('PROVA: post de 17 min diz "17 minutos", não "1 hora"', () => {
    const t = text(17 * 60)
    expect(t).toMatch(/17 minutos/)
    expect(t).not.toMatch(/\b1 hora\b/)
  })

  it('CONTRAPROVA: 29 h segue "29 horas"; 3 dias vira "3 dias"', () => {
    expect(text(29 * 3600)).toMatch(/29 horas/)
    expect(text(72 * 3600)).toMatch(/3 dias/)
  })
})
