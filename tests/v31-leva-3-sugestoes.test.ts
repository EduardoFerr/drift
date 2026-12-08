// @vitest-environment jsdom
//
// v3.1 leva 3 — F88, F111 Instalar e sugestões (design 17b).
// Prova: as condições atuais de cada sugestão mostram o cartão; no iPhone,
// "Como instalar".
// Contraprova: "Depois" esconde de vez; duas sugestões nunca aparecem juntas.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { InstallPromptState } from '../src/hooks/useInstallPrompt'

vi.mock('../src/lib/bootstrap', async () => {
  const { create } = await import('zustand')
  return { useBootStore: create(() => ({ identity: null as null | { createdAt: number } })) }
})
vi.mock('../src/lib/prefs', async () => {
  const { create } = await import('zustand')
  const usePrefsStore = create(() => ({ discover_nudge_dismissed: false, lens_nudge_dismissed: false }))
  return {
    usePrefsStore,
    setPref: (k: string, v: unknown) => {
      usePrefsStore.setState({ [k]: v })
      return Promise.resolve()
    },
  }
})
vi.mock('../src/lib/follows', async () => {
  const { create } = await import('zustand')
  return { useFollowsStore: create(() => ({ following: new Set<string>() })) }
})
vi.mock('../src/lib/trust-lens', async () => {
  const { create } = await import('zustand')
  return { useLensStore: create(() => ({ strength: 0 })) }
})
vi.mock('../src/components/Settings/DiscoverRelaysCard', () => ({ DiscoverRelaysCard: () => null }))
vi.mock('../src/components/Settings/SuaLenteCard', () => ({ SuaLenteCard: () => null }))

import { SuggestionSlot } from '../src/components/Suggest/SuggestionSlot'
import { pickSuggestion, SEVEN_DAYS_MS, type SuggestionInputs } from '../src/components/Suggest/suggestions'
import { setUpdateVisible } from '../src/components/Suggest/suggest-store'
import { useLayerStack } from '../src/lib/layer-stack'
import { useBootStore } from '../src/lib/bootstrap'
import { usePrefsStore } from '../src/lib/prefs'
import { useFollowsStore } from '../src/lib/follows'
import { DiscoverNudgeBanner } from '../src/components/Settings/DiscoverNudgeBanner'
import { LensNudgeBanner } from '../src/components/Settings/LensNudgeBanner'

const OLD = Date.now() - SEVEN_DAYS_MS - 1000
const TEN_FOLLOWS = new Set(Array.from({ length: 10 }, (_, i) => `p${i}`))

function install(over: Partial<InstallPromptState> = {}): InstallPromptState {
  return {
    available: false,
    kind: 'unavailable',
    install: vi.fn(async () => 'accepted' as const),
    dismissed: false,
    setDismissed: vi.fn(),
    ...over,
  }
}

beforeEach(() => {
  useBootStore.setState({ identity: null })
  usePrefsStore.setState({ discover_nudge_dismissed: false, lens_nudge_dismissed: false })
  useFollowsStore.setState({ following: new Set() })
  useLayerStack.setState({ layers: [] })
  setUpdateVisible(false)
})

afterEach(() => cleanup())

const cards = () => document.querySelectorAll('[data-suggest]')

describe('17b — prova', () => {
  it('instalar (Android/desktop): "Instalar o drift" com Instalar', () => {
    const ip = install({ available: true, kind: 'native' })
    render(createElement(SuggestionSlot, { install: ip }))
    expect(screen.getByText('Instalar o drift')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Instalar' }))
    expect(ip.install).toHaveBeenCalledTimes(1)
  })

  it('no iPhone a ação vira "Como instalar" e abre o passo a passo', () => {
    const ip = install({ available: true, kind: 'ios-safari' })
    render(createElement(SuggestionSlot, { install: ip }))
    fireEvent.click(screen.getByRole('button', { name: 'Como instalar' }))
    expect(ip.install).not.toHaveBeenCalled()
    expect(useLayerStack.getState().layers.map((l) => l.id)).toEqual(['install'])
  })

  it('relays: identidade com mais de 7 dias mostra "Descubra outros relays"', () => {
    useBootStore.setState({ identity: { createdAt: OLD } })
    render(createElement(SuggestionSlot, { install: install() }))
    expect(cards()[0].getAttribute('data-suggest')).toBe('discover')
  })

  it('lente: mais de 7 dias, seguindo 10+, lente desligada, relays já dispensado', () => {
    useBootStore.setState({ identity: { createdAt: OLD } })
    usePrefsStore.setState({ discover_nudge_dismissed: true })
    useFollowsStore.setState({ following: TEN_FOLLOWS })
    render(createElement(SuggestionSlot, { install: install() }))
    expect(cards()[0].getAttribute('data-suggest')).toBe('lens')
  })

  it('regras puras: limites de 7 dias e 10 seguidos', () => {
    const base: SuggestionInputs = {
      installAvailable: false,
      identityCreatedAt: 0,
      now: SEVEN_DAYS_MS,
      discoverDismissed: true,
      lensDismissed: false,
      followsCount: 10,
      lensStrength: 0,
    }
    expect(pickSuggestion(base)).toBeNull() // exatamente 7 dias: ainda não
    expect(pickSuggestion({ ...base, now: SEVEN_DAYS_MS + 1 })).toBe('lens')
    expect(pickSuggestion({ ...base, now: SEVEN_DAYS_MS + 1, followsCount: 9 })).toBeNull()
    expect(pickSuggestion({ ...base, now: SEVEN_DAYS_MS + 1, lensStrength: 0.3 })).toBeNull()
    expect(pickSuggestion({ ...base, identityCreatedAt: null })).toBeNull()
  })
})

describe('17b — contraprova', () => {
  it('"Depois" no instalar esconde de vez (setDismissed persistido)', () => {
    const ip = install({ available: true, kind: 'native' })
    render(createElement(SuggestionSlot, { install: ip }))
    fireEvent.click(screen.getByRole('button', { name: 'Depois' }))
    expect(ip.setDismissed).toHaveBeenCalledWith(true)
    expect(ip.install).not.toHaveBeenCalled()
  })

  it('"Depois" nos relays grava a preferência e o cartão some', async () => {
    useBootStore.setState({ identity: { createdAt: OLD } })
    render(createElement(SuggestionSlot, { install: install() }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Depois' }))
    })
    expect(usePrefsStore.getState().discover_nudge_dismissed).toBe(true)
    expect(cards().length).toBe(0)
  })

  it('com todas as condições valendo, só um cartão aparece', () => {
    useBootStore.setState({ identity: { createdAt: OLD } })
    useFollowsStore.setState({ following: TEN_FOLLOWS })
    render(createElement(SuggestionSlot, { install: install({ available: true, kind: 'native' }) }))
    expect(cards().length).toBe(1)
    expect(cards()[0].getAttribute('data-suggest')).toBe('install')
  })

  it('os nomes antigos não empilham: Discover = cartão único, Lens = nada', () => {
    useBootStore.setState({ identity: { createdAt: OLD } })
    useFollowsStore.setState({ following: TEN_FOLLOWS })
    render(createElement('div', null, createElement(DiscoverNudgeBanner), createElement(LensNudgeBanner)))
    expect(cards().length).toBe(1)
  })

  it('some com tela aberta (layer) ou com o aviso de atualização', () => {
    useBootStore.setState({ identity: { createdAt: OLD } })
    render(createElement(SuggestionSlot, { install: install() }))
    expect(cards().length).toBe(1)
    act(() => setUpdateVisible(true))
    expect(cards().length).toBe(0)
    act(() => setUpdateVisible(false))
    act(() => useLayerStack.setState({ layers: [{ id: 'x', component: () => null }] }))
    expect(cards().length).toBe(0)
  })

  it('sem nenhuma condição, nada aparece', () => {
    render(createElement(SuggestionSlot, { install: install() }))
    expect(cards().length).toBe(0)
  })
})

describe('InstallSheet — substituto do InstallModal', () => {
  it('iPhone: passo a passo; "Não mostrar de novo" dispensa de vez', async () => {
    const { InstallSheet } = await import('../src/components/Suggest/InstallSheet')
    const ip = install({ available: true, kind: 'ios-safari' })
    const onClose = vi.fn()
    render(createElement(InstallSheet, { onClose, install: ip }))
    expect(screen.getByRole('list', { name: 'Como instalar no iPhone' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Instalar' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Não mostrar de novo' }))
    expect(ip.setDismissed).toHaveBeenCalledWith(true)
    expect(onClose).toHaveBeenCalled()
  })

  it('nativo: Instalar dispara o pedido do navegador', async () => {
    const { InstallSheet } = await import('../src/components/Suggest/InstallSheet')
    const ip = install({ available: true, kind: 'native' })
    const onClose = vi.fn()
    render(createElement(InstallSheet, { onClose, install: ip }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Instalar' }))
    })
    expect(ip.install).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalled()
    expect(ip.setDismissed).not.toHaveBeenCalled()
  })
})
