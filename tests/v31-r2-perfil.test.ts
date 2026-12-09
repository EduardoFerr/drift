// @vitest-environment jsdom
/**
 * Rodada 2 · F3 — perfil de outra pessoa (item 4) e "1 post" (item 9).
 *
 * Prova: `?u=<npub|nprofile>` vira a chave hex do perfil a abrir; o
 * perfil com 1 post diz "1 post" (não "1 posts"); o perfil de outra
 * pessoa tem Seguir com alvo de 44 px.
 * Contraprova: `?u=` malformado não abre nada; `?peer=` continua sendo
 * pareamento (não abre perfil); o próprio perfil não tem Seguir.
 * Dados sintéticos; banco e estatísticas mockados.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { readFileSync } from 'node:fs'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import * as nip19 from 'nostr-tools/nip19'

const ME = 'e'.repeat(64)
const ANA = 'a'.repeat(64)

const stats = vi.hoisted(() => ({
  own: { posts: 1, spreaders: 1, cities: 1 },
  other: { posts: 1, reached: 1, spreadMine: 1, city: null as string | null },
}))

vi.mock('../src/lib/db', () => ({
  db: { get: vi.fn(async () => null), exec: vi.fn(async () => []), run: vi.fn(async () => {}) },
}))
vi.mock('../src/components/Profile/profile-data', () => ({
  loadOwnStats: vi.fn(async () => stats.own),
  loadOtherStats: vi.fn(async () => stats.other),
  loadAuthorPosts: vi.fn(async () => []),
  loadPinnedPosts: vi.fn(async () => []),
  WEEKS: 12,
  loadStats16e: vi.fn(async () => null),
}))
vi.mock('../src/hooks/useUserWeight', () => ({
  useUserWeight: () => ({ weight: 1, antiquity: 1, engagement: 0, maxSubposts: 1 }),
}))
vi.mock('../src/lib/profiles', () => ({ useUserMetadata: () => null }))

import { parseDeepLinkSearch, cleanDeepLinkParams, hasDeepLinkParams } from '../src/lib/deep-link'
import { ProfileScreen } from '../src/components/Profile/ProfileModal'
import type { DriftIdentity } from '../src/types/drift'

const identity = { npub: ME, npubBech32: nip19.npubEncode(ME) } as unknown as DriftIdentity

afterEach(() => cleanup())

describe('item 4 · ?u= abre perfil', () => {
  it('PROVA: ?u=<npub> → chave hex', () => {
    expect(parseDeepLinkSearch(`?u=${nip19.npubEncode(ANA)}`).profilePub).toBe(ANA)
  })

  it('PROVA: ?u=<nprofile> → chave hex', () => {
    const np = nip19.nprofileEncode({ pubkey: ANA, relays: ['wss://relay.example'] })
    expect(parseDeepLinkSearch(`?u=${np}`).profilePub).toBe(ANA)
  })

  it('CONTRAPROVA: ?u= malformado, vazio ou de outro tipo → null', () => {
    expect(parseDeepLinkSearch('?u=npub1naoexiste').profilePub).toBeNull()
    expect(parseDeepLinkSearch('?u=').profilePub).toBeNull()
    expect(parseDeepLinkSearch(`?u=${nip19.noteEncode('1'.repeat(64))}`).profilePub).toBeNull()
    expect(parseDeepLinkSearch('').profilePub).toBeNull()
  })

  it('CONTRAPROVA: ?peer= continua pareamento e não abre perfil', () => {
    const r = parseDeepLinkSearch(`?peer=${nip19.npubEncode(ANA)}`)
    expect(r.peerLink?.npubHex).toBe(ANA)
    expect(r.profilePub).toBeNull()
  })

  it('cleanDeepLinkParams apaga u (e mantém o resto da URL)', () => {
    window.history.replaceState({}, '', `/?u=${nip19.npubEncode(ANA)}&x=1`)
    cleanDeepLinkParams()
    expect(window.location.search).toBe('?x=1')
  })

  it('PROVA: ?u= inválido também sai da URL (não fica preso num refresh)', () => {
    for (const bad of ['npub1naoexiste', '', nip19.noteEncode('1'.repeat(64))]) {
      window.history.replaceState({}, '', `/?dev-seed=lite&u=${bad}`)
      expect(parseDeepLinkSearch(window.location.search).profilePub).toBeNull()
      expect(hasDeepLinkParams(window.location.search)).toBe(true)
      if (hasDeepLinkParams(window.location.search)) cleanDeepLinkParams()
      expect(window.location.search).toBe('?dev-seed=lite')
    }
  })

  it('CONTRAPROVA: sem parâmetro de deep link, nada a limpar', () => {
    expect(hasDeepLinkParams('')).toBe(false)
    expect(hasDeepLinkParams('?dev-seed=lite&as=alice')).toBe(false)
    expect(hasDeepLinkParams('?up=1&peerless=2')).toBe(false)
  })

  it('App limpa a URL pela presença do parâmetro, não pelo valor decodificado', () => {
    const APP = readFileSync('src/App.tsx', 'utf8')
    expect(APP).toMatch(/if \(hasDeepLinkParams\(window\.location\.search\)\)\s*\{?\s*cleanDeepLinkParams\(\)/)
  })

  it('App trata profilePub abrindo o perfil e limpando a URL', () => {
    const APP = readFileSync('src/App.tsx', 'utf8')
    expect(APP).toMatch(/parsed\.profilePub/)
    expect(APP).toMatch(/openPersonProfile\(parsed\.profilePub\)/)
  })
})

describe('item 9 · singular e plural', () => {
  it('PROVA: perfil de outra pessoa com 1 post diz "1 post"', async () => {
    render(createElement(ProfileScreen, { identity, pubkey: ANA, onClose: () => {} }))
    const reach = await screen.findByTestId('profile-reach')
    await waitFor(() => expect(reach.textContent).toContain('1post'))
    expect(reach.textContent).not.toMatch(/1posts/)
    expect(reach.textContent).toContain('post chegou a você')
  })

  it('PROVA: meu perfil com 1 post diz "1 post" e "1 cidade"', async () => {
    render(createElement(ProfileScreen, { identity, onClose: () => {} }))
    const reach = await screen.findByTestId('profile-reach')
    await waitFor(() => expect(reach.textContent).toContain('1post'))
    expect(reach.textContent).toContain('cidade')
    expect(reach.textContent).not.toMatch(/1cidades|1posts/)
  })

  it('CONTRAPROVA: 2 posts continua plural', async () => {
    stats.other = { posts: 2, reached: 2, spreadMine: 2, city: null }
    render(createElement(ProfileScreen, { identity, pubkey: ANA, onClose: () => {} }))
    const reach = await screen.findByTestId('profile-reach')
    await waitFor(() => expect(reach.textContent).toContain('2posts'))
    expect(reach.textContent).toContain('posts chegaram a você')
    stats.other = { posts: 1, reached: 1, spreadMine: 1, city: null }
  })
})

describe('item 4 · Seguir no perfil de outra pessoa', () => {
  it('PROVA: perfil de outra pessoa tem Seguir com alvo de 44 px', async () => {
    render(createElement(ProfileScreen, { identity, pubkey: ANA, onClose: () => {} }))
    const btn = await screen.findByRole('button', { name: 'Seguir' })
    expect(btn.className).toMatch(/min-h-11|h-11/)
  })

  it('CONTRAPROVA: o próprio perfil não tem Seguir', async () => {
    render(createElement(ProfileScreen, { identity, onClose: () => {} }))
    await screen.findByTestId('profile-own')
    expect(screen.queryByRole('button', { name: 'Seguir' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Seguindo' })).toBeNull()
  })
})
