// @vitest-environment jsdom
/**
 * Redesign v3.1 — leva 6, item 3 (F89–F97): Rede 10a (relays + moderação
 * + "O que significa cada nível" 17f + latência) e 10c (NIP-65, P2P, IPFS,
 * Tor, permissões).
 * Prova: a moderação aparece em cada relay; os 7 níveis da 17f.
 * Contraprova: relay moderado nunca entra por padrão; URL inválida dá erro.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createElement } from 'react'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { render, cleanup, fireEvent, act, screen } from '@testing-library/react'

vi.mock('../src/lib/db', () => ({
  db: { get: vi.fn(async () => null), exec: vi.fn(async () => []), run: vi.fn(async () => {}) },
}))

import { RelayTierBadge, TIER_LEVELS, isModeratedTier, tierLevel } from '../src/components/UI/RelayTierBadge'
import { AddRelaySheet } from '../src/components/Settings/NetworkScreen'
import { validateSeedAgainstInvariant18 } from '../src/lib/relay-directory'
import { SEED_RELAY_CONFIGS } from '../src/config/relays'
import { addRelay } from '../src/lib/relays'

const net = readFileSync('src/components/Settings/NetworkScreen.tsx', 'utf8')
const adv = readFileSync('src/components/Settings/AdvancedNetworkScreen.tsx', 'utf8')

afterEach(() => cleanup())

describe('leva 6 · Rede — prova', () => {
  it('17f: 7 níveis de moderação, cada um com o que significa', () => {
    expect(TIER_LEVELS).toHaveLength(7)
    for (const l of TIER_LEVELS) {
      expect(l.label.length).toBeGreaterThan(0)
      expect(l.meaning.length).toBeGreaterThan(10)
    }
    expect(new Set(TIER_LEVELS.map((l) => l.tier)).size).toBe(7)
  })

  it('o selo do relay diz o nível e o significado (leitor de tela)', () => {
    const html = renderToStaticMarkup(createElement(RelayTierBadge, { tier: 'ai-automated' }))
    expect(html).toContain(tierLevel('ai-automated').label)
    expect(html).toContain('moderação do relay')
  })

  it('10a: cada linha de relay traz o selo de moderação e a latência', () => {
    expect(net).toMatch(/data-testid="relay-row"/)
    expect(net).toMatch(/<RelayTierBadge tier=\{tier\}/)
    expect(net).toMatch(/ms/)
    expect(net).toContain('O que significa cada nível')
  })

  it('10c: NIP-65, P2P, IPFS, Tor e permissões', () => {
    for (const s of ['NIP-65', 'P2P', 'IPFS', 'Tor', 'Permissões', 'Localização', 'Notificações']) expect(adv).toContain(s)
  })
})

describe('leva 6 · Rede — contraprova', () => {
  it('relay moderado nunca entra por padrão (SEED só sem moderação ou só antispam)', () => {
    expect(validateSeedAgainstInvariant18(SEED_RELAY_CONFIGS.map((r) => r.url))).toEqual([])
    expect(isModeratedTier('unmoderated')).toBe(false)
    expect(isModeratedTier('manual-spam-only')).toBe(false)
    expect(isModeratedTier('ai-automated')).toBe(true)
  })

  it('URL inválida dá erro (lib e tela)', async () => {
    await expect(addRelay({ url: 'http://relay.exemplo.com' })).rejects.toThrow(/inválida/)
    render(createElement(AddRelaySheet, { onClose: () => {} }))
    fireEvent.change(screen.getByPlaceholderText('wss://relay.exemplo.com'), { target: { value: 'relay sem esquema' } })
    await act(async () => {
      fireEvent.submit(screen.getByPlaceholderText('wss://relay.exemplo.com').closest('form')!)
    })
    expect(screen.getByRole('alert').textContent).toContain('Endereço inválido')
  })
})
