// @vitest-environment jsdom
/**
 * Rodada 2 · revisão do PR #13 — achados 4 a 7 (feed, autor, mapa).
 *
 * 4. Tocar no próprio nome (ou `?u=` com a própria chave) não empilha um
 *    segundo "meu perfil": segue o mesmo caminho do botão Perfil da barra.
 * 5. Foto do kind 0 com endereço recusado por `isSafeAvatarUrl` não apaga
 *    a foto de reserva do post.
 * 6. Erro passageiro numa recarga do mapa (mesmo modo/post/identidade)
 *    mantém o que já estava na tela, em vez de esvaziar.
 * 7. Texto de Boca a boca vazio: "Siga quem publica ao abrir os posts"
 *    (neutro de gênero) e "dá Drift" com maiúscula.
 *
 * Dados sintéticos; banco, metadata e carregadores do mapa mockados.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createElement } from 'react'
import { render, cleanup, act, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import type { UserMetadata } from '../src/types/drift'

const H = vi.hoisted(() => ({
  meta: null as Partial<UserMetadata> | null,
  loadAreaPosts: vi.fn(),
}))

vi.mock('../src/lib/db', () => ({
  db: { get: vi.fn(async () => null), exec: vi.fn(async () => []), run: vi.fn(async () => {}), batch: vi.fn() },
}))
vi.mock('../src/lib/profiles', () => ({
  useUserMetadata: () => H.meta,
}))
vi.mock('../src/components/Map/loaders', () => ({
  fallbackName: (p: string) => `anon…${p.slice(-6)}`,
  loadNames: vi.fn(async () => new Map()),
  loadAreaPosts: (...a: unknown[]) => H.loadAreaPosts(...a),
  loadAreaSpreads: vi.fn(async () => []),
  countFollows: vi.fn(async () => 0),
  loadPostPath: vi.fn(async () => null),
}))

import { AuthorChip } from '../src/components/UI/AuthorChip'
import { MapScreen } from '../src/components/Map/MapScreen'
import { useFeedStore } from '../src/lib/feed'

afterEach(() => {
  cleanup()
  H.meta = null
  H.loadAreaPosts.mockReset()
})

const PUB = 'ab'.repeat(32)
const APP = readFileSync('src/App.tsx', 'utf8')

// ─── 4 · o próprio perfil ───────────────────────────────────────────────

describe('achado 4 · tocar no próprio nome abre o mesmo "meu perfil" da barra', () => {
  /** Corpo de `openPersonProfileRef.current = (pub) => { … }`. */
  const body = (() => {
    const start = APP.indexOf('openPersonProfileRef.current = (pub: string) => {')
    expect(start).toBeGreaterThan(-1)
    return APP.slice(start, APP.indexOf('\n  }\n', start))
  })()

  it('PROVA: a própria chave desvia para openMyProfile antes de empilhar o perfil de outra pessoa', () => {
    const own = body.search(/pub === identity\.npub\)\s*\{?\s*openMyProfile\(\)/)
    expect(own).toBeGreaterThan(-1)
    expect(own).toBeLessThan(body.indexOf('pushLayer('))
  })

  it('PROVA: o botão Perfil da barra usa o mesmo openMyProfile', () => {
    const bar = APP.slice(APP.indexOf("label: 'Perfil',"), APP.indexOf("ariaLabel: 'Perfil'"))
    expect(bar).toMatch(/onClick: openMyProfile/)
    expect(APP).toMatch(/function openMyProfile\(\): void \{[\s\S]*?openSection\(\{\s*id: 'profile'/)
  })

  it('CONTRAPROVA: a chave de outra pessoa continua abrindo o perfil dela', () => {
    expect(body).toMatch(/const layerId = `profile-\$\{pub\.slice\(0, 12\)\}`/)
    expect(body).toMatch(/pubkey: pub/)
  })
})

// ─── 5 · foto do kind 0 só se for segura ────────────────────────────────

describe('achado 5 · AuthorChip só usa a foto do kind 0 se isSafeAvatarUrl aprovar', () => {
  const RESERVA = 'https://cdn.example/reserva.png'

  it('CONTRAPROVA: foto do kind 0 com javascript: → mantém a foto de reserva do post', () => {
    H.meta = { npub: PUB, displayName: 'Ana', name: null, picture: 'javascript:alert(1)' }
    const { container } = render(createElement(AuthorChip, { authorPub: PUB, picture: RESERVA }))
    expect(container.querySelector('img')?.getAttribute('src')).toBe(RESERVA)
  })

  it('CONTRAPROVA: foto do kind 0 http:// (não https) → mantém a foto de reserva', () => {
    H.meta = { npub: PUB, displayName: 'Ana', name: null, picture: 'http://inseguro.example/a.png' }
    const { container } = render(createElement(AuthorChip, { authorPub: PUB, picture: RESERVA }))
    expect(container.querySelector('img')?.getAttribute('src')).toBe(RESERVA)
  })

  it('PROVA: foto do kind 0 segura vence a reserva', () => {
    H.meta = { npub: PUB, displayName: 'Ana', name: null, picture: 'https://cdn.example/ao-vivo.png' }
    const { container } = render(createElement(AuthorChip, { authorPub: PUB, picture: RESERVA }))
    expect(container.querySelector('img')?.getAttribute('src')).toBe('https://cdn.example/ao-vivo.png')
  })
})

// ─── 6 · mapa não esvazia num erro passageiro ───────────────────────────

describe('achado 6 · MapScreen: erro passageiro numa recarga mantém o mapa', () => {
  const now = () => Math.floor(Date.now() / 1000)
  function areaPosts() {
    // 3 autores na mesma cidade (k-anonimato K ≥ 3) → 1 lugar no mapa.
    return Array.from({ length: 3 }, (_, i) => ({
      id: `p${i}`, authorPub: `autor-${i}`, createdAt: now() - 3600, location: { lat: -22.9, lng: -43.2 },
    }))
  }
  const places = (c: HTMLElement) => c.querySelectorAll('g[data-place]').length

  it('PROVA/CONTRAPROVA: recarga com a mesma chave que falha não apaga os lugares já desenhados', async () => {
    H.loadAreaPosts.mockResolvedValueOnce(areaPosts())
    const { container } = render(createElement(MapScreen, { variant: 'page' }))
    await waitFor(() => expect(places(container)).toBeGreaterThan(0))
    const before = places(container)
    // o feed renova (post novo) → o mapa relê o banco, e a leitura falha
    H.loadAreaPosts.mockRejectedValueOnce(new Error('banco ocupado'))
    await act(async () => {
      useFeedStore.setState({ snapshotTs: Date.now() + 1 })
    })
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(H.loadAreaPosts).toHaveBeenCalledTimes(2)
    expect(places(container)).toBe(before)
  })

  it('CONTRAPROVA: primeira leitura que falha mostra o mapa vazio (não fica carregando)', async () => {
    H.loadAreaPosts.mockRejectedValueOnce(new Error('banco ocupado'))
    const { container } = render(createElement(MapScreen, { variant: 'page' }))
    await waitFor(() => expect(H.loadAreaPosts).toHaveBeenCalledTimes(1))
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(places(container)).toBe(0)
    expect(container.querySelector('[aria-busy="true"]')).toBeNull()
  })
})

// ─── 7 · texto de Boca a boca vazio ─────────────────────────────────────

describe('achado 7 · Boca a boca vazio para quem não segue ninguém', () => {
  it('PROVA: "Siga quem publica ao abrir os posts" e "dá Drift" com maiúscula', () => {
    expect(APP).toContain(
      'Aqui chegam os posts em que as pessoas que você segue dão Drift, depois que você dá Drift em algo delas. Siga quem publica ao abrir os posts.',
    )
  })

  it('CONTRAPROVA: some o "Siga autores ao abrir os posts deles" e não há "dá drift"/"dá sink" minúsculo', () => {
    expect(APP).not.toContain('Siga autores')
    const strings = APP.match(/(['"`])(?:(?!\1).)*\1/g) ?? []
    expect(strings.filter((s) => /\bd[áa]o? (drift|sink)\b/.test(s))).toEqual([])
  })
})
