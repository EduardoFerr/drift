// @vitest-environment jsdom
//
// v3.1 leva 3 — F01–F04 Abertura (design 14a/14b).
// Prova: rede sem resposta por 8 s mostra 14b com "Rede · nenhum relay
// respondeu" e "Abrir sem conexão".
// Contraprova: abrindo em menos de 8 s a lista nunca aparece; "Tentar de
// novo" não apaga nada. reduced-motion: símbolo estático.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { BootState } from '../src/lib/bootstrap'

vi.mock('../src/lib/sync', () => ({
  useSyncStore: (sel: (s: { eventsReceived: number }) => unknown) => sel({ eventsReceived: 0 }),
}))

import { BootScreen } from '../src/components/Boot/BootScreen'
import { BOOT_SLOW_MS, describeBoot } from '../src/components/Boot/boot-checks'

const BASE: BootState = {
  step: 'idle',
  error: null,
  isolated: true,
  hasOpfs: true,
  storage: null,
  identity: null,
  relays: null,
  devSeedActive: false,
  seedProgress: null,
  dbProgress: null,
  dbSlow: false,
  degradedReasons: [],
}

const IDENTITY = { npub: 'ab', npubBech32: 'npub1x', createdAt: 0 } as unknown as BootState['identity']

/** Banco e chave prontos; rede ainda sem resposta (etapa sync). */
const NET_WAITING: BootState = { ...BASE, step: 'sync', storage: 'opfs', identity: IDENTITY }

let reload: ReturnType<typeof vi.fn>
let replace: ReturnType<typeof vi.fn>
let storageClear: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.useFakeTimers()
  reload = vi.fn()
  replace = vi.fn()
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...window.location, href: 'http://localhost/', reload, replace },
  })
  storageClear = vi.spyOn(Storage.prototype, 'clear')
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }) as unknown as typeof window.matchMedia
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  storageClear.mockRestore()
})

describe('14b — prova', () => {
  it('8 s com a rede sem resposta: "Rede · nenhum relay respondeu" e "Abrir sem conexão"', () => {
    const onOpenOffline = vi.fn()
    render(createElement(BootScreen, { state: NET_WAITING, onOpenOffline }))
    act(() => {
      vi.advanceTimersByTime(BOOT_SLOW_MS)
    })
    expect(screen.getByText('A rede está demorando.')).toBeTruthy()
    const net = document.querySelector('[data-check="net"]')!
    expect(net.textContent).toContain('Rede')
    expect(net.textContent).toContain('nenhum relay respondeu')
    const open = screen.getByRole('button', { name: 'Abrir sem conexão' })
    fireEvent.click(open)
    expect(onOpenOffline).toHaveBeenCalledTimes(1)
  })

  it('relays medidos e todos falharam também mostram "nenhum relay respondeu"', () => {
    const r = describeBoot(
      { ...NET_WAITING, step: 'relays', relays: [{ url: 'wss://a', ok: false, latencyMs: null }] as BootState['relays'] },
      true,
    )
    expect(r.checks.find((c) => c.id === 'net')).toMatchObject({ value: 'nenhum relay respondeu', tone: 'alert' })
  })

  it('boot com erro mostra a 14b na hora, com a mensagem técnica', () => {
    render(createElement(BootScreen, { state: { ...BASE, step: 'error', error: 'falhou X' } }))
    expect(screen.getByText('O drift não abriu.')).toBeTruthy()
    expect(screen.getByText('falhou X')).toBeTruthy()
    // Sem banco e chave não há "Abrir sem conexão".
    expect(screen.queryByRole('button', { name: 'Abrir sem conexão' })).toBeNull()
  })
})

describe('14a/14b — contraprova', () => {
  it('antes de 8 s só a abertura: nenhuma lista de checks', () => {
    render(createElement(BootScreen, { state: NET_WAITING, onOpenOffline: () => {} }))
    act(() => {
      vi.advanceTimersByTime(BOOT_SLOW_MS - 1)
    })
    expect(screen.getByRole('status').textContent).toBe('Conectando…')
    expect(document.querySelector('[data-check]')).toBeNull()
    expect(screen.queryByText(/nenhum relay respondeu/)).toBeNull()
    // Lista mono antiga (◌✓◐✗) não existe mais.
    expect(document.body.textContent).not.toMatch(/[◌✓◐✗]/)
  })

  it('"Tentar de novo" só recarrega: não apaga nada', () => {
    render(createElement(BootScreen, { state: NET_WAITING, onOpenOffline: () => {} }))
    act(() => {
      vi.advanceTimersByTime(BOOT_SLOW_MS)
    })
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }))
    expect(reload).toHaveBeenCalledTimes(1)
    expect(replace).not.toHaveBeenCalled()
    expect(storageClear).not.toHaveBeenCalled()
  })

  it('apagar dados pede confirmação; Cancelar não apaga', () => {
    render(createElement(BootScreen, { state: { ...BASE, step: 'error', error: 'x' } }))
    fireEvent.click(screen.getByRole('button', { name: /Mais opções/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Apagar dados deste aparelho…' }))
    expect(screen.getByText(/Apagar tudo, inclusive a chave\?/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(storageClear).not.toHaveBeenCalled()
    expect(replace).not.toHaveBeenCalled()
  })

  it('"Abrir sem conexão" não aparece se a chave ainda não carregou', () => {
    const r = describeBoot({ ...BASE, step: 'db', dbSlow: true }, true)
    expect(r.view).toBe('slow')
    expect(r.canOpenOffline).toBe(false)
    expect(r.title).toBe('Está demorando para abrir.')
  })
})

describe('14a — reduced-motion', () => {
  it('com prefers-reduced-motion o símbolo é estático (sem gerações animadas)', () => {
    window.matchMedia = vi.fn().mockReturnValue({
      matches: true,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as typeof window.matchMedia
    render(createElement(BootScreen, { state: NET_WAITING }))
    const svg = document.querySelector('svg.drift-sp')!
    expect(svg.getAttribute('data-still')).toBe('true')
    expect(svg.querySelectorAll('.l2, .n2, .l1, .n1, .sk').length).toBe(0)
  })

  it('sem reduced-motion o símbolo anima (raios, pontas, propagação)', () => {
    render(createElement(BootScreen, { state: NET_WAITING }))
    const svg = document.querySelector('svg.drift-sp')!
    expect(svg.getAttribute('data-still')).toBe('false')
    expect(svg.querySelectorAll('.l1').length).toBe(7)
    expect(svg.querySelectorAll('.l2').length).toBeGreaterThan(0)
  })
})
