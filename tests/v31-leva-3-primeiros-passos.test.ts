// @vitest-environment jsdom
//
// v3.1 leva 3 — F87 Primeiros passos (design 11a–d).
// Prova: 5 telas (boas-vindas, gesto, local, data da conta, chave);
// "Entrar no drift" persiste onboarding_done (não volta); a tela da chave
// só aparece sem backup e é a última; "Pular" em todas.
// UX v3.1 itens 9 e 6: quem faz o backup já passou pelo local e pela data
// da conta; "Já tenho uma chave" abre a aba Importar; o registro no
// Bitcoin aparece como escolha explicada (padrão ligado).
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
  const usePrefsStore = create(() => ({
    onboarding_done: false,
    location_granularity: 'off' as string,
    ots_stamping_enabled: true,
  }))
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
  usePrefsStore.setState({ onboarding_done: false, location_granularity: 'off', ots_stamping_enabled: true })
})

afterEach(() => cleanup())

function renderOnb() {
  const onClose = vi.fn()
  const onOpenIdentity = vi.fn()
  render(createElement(OnboardingOverlay, { onClose, onOpenIdentity }))
  return { onClose, onOpenIdentity }
}

const step = () => document.querySelector('[data-step]')?.getAttribute('data-step')

const toIdentity = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Começar' }))
  fireEvent.click(screen.getByRole('button', { name: 'Continuar' }))
  fireEvent.click(screen.getByRole('button', { name: 'Continuar' }))
  fireEvent.click(screen.getByRole('button', { name: 'Continuar' }))
}

describe('11a–d — prova', () => {
  it('percorre as 5 telas e "Depois, em Ajustes" na chave conclui (não volta)', () => {
    const { onClose, onOpenIdentity } = renderOnb()
    expect(step()).toBe('welcome')
    expect(screen.getByText('Ideia boa pega.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Começar' }))

    expect(step()).toBe('swipes')
    expect(screen.getByText('Arrastar só navega.')).toBeTruthy()
    expect(screen.getByText('Drift')).toBeTruthy()
    expect(screen.getByText('Sink')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Continuar' }))

    expect(step()).toBe('location')
    expect(screen.getByText('Local fica desligado.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Continuar' }))

    expect(step()).toBe('stamp')
    expect(screen.getByText('Registrar a data da sua conta.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Continuar' }))

    expect(step()).toBe('identity')
    expect(screen.getByText('Sua chave é sua conta.')).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Depois, em Ajustes' }))

    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onOpenIdentity).not.toHaveBeenCalled()
    expect(usePrefsStore.getState().onboarding_done).toBe(true)
    expect(h.setPref).toContainEqual(['onboarding_done', true])
    expect(h.dismissed[0]).toEqual(expect.arrayContaining(['welcome', 'swipes', 'identity', 'location']))
  })

  it('a tela da chave só aparece se não houver backup; sem ela, a data da conta conclui', () => {
    h.caps = { hasBackup: true, dismissedRuleIds: new Set() } as never
    const { onClose } = renderOnb()
    fireEvent.click(screen.getByRole('button', { name: 'Começar' }))
    fireEvent.click(screen.getByRole('button', { name: 'Continuar' }))
    expect(step()).toBe('location')
    fireEvent.click(screen.getByRole('button', { name: 'Continuar' }))
    expect(step()).toBe('stamp')
    fireEvent.click(screen.getByRole('button', { name: 'Entrar no drift' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('Sua chave é sua conta.')).toBeNull()
  })

  it('"Pular" existe em todas as telas', () => {
    renderOnb()
    for (const next of ['Começar', 'Continuar', 'Continuar', 'Continuar']) {
      expect(screen.getByRole('button', { name: 'Pular' })).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: next }))
    }
    expect(step()).toBe('identity')
    expect(screen.getByRole('button', { name: 'Pular' })).toBeTruthy()
  })

  it('local: escolher "Cidade" grava a preferência; o texto não cita opção que não existe aqui', () => {
    renderOnb()
    fireEvent.click(screen.getByRole('button', { name: 'Começar' }))
    fireEvent.click(screen.getByRole('button', { name: 'Continuar' }))
    expect(step()).toBe('location')
    expect(screen.queryByRole('radio', { name: /exato/i })).toBeNull()
    expect(document.body.textContent).toMatch(/desligado, país ou cidade/)
    const off = screen.getByRole('radio', { name: 'Desligado' })
    expect(off.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByRole('radio', { name: 'Cidade' }))
    expect(h.setPref).toContainEqual(['location_granularity', 'city'])
    expect(screen.getByRole('radio', { name: 'Cidade' }).getAttribute('aria-checked')).toBe('true')
  })

  it('"Fazer backup agora" vem depois do local e da data: abre a aba Backup e conclui', () => {
    const { onOpenIdentity } = renderOnb()
    toIdentity()
    // Quem escolhe o backup já passou pelas escolhas de privacidade.
    expect(h.setPref.length).toBe(0)
    fireEvent.click(screen.getByRole('button', { name: 'Fazer backup agora' }))
    expect(onOpenIdentity).toHaveBeenCalledWith('backup')
    expect(usePrefsStore.getState().onboarding_done).toBe(true)
  })

  it('"Já tenho uma chave" abre a aba Importar', () => {
    const { onOpenIdentity } = renderOnb()
    toIdentity()
    fireEvent.click(screen.getByRole('button', { name: /Já tenho uma chave/ }))
    expect(onOpenIdentity).toHaveBeenCalledWith('import')
    expect(usePrefsStore.getState().onboarding_done).toBe(true)
  })

  it('a chave tem 2 saídas principais (backup e importar), não 3 botões para o mesmo lugar', () => {
    renderOnb()
    toIdentity()
    expect(screen.queryByText('Guardar um backup')).toBeNull()
    expect(screen.getAllByRole('button', { name: /backup/i })).toHaveLength(1)
  })

  it('data da conta: a escolha aparece ligada por padrão, explicada, e desligar grava', () => {
    renderOnb()
    fireEvent.click(screen.getByRole('button', { name: 'Começar' }))
    fireEvent.click(screen.getByRole('button', { name: 'Continuar' }))
    fireEvent.click(screen.getByRole('button', { name: 'Continuar' }))
    expect(step()).toBe('stamp')
    const sw = screen.getByRole('switch', { name: 'Registrar a data no Bitcoin' })
    expect(sw.getAttribute('aria-checked')).toBe('true')
    expect(document.body.textContent).toMatch(/veem\s+seu IP/)
    expect(document.body.textContent).toMatch(/Ajustes › Privacidade/)
    fireEvent.click(sw)
    expect(h.setPref).toContainEqual(['ots_stamping_enabled', false])
    expect(screen.getByRole('switch', { name: 'Registrar a data no Bitcoin' }).getAttribute('aria-checked')).toBe('false')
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
