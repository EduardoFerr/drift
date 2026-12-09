// @vitest-environment jsdom
//
// v3.1 leva 3 — F87 Primeiros passos (design 11a–d).
// Prova: 4 telas (boas-vindas, gesto, chave, local); "Entrar no drift"
// persiste onboarding_done (não volta); a tela da chave só aparece sem
// backup; "Pular" em todas.
// Contraprova: Esc e fundo não fecham; Pular conclui.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'

const h = vi.hoisted(() => ({
  setPref: [] as [string, unknown][],
  dismissed: [] as string[][],
  caps: null as null | { hasBackup: boolean },
}))

vi.mock('../src/lib/prefs', async () => {
  const { create } = await import('zustand')
  const usePrefsStore = create(() => ({ onboarding_done: false, location_granularity: 'off' as string }))
  return {
    usePrefsStore,
    setPref: (k: string, v: unknown) => {
      h.setPref.push([k, v])
      usePrefsStore.setState({ [k]: v })
      return Promise.resolve()
    },
  }
})

vi.mock('../src/lib/capabilities', () => ({
  useCapabilitiesStore: (sel: (s: { caps: unknown }) => unknown) => sel({ caps: h.caps }),
  dismissRules: (ids: string[]) => {
    h.dismissed.push(ids)
    return Promise.resolve()
  },
}))

import { OnboardingOverlay } from '../src/components/Onboarding/OnboardingOverlay'
import { usePrefsStore } from '../src/lib/prefs'

beforeEach(() => {
  h.setPref = []
  h.dismissed = []
  h.caps = null
  usePrefsStore.setState({ onboarding_done: false, location_granularity: 'off' })
})

afterEach(() => cleanup())

function renderOnb() {
  const onClose = vi.fn()
  const onOpenIdentity = vi.fn()
  render(createElement(OnboardingOverlay, { onClose, onOpenIdentity }))
  return { onClose, onOpenIdentity }
}

const step = () => document.querySelector('[data-step]')?.getAttribute('data-step')

describe('11a–d — prova', () => {
  it('percorre as 4 telas e "Entrar no drift" persiste (não volta)', () => {
    const { onClose } = renderOnb()
    expect(step()).toBe('welcome')
    expect(screen.getByText('Ideia boa pega.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Começar' }))

    expect(step()).toBe('swipes')
    expect(screen.getByText('Arrastar só navega.')).toBeTruthy()
    expect(screen.getByText('Drift')).toBeTruthy()
    expect(screen.getByText('Sink')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Continuar' }))

    expect(step()).toBe('identity')
    expect(screen.getByText('Sua chave é sua conta.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Depois, em Configurações' }))

    expect(step()).toBe('location')
    expect(screen.getByText('Local fica desligado.')).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Entrar no drift' }))

    expect(onClose).toHaveBeenCalledTimes(1)
    expect(usePrefsStore.getState().onboarding_done).toBe(true)
    expect(h.setPref).toContainEqual(['onboarding_done', true])
    expect(h.dismissed[0]).toEqual(expect.arrayContaining(['welcome', 'swipes', 'identity', 'location']))
  })

  it('a tela da chave só aparece se não houver backup', () => {
    h.caps = { hasBackup: true, dismissedRuleIds: new Set() } as never
    renderOnb()
    fireEvent.click(screen.getByRole('button', { name: 'Começar' }))
    fireEvent.click(screen.getByRole('button', { name: 'Continuar' }))
    expect(step()).toBe('location')
    expect(screen.queryByText('Sua chave é sua conta.')).toBeNull()
  })

  it('"Pular" existe em todas as telas', () => {
    renderOnb()
    for (const next of ['Começar', 'Continuar', 'Depois, em Configurações']) {
      expect(screen.getByRole('button', { name: 'Pular' })).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: next }))
    }
    expect(step()).toBe('location')
    expect(screen.getByRole('button', { name: 'Pular' })).toBeTruthy()
  })

  it('local: escolher "Cidade" grava a preferência', () => {
    renderOnb()
    fireEvent.click(screen.getByRole('button', { name: 'Começar' }))
    fireEvent.click(screen.getByRole('button', { name: 'Continuar' }))
    fireEvent.click(screen.getByRole('button', { name: 'Depois, em Configurações' }))
    const off = screen.getByRole('radio', { name: 'Desligado' })
    expect(off.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByRole('radio', { name: 'Cidade' }))
    expect(h.setPref).toContainEqual(['location_granularity', 'city'])
    expect(screen.getByRole('radio', { name: 'Cidade' }).getAttribute('aria-checked')).toBe('true')
  })

  it('"Fazer backup agora" abre a chave e não deixa o onboarding voltar', () => {
    const { onOpenIdentity } = renderOnb()
    fireEvent.click(screen.getByRole('button', { name: 'Começar' }))
    fireEvent.click(screen.getByRole('button', { name: 'Continuar' }))
    fireEvent.click(screen.getByRole('button', { name: 'Fazer backup agora' }))
    expect(onOpenIdentity).toHaveBeenCalledTimes(1)
    expect(usePrefsStore.getState().onboarding_done).toBe(true)
  })

  it('gesto: Drift e Sink aparecem como botões (círculos), arrastar só navega', () => {
    renderOnb()
    fireEvent.click(screen.getByRole('button', { name: 'Começar' }))
    expect(screen.getByText(/Para cima, o próximo/)).toBeTruthy()
    expect(document.body.textContent).toMatch(/Você tem 5 segundos para desfazer/)
  })
})

describe('11a–d — contraprova', () => {
  it('Esc e toque no fundo não fecham', () => {
    const { onClose } = renderOnb()
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    fireEvent.click(screen.getByRole('dialog'))
    expect(onClose).not.toHaveBeenCalled()
    expect(step()).toBe('welcome')
    expect(usePrefsStore.getState().onboarding_done).toBe(false)
  })

  it('App empurra a camada sem Esc nem toque fora (dismiss: [])', () => {
    const app = readFileSync('src/App.tsx', 'utf8')
    expect(app).toMatch(/id: 'onboarding',\s*component: OnboardingOverlay,\s*dismiss: \[\]/)
  })

  it('Pular conclui (persiste) a partir de qualquer tela', () => {
    const { onClose } = renderOnb()
    fireEvent.click(screen.getByRole('button', { name: 'Começar' }))
    fireEvent.click(screen.getByRole('button', { name: 'Pular' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(usePrefsStore.getState().onboarding_done).toBe(true)
    expect(h.setPref).toContainEqual(['onboarding_done', true])
  })

  it('a boas-vindas é sempre escura; as outras seguem o tema', () => {
    renderOnb()
    expect(screen.getByRole('dialog').getAttribute('data-theme')).toBe('escuro')
    fireEvent.click(screen.getByRole('button', { name: 'Começar' }))
    expect(screen.getByRole('dialog').getAttribute('data-theme')).toBeNull()
  })
})

describe('Pular — contraprova de clique', () => {
  it('a linha do "Pular" fica acima do conteúdo que sobe com -mt-10', async () => {
    const { readFileSync } = await import('node:fs')
    const src = readFileSync('src/components/Onboarding/OnboardingOverlay.tsx', 'utf8')
    expect(src).toMatch(/relative z-10 flex min-h-11 items-center justify-end/)
  })
})
