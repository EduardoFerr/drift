// @vitest-environment jsdom
/**
 * Redesign v3.1 — leva 2: folha "Chegou por" no visual v3.1 e conteúdo
 * fechado pelo aviso fora do alcance do leitor de tela.
 * Prova: título e botões em caixa normal; "Não trazer mais por X" grava,
 * anuncia e passa o foco para "Desfazer"; fechar depois de mudar atualiza
 * o feed; Esc fecha. Conteúdo fechado fica aria-hidden + inert.
 * Contraprova: fechar sem mudar não mexe no feed; singular ≠ plural;
 * nenhum "contágio" no texto; sem caixa-alta forçada.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createElement } from 'react'
import { readFileSync } from 'node:fs'
import { render, cleanup, fireEvent, act, screen } from '@testing-library/react'

vi.mock('../src/lib/feed', () => ({ holdFeed: vi.fn(() => () => {}), invalidateFeed: vi.fn() }))
vi.mock('../src/lib/contagion-data', () => ({ setNoBring: vi.fn(async () => {}) }))
vi.mock('../src/components/Post/ContagionViaChip', async () => {
  const { createElement: h } = await import('react')
  return { PersonNameKey: ({ pub }: { pub: string }) => h('span', null, `Ana ${pub.slice(0, 4)}`) }
})

import { ContagionViaSheet } from '../src/components/Post/ContagionViaSheet'
import { invalidateFeed } from '../src/lib/feed'
import { setNoBring } from '../src/lib/contagion-data'

const A = 'a'.repeat(64)
const B = 'b'.repeat(64)

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function open(vias: string[] = [A]) {
  const onClose = vi.fn()
  render(createElement(ContagionViaSheet, { vias, onClose }))
  return onClose
}

describe('Folha "Chegou por" — prova', () => {
  it('título e texto em caixa normal; nomeia a aba pelo nome público', () => {
    open()
    expect(screen.getByRole('heading', { name: 'Chegou por' })).toBeTruthy()
    const text = screen.getByTestId('via-sheet').textContent ?? ''
    expect(text).toContain('Esta pessoa deu drift neste post')
    expect(text).toContain('Configurações › Pessoas e listas › Não trazem')
    expect(text).toContain('menu ⋯')
  })

  it('"Não trazer mais por X" grava, anuncia e leva o foco a "Desfazer"; desfazer volta', async () => {
    open()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Não trazer mais por Ana aaaa/ }))
    })
    expect(setNoBring).toHaveBeenCalledWith(A, true)
    expect(screen.getByRole('status').textContent).toMatch(/^Pronto: Ana aaaa não traz mais posts/)
    const undo = screen.getByRole('button', { name: 'Desfazer' })
    expect(document.activeElement).toBe(undo)
    await act(async () => {
      fireEvent.click(undo)
    })
    expect(setNoBring).toHaveBeenLastCalledWith(A, false)
    expect(screen.getByRole('status').textContent).toMatch(/^Desfeito: Ana aaaa volta a trazer/)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Não trazer mais por/ }))
  })

  it('fechar depois de mudar atualiza o feed uma vez', async () => {
    const onClose = open()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Não trazer mais por/ }))
    })
    fireEvent.click(screen.getByRole('button', { name: 'Fechar' }))
    expect(invalidateFeed).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('Esc fecha a folha', () => {
    const onClose = open()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('duas pessoas: plural e um botão por pessoa', () => {
    open([A, B])
    const text = screen.getByTestId('via-sheet').textContent ?? ''
    expect(text).toContain('Estas pessoas deram drift neste post')
    expect(screen.getAllByRole('button', { name: /^Não trazer mais por/ })).toHaveLength(2)
  })
})

describe('Folha "Chegou por" — contraprova', () => {
  it('fechar sem mudar nada não mexe no feed', () => {
    const onClose = open()
    fireEvent.click(screen.getByRole('button', { name: 'Fechar' }))
    expect(invalidateFeed).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('uma pessoa não usa o plural', () => {
    open([A])
    expect(screen.getByTestId('via-sheet').textContent).not.toContain('Estas pessoas')
  })

  it('nenhum "contágio" no texto e nenhuma caixa-alta forçada', () => {
    open([A, B])
    expect(screen.getByTestId('via-sheet').textContent).not.toMatch(/contágio/i)
    const src = readFileSync('src/components/Post/ContagionViaSheet.tsx', 'utf8')
    expect(src).not.toMatch(/\buppercase\b/)
    expect(src).not.toMatch(/tracking-meta/)
  })
})

describe('Conteúdo fechado pelo aviso', () => {
  const PV = readFileSync('src/components/Post/PostViewer.tsx', 'utf8')
  it('prova: enquanto fechado, o conteúdo fica aria-hidden e inert', () => {
    expect(PV).toMatch(/aria-hidden=\{!revealed \|\| undefined\}/)
    expect(PV).toMatch(/inert=\{!revealed \? '' : undefined\}/)
  })
  it('contraprova: o aviso (com Mostrar/Pular) fica fora do bloco escondido', () => {
    const hidden = PV.indexOf('aria-hidden={!revealed || undefined}')
    const gate = PV.indexOf('<ContentWarningGate', hidden)
    const closeDiv = PV.lastIndexOf('</div>', gate)
    // o </div> do bloco escondido vem antes do aviso
    expect(closeDiv).toBeGreaterThan(hidden)
    expect(gate).toBeGreaterThan(closeDiv)
  })
})
