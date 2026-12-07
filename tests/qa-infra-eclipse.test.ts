/**
 * QA-Infra — eclipse e diversidade de relays (manifesto §20).
 *
 * Exercita `activeRelays/activeReadRelays/activeWriteRelays` reais de
 * `src/lib/relays.ts` + `relay-health.ts`. Só `db` e `prefs` são
 * substituídos (sem SQLite em Node). A lista de relays do usuário é
 * injetada direto na store Zustand, do mesmo jeito que `loadRelays()` faz.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/lib/db', () => ({
  db: { run: async () => {}, get: async () => null, exec: async () => [] },
}))
vi.mock('../src/lib/prefs', () => ({
  getPrefs: () => ({ network_mode: 'clearnet' }),
}))

const relays = await import('../src/lib/relays')
const health = await import('../src/lib/relay-health')
const { RELAYS: SEEDS } = await import('../src/config/relays')

function setUserRelays(urls: string[]) {
  relays.useRelaysStore.setState({
    loaded: true,
    list: urls.map((url, i) => ({
      url,
      read: true,
      write: true,
      source: 'user' as const,
      addedAt: i,
      lastOkAt: null,
      lastErr: null,
      enabled: true,
      demotedUntil: 0,
      consecutiveFails: 0,
    })),
  })
}

beforeEach(() => {
  health.hydrateHealth([])
})

describe('eclipse / diversidade', () => {
  it('PROVA anti-eclipse: usuário com 1 relay só ganha os seeds misturados', () => {
    setUserRelays(['wss://relay.unico.example'])
    const active = relays.activeRelays()
    expect(active).toContain('wss://relay.unico.example')
    for (const s of SEEDS) expect(active).toContain(s)
  })

  it('RISCO (eclipse por operador): 2 relays do MESMO operador bastam para desligar a mistura de seeds', () => {
    setUserRelays(['wss://a.operador-unico.example', 'wss://b.operador-unico.example'])
    const read = relays.activeReadRelays()
    const write = relays.activeWriteRelays()
    expect(read).toEqual(['wss://a.operador-unico.example', 'wss://b.operador-unico.example'])
    expect(write).toEqual(read)
    // Nenhum seed de outro operador entra → todo o tráfego passa por 1 operador.
    for (const s of SEEDS) expect(read).not.toContain(s)
  })

  it('RISCO: os seeds atuais não são diversos em jurisdição verificável (3 relays, sem .onion)', async () => {
    const { SEED_RELAY_CONFIGS } = await import('../src/config/relays')
    expect(SEED_RELAY_CONFIGS.length).toBe(3)
    expect(SEED_RELAY_CONFIGS.every((c) => !c.onion)).toBe(true)
  })

  it('DOC DRIFT: pickAntiEclipseRelay() citado no cabeçalho de relays.ts não existe', () => {
    expect((relays as Record<string, unknown>).pickAntiEclipseRelay).toBeUndefined()
  })

  it('PROVA: relay com 3 falhas seguidas é rebaixado e sai da lista ativa', () => {
    setUserRelays(['wss://ok.example', 'wss://ruim.example'])
    const now = Date.now()
    for (let i = 0; i < health.DEMOTE_THRESHOLD; i++) health.noteFailure('wss://ruim.example', now)
    expect(relays.activeReadRelays()).toEqual(['wss://ok.example'])
  })

  it('CONTRAPROVA (§20): mesmo com TODOS rebaixados, sobra 1 relay (nunca isola)', () => {
    setUserRelays(['wss://x.example', 'wss://y.example'])
    const now = Date.now()
    for (let i = 0; i < 4; i++) health.noteFailure('wss://x.example', now)
    for (let i = 0; i < 3; i++) health.noteFailure('wss://y.example', now)
    expect(relays.activeReadRelays()).toEqual(['wss://y.example'])
  })

  it('CONTRAPROVA: 2 falhas não rebaixam (limiar = 3)', () => {
    setUserRelays(['wss://ok.example', 'wss://quase.example'])
    const now = Date.now()
    health.noteFailure('wss://quase.example', now)
    health.noteFailure('wss://quase.example', now)
    expect(relays.activeReadRelays()).toContain('wss://quase.example')
  })
})
