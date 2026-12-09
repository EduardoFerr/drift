// @vitest-environment jsdom
//
// v3.1 leva 3 — 14e Atualização (ref 41).
// Prova: com SW novo em espera aparece o cartão "Nova versão disponível ·
// Nada muda sem você aceitar." com "Mais tarde" e "Atualizar"; Atualizar
// aplica. Enquanto ele está na tela, as sugestões se recolhem.
// Contraprova: sem SW novo nada aparece; "Mais tarde" não aplica.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { UpdateCard } from '../src/components/Suggest/UpdateCard'
import { useSuggestSlotStore } from '../src/components/Suggest/suggest-store'

afterEach(() => cleanup())

describe('14e — prova', () => {
  it('mostra o cartão com o texto do design; Atualizar aplica', () => {
    const onUpdate = vi.fn()
    const onLater = vi.fn()
    render(createElement(UpdateCard, { visible: true, onUpdate, onLater }))
    expect(screen.getByText('Nova versão disponível')).toBeTruthy()
    expect(screen.getByText('Nada muda sem você aceitar.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar' }))
    expect(onUpdate).toHaveBeenCalledTimes(1)
    expect(onLater).not.toHaveBeenCalled()
  })

  it('UpdatePrompt avisa o espaço de sugestões enquanto está na tela', () => {
    const src = readFileSync('src/components/UI/UpdatePrompt.tsx', 'utf8')
    expect(src).toMatch(/setUpdateVisible\(needRefresh\)/)
    expect(useSuggestSlotStore.getState().updateVisible).toBe(false)
  })

  it('consentimento explícito: só aplica por updateServiceWorker no toque', () => {
    const src = readFileSync('src/components/UI/UpdatePrompt.tsx', 'utf8')
    expect(src).toMatch(/onUpdate=\{\(\) => void updateServiceWorker\(true\)\}/)
    expect(src).not.toMatch(/useEffect\([^)]*updateServiceWorker/)
  })
})

describe('14e — contraprova', () => {
  it('sem versão nova, nada aparece', () => {
    render(createElement(UpdateCard, { visible: false, onUpdate: () => {}, onLater: () => {} }))
    expect(document.querySelector('[data-suggest="update"]')).toBeNull()
  })

  it('"Mais tarde" não aplica', () => {
    const onUpdate = vi.fn()
    const onLater = vi.fn()
    render(createElement(UpdateCard, { visible: true, onUpdate, onLater }))
    fireEvent.click(screen.getByRole('button', { name: 'Mais tarde' }))
    expect(onLater).toHaveBeenCalledTimes(1)
    expect(onUpdate).not.toHaveBeenCalled()
  })

  it('sem o estilo antigo (borda accent à esquerda, texto de manifesto)', () => {
    const src = readFileSync('src/components/UI/UpdatePrompt.tsx', 'utf8')
    expect(src).not.toMatch(/border-l-drift-accent/)
    expect(src).not.toMatch(/Atualizar agora/)
  })
})
