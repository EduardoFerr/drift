// @vitest-environment jsdom
/**
 * Rodada 2 · F6 — fonte única do estado dos relays (item 13).
 *
 * Defeito: a Rede dizia "Tudo certo" se QUALQUER relay respondesse, e o
 * Diagnóstico contava pelo `boot.relays` (foto do boot), então as duas
 * telas podiam discordar. Agora Rede, Ajustes e Diagnóstico leem a mesma
 * store (`lib/relay-status`).
 *
 * Prova: 3 relays, 2 respondendo → "2 de 3 respondendo" na Rede, no
 * Diagnóstico e na linha de Ajustes; a mesma store dá os mesmos números.
 * Contraprova: nunca "Tudo certo" com 1 sem resposta; Diagnóstico não
 * conta por `boot.relays`; o teste de alcance não roda mais de 1 vez a
 * cada 30 s por relay.
 *
 * Sem rede: o probe é falso (vi.mock) e o banco também.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { createElement } from 'react'
import { readFileSync } from 'node:fs'
import { render, cleanup, act, screen } from '@testing-library/react'

vi.mock('../src/lib/db', () => ({
  db: { get: vi.fn(async () => null), exec: vi.fn(async () => []), run: vi.fn(async () => {}) },
}))

const probeCalls: string[] = []
vi.mock('../src/lib/relay-probe', () => ({
  probeRelayReachable: vi.fn(async (url: string) => {
    probeCalls.push(url)
    const dead = url.includes('morto')
    return { reachable: !dead, latencyMs: dead ? null : 80, nip11: null }
  }),
}))

import { useRelaysStore, type RelayRecord } from '../src/lib/relays'
import { NetworkScreen } from '../src/components/Settings/NetworkScreen'

function relay(url: string, extra: Partial<RelayRecord> = {}): RelayRecord {
  return {
    url,
    read: true,
    write: true,
    source: 'seed',
    addedAt: 0,
    lastOkAt: null,
    lastErr: null,
    enabled: true,
    demotedUntil: 0,
    consecutiveFails: 0,
    ...extra,
  }
}

// O relay "morto" já teve contato bom antes: a regra antiga ("qualquer um
// respondeu → tudo certo") e a de `lastOkAt` não podem mascarar a falha.
const THREE = [
  relay('wss://um.exemplo'),
  relay('wss://dois.exemplo'),
  relay('wss://morto.exemplo', { lastOkAt: Date.now() - 60_000 }),
]

async function mount(el: ReturnType<typeof createElement>) {
  let r!: ReturnType<typeof render>
  await act(async () => {
    r = render(el)
  })
  // deixa o probe (assíncrono, import dinâmico) assentar
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise((res) => setTimeout(res, 0))
    })
  }
  return r
}

beforeEach(async () => {
  probeCalls.length = 0
  useRelaysStore.setState({ list: THREE, loaded: true })
  try {
    const m = await import('../src/lib/relay-status')
    m._resetRelayStatusForTests()
  } catch {
    /* antes da correção o módulo não existe */
  }
})

afterEach(() => cleanup())

describe('r2 · rede — prova', () => {
  it('Rede: 3 relays, 2 respondendo → "2 de 3 respondendo" (não "Tudo certo")', async () => {
    await mount(createElement(NetworkScreen, { onClose: () => {} }))
    const status = screen.getByTestId('rede-status').textContent ?? ''
    expect(status).toContain('2 de 3 respondendo')
    expect(status).not.toContain('Tudo certo')
  })

  it('Diagnóstico e Rede, com a mesma store, mostram os mesmos números', async () => {
    const { DiagnosticScreen } = await import('../src/components/Settings/DiagnosticScreen')
    await mount(createElement(NetworkScreen, { onClose: () => {} }))
    const rede = screen.getByTestId('rede-status').textContent ?? ''
    cleanup()
    await mount(createElement(DiagnosticScreen, { onClose: () => {} }))
    const diag = screen.getByTestId('diagnostico-relays').textContent ?? ''
    expect(rede).toContain('2 de 3 respondendo')
    expect(diag).toContain('2 de 3 respondendo')
  })

  it('Ajustes: a linha Rede usa o mesmo resumo', async () => {
    const { SettingsHome } = await import('../src/components/Settings/SettingsHome')
    const identity = { nsec: '00', npub: 'a'.repeat(64), nsecBech32: 'nsec1x', npubBech32: 'npub1x', createdAt: 0 }
    const r = await mount(createElement(SettingsHome, { identity, onClose: () => {} }))
    const t = r.container.textContent ?? ''
    expect(t).toContain('2 de 3 respondendo')
    expect(t).not.toMatch(/tudo certo/i)
  })

  it('relayStatusSummary: os quatro estados', async () => {
    const { relayStatusSummary } = await import('../src/lib/relay-status')
    expect(relayStatusSummary({ total: 3, responding: 3, checking: 0 })).toMatchObject({ tone: 'ok', title: 'Tudo certo' })
    expect(relayStatusSummary({ total: 3, responding: 2, checking: 0 })).toMatchObject({
      tone: 'partial',
      title: '2 de 3 respondendo',
    })
    expect(relayStatusSummary({ total: 3, responding: 0, checking: 0 })).toMatchObject({
      tone: 'down',
      title: 'Nenhum relay respondeu',
    })
    expect(relayStatusSummary({ total: 3, responding: 0, checking: 3 })).toMatchObject({
      tone: 'checking',
      title: 'Verificando os relays…',
    })
  })

  it('useRelayStatus devolve total, respondendo, verificando e o estado de cada relay', async () => {
    const { getRelayStatus, refreshRelayProbes } = await import('../src/lib/relay-status')
    await refreshRelayProbes(THREE.map((r) => r.url))
    const s = getRelayStatus()
    expect(s).toMatchObject({ total: 3, responding: 2, checking: 0 })
    expect(s.byUrl['wss://morto.exemplo'].ok).toBe(false)
    expect(s.byUrl['wss://um.exemplo']).toMatchObject({ ok: true, latencyMs: 80 })
  })
})

describe('r2 · rede — contraprova', () => {
  it('nunca "Tudo certo" com algum relay sem resposta (todas as combinações até 6)', async () => {
    const { relayStatusSummary } = await import('../src/lib/relay-status')
    for (let total = 1; total <= 6; total++)
      for (let responding = 0; responding <= total; responding++)
        for (let checking = 0; checking <= total - responding; checking++) {
          const s = relayStatusSummary({ total, responding, checking })
          if (responding < total) expect(s.title, `${responding}/${total} c${checking}`).not.toBe('Tudo certo')
          if (responding < total) expect(s.tone).not.toBe('ok')
        }
  })

  it('Diagnóstico não conta relays por boot.relays; ninguém mais decide "Tudo certo" sozinho', () => {
    const code = (f: string) =>
      readFileSync(f, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '')
    const diag = code('src/components/Settings/DiagnosticScreen.tsx')
    const net = code('src/components/Settings/NetworkScreen.tsx')
    const home = code('src/components/Settings/SettingsHome.tsx')
    expect(diag).not.toMatch(/boot\.relays|\.relays\?\./)
    for (const src of [diag, net, home]) {
      expect(src).toMatch(/useRelayStatus/)
      expect(src).not.toMatch(/'Tudo certo'|"Tudo certo"|>Tudo certo</)
      expect(src).not.toMatch(/\.some\(\(s\) => s === true\)/)
    }
  })

  it('o teste de alcance de cada relay roda no máximo 1 vez a cada 30 s', async () => {
    const { refreshRelayProbes } = await import('../src/lib/relay-status')
    let now = 1_000_000
    await refreshRelayProbes(THREE.map((r) => r.url), { now: () => now })
    await refreshRelayProbes(THREE.map((r) => r.url), { now: () => now })
    now += 29_000
    await refreshRelayProbes(THREE.map((r) => r.url), { now: () => now })
    expect(probeCalls).toHaveLength(3)
    now += 2_000
    await refreshRelayProbes(THREE.map((r) => r.url), { now: () => now })
    expect(probeCalls).toHaveLength(6)
  })
})
