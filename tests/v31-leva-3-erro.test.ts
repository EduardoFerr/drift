// @vitest-environment jsdom
//
// v3.1 leva 3 — F06–F07 Erro + apagar em 2 etapas (design 14c/14f).
// Prova: erro mostra "Algo quebrou nesta tela." com Recarregar, Copiar
// detalhes e "Apagar tudo deste aparelho…"; o passo 1 pede copiar a chave
// e marcar "Guardei minha chave"; o passo 2 apaga inclusive a chave.
// Contraprova: Recarregar e Copiar não apagam nada; Continuar desabilitado
// sem a caixa marcada.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

vi.mock('../src/lib/identity', () => ({
  exportIdentity: async () => ({ nsecBech32: 'nsec1chavedeteste' }),
}))

import { AppErrorBoundary, componentFromStack } from '../src/components/UI/AppErrorBoundary'

function Boom(): never {
  throw new TypeError("cannot read 'tags'")
}

let reload: ReturnType<typeof vi.fn>
let writeText: ReturnType<typeof vi.fn>
let deleteDatabase: ReturnType<typeof vi.fn>

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  reload = vi.fn()
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...window.location, reload },
  })
  writeText = vi.fn(async () => {})
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  deleteDatabase = vi.fn()
  vi.stubGlobal('indexedDB', {
    databases: async () => [{ name: 'drift-keys' }],
    deleteDatabase,
  })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function renderBroken() {
  return render(createElement(AppErrorBoundary, null, createElement(Boom)))
}

describe('14c — prova', () => {
  it('mostra o erro com as três saídas e o detalhe técnico', () => {
    renderBroken()
    expect(screen.getByText('Algo quebrou nesta tela.')).toBeTruthy()
    expect(screen.getByText('Seus posts e sua chave estão salvos. Recarregar costuma resolver.')).toBeTruthy()
    expect(screen.getByText(/TypeError: cannot read 'tags'/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Recarregar' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Copiar detalhes' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Apagar tudo deste aparelho…' })).toBeTruthy()
  })

  it('nomeia o componente onde quebrou', () => {
    expect(componentFromStack('\n    at Boom (http://x/a.tsx:1:1)\n    at AppErrorBoundary')).toBe('Boom')
    expect(componentFromStack('\n    in PostViewer\n    in div')).toBe('PostViewer')
    expect(componentFromStack(null)).toBe(null)
  })
})

describe('14c — contraprova', () => {
  it('Recarregar só recarrega: nada é apagado', () => {
    renderBroken()
    fireEvent.click(screen.getByRole('button', { name: 'Recarregar' }))
    expect(reload).toHaveBeenCalledTimes(1)
    expect(deleteDatabase).not.toHaveBeenCalled()
  })

  it('Copiar detalhes só copia: nada é apagado nem recarregado', async () => {
    renderBroken()
    fireEvent.click(screen.getByRole('button', { name: 'Copiar detalhes' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Detalhes copiados' })).toBeTruthy())
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(String(writeText.mock.calls[0][0])).toContain("TypeError: cannot read 'tags'")
    expect(deleteDatabase).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
  })
})

describe('14f — apagar em 2 etapas', () => {
  it('passo 1: copiar a chave; Continuar desabilitado até marcar "Guardei minha chave"', async () => {
    renderBroken()
    fireEvent.click(screen.getByRole('button', { name: 'Apagar tudo deste aparelho…' }))
    const sheet = screen.getByRole('alertdialog')
    expect(sheet.textContent).toContain('Passo 1 de 2')
    expect(sheet.textContent).toContain('Antes, copie sua chave.')

    const cont = screen.getByRole('button', { name: 'Continuar' }) as HTMLButtonElement
    expect(cont.disabled).toBe(true)
    fireEvent.click(cont)
    expect(screen.getByRole('alertdialog').textContent).toContain('Passo 1 de 2')

    const copy = await screen.findByRole('button', { name: 'Copiar minha chave' })
    fireEvent.click(copy)
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('nsec1chavedeteste'))
    expect(cont.disabled).toBe(true) // copiar não basta: tem que marcar

    fireEvent.click(screen.getByRole('checkbox', { name: 'Guardei minha chave em outro lugar' }))
    expect(cont.disabled).toBe(false)
    expect(deleteDatabase).not.toHaveBeenCalled()
  })

  it('passo 2 apaga inclusive a chave e recarrega', async () => {
    renderBroken()
    fireEvent.click(screen.getByRole('button', { name: 'Apagar tudo deste aparelho…' }))
    await screen.findByRole('button', { name: 'Copiar minha chave' })
    fireEvent.click(screen.getByRole('checkbox', { name: 'Guardei minha chave em outro lugar' }))
    fireEvent.click(screen.getByRole('button', { name: 'Continuar' }))
    expect(screen.getByRole('alertdialog').textContent).toContain('Passo 2 de 2')
    expect(deleteDatabase).not.toHaveBeenCalled()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Apagar tudo, inclusive a chave' }))
    })
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    expect(deleteDatabase).toHaveBeenCalledWith('drift-keys')
  })

  it('Cancelar no passo 2 não apaga e volta ao 14c', async () => {
    renderBroken()
    fireEvent.click(screen.getByRole('button', { name: 'Apagar tudo deste aparelho…' }))
    await screen.findByRole('button', { name: 'Copiar minha chave' })
    fireEvent.click(screen.getByRole('checkbox', { name: 'Guardei minha chave em outro lugar' }))
    fireEvent.click(screen.getByRole('button', { name: 'Continuar' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(deleteDatabase).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
  })

  it('reabrir o 14f começa com a caixa desmarcada', async () => {
    renderBroken()
    fireEvent.click(screen.getByRole('button', { name: 'Apagar tudo deste aparelho…' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Guardei minha chave em outro lugar' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    fireEvent.click(screen.getByRole('button', { name: 'Apagar tudo deste aparelho…' }))
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false)
    expect((screen.getByRole('button', { name: 'Continuar' }) as HTMLButtonElement).disabled).toBe(true)
    await screen.findByRole('button', { name: 'Copiar minha chave' })
  })
})
