// @vitest-environment jsdom
//
// v3.1 leva 3 — F05 Outra aba (design 14d).
// Prova: segunda aba com a mesma chave (boot em MULTI_TAB_CONFLICT) mostra
// 14d com "Usar aqui" / "Fechar esta aba"; "Usar aqui" pede a vez à outra
// aba e recarrega esta.
// Contraprova: Esc e toque fora não fecham.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { MultiTabModal } from '../src/components/UI/MultiTabModal'
import {
  listenForTabTakeover,
  requestTabTakeover,
  TAB_CHANNEL,
  TAKEOVER_RELOAD_MS,
} from '../src/components/Boot/tab-takeover'

// BroadcastChannel em memória (mesma "origem" = mesmo processo de teste).
class FakeChannel {
  static all: FakeChannel[] = []
  onmessage: ((ev: MessageEvent) => void) | null = null
  closed = false
  constructor(public name: string) {
    FakeChannel.all.push(this)
  }
  postMessage(data: unknown) {
    for (const c of FakeChannel.all) {
      if (c !== this && !c.closed && c.name === this.name) c.onmessage?.({ data } as MessageEvent)
    }
  }
  close() {
    this.closed = true
  }
}

let reload: ReturnType<typeof vi.fn>

beforeEach(() => {
  vi.useFakeTimers()
  FakeChannel.all = []
  vi.stubGlobal('BroadcastChannel', FakeChannel)
  reload = vi.fn()
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...window.location, reload, replace: vi.fn() },
  })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('14d — prova', () => {
  it('App mostra MultiTabModal quando o boot acusa MULTI_TAB_CONFLICT', () => {
    const app = readFileSync('src/App.tsx', 'utf8')
    expect(app).toMatch(/boot\.error === 'MULTI_TAB_CONFLICT'[\s\S]{0,40}<MultiTabModal \/>/)
  })

  it('mostra o texto do design e as duas saídas', () => {
    render(createElement(MultiTabModal))
    const dlg = screen.getByRole('alertdialog')
    expect(dlg.getAttribute('aria-modal')).toBe('true')
    expect(screen.getByText('O drift já está aberto em outra aba.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Usar aqui (a outra aba para)' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Fechar esta aba' })).toBeTruthy()
  })

  it('"Usar aqui" avisa a outra aba e recarrega esta', () => {
    const otherTabStopped = vi.fn()
    const stopListening = listenForTabTakeover(otherTabStopped)
    render(createElement(MultiTabModal))
    fireEvent.click(screen.getByRole('button', { name: 'Usar aqui (a outra aba para)' }))
    expect(otherTabStopped).toHaveBeenCalledTimes(1)
    expect(reload).not.toHaveBeenCalled()
    vi.advanceTimersByTime(TAKEOVER_RELOAD_MS)
    expect(reload).toHaveBeenCalledTimes(1)
    stopListening()
  })

  it('o canal tem nome fixo e mensagens de outro tipo são ignoradas', () => {
    const stop = vi.fn()
    listenForTabTakeover(stop)
    new FakeChannel(TAB_CHANNEL).postMessage({ type: 'outra-coisa' })
    expect(stop).not.toHaveBeenCalled()
    expect(requestTabTakeover()).toBe(true)
    expect(stop).toHaveBeenCalledTimes(1)
  })
})

describe('14d — contraprova', () => {
  it('Esc não fecha', () => {
    render(createElement(MultiTabModal))
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' })
    expect(screen.getByRole('alertdialog')).toBeTruthy()
    expect(reload).not.toHaveBeenCalled()
  })

  it('toque fora não fecha', () => {
    render(createElement(MultiTabModal))
    const backdrop = screen.getByRole('alertdialog').parentElement!
    fireEvent.click(backdrop)
    fireEvent.pointerDown(backdrop)
    expect(screen.getByRole('alertdialog')).toBeTruthy()
  })

  it('"Fechar esta aba" que o navegador recusa avisa, sem recarregar', () => {
    const close = vi.spyOn(window, 'close').mockImplementation(() => {})
    render(createElement(MultiTabModal))
    fireEvent.click(screen.getByRole('button', { name: 'Fechar esta aba' }))
    expect(close).toHaveBeenCalled()
    act(() => {
      vi.advanceTimersByTime(400)
    })
    expect(screen.getByText(/O navegador não deixou fechar/)).toBeTruthy()
    expect(reload).not.toHaveBeenCalled()
  })
})
