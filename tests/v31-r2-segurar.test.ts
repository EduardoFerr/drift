// @vitest-environment jsdom
/**
 * Rodada 2 · F1 · D5 — segurar o post: anel em vez da "gota".
 *
 * Prova: segurar 500 ms completa uma vez só (abre o menu); o anel tem
 * 64 px, r = 26, dasharray 163,4 e é aria-hidden.
 * Contraprova: mexer 11 px antes cancela; soltar em 499 ms cancela; o
 * hook useLiquidRipple não existe nem é importado; preferência antiga
 * `liquid_ripple='1'` no SQLite não lança e não aparece nas prefs; o CSS
 * do anel não usa filtro.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { render, cleanup } from '@testing-library/react'

const { execMock, runMock } = vi.hoisted(() => ({ execMock: vi.fn(), runMock: vi.fn() }))
vi.mock('../src/lib/db', () => ({ db: { exec: execMock, run: runMock, get: vi.fn(async () => null) } }))

import { createHold, HOLD_MS, HOLD_SLOP_PX, HOLD_CANCEL_FADE_MS } from '../src/lib/hold-gesture'
import { HoldRing } from '../src/components/Post/HoldRing'

function makeHold() {
  const onComplete = vi.fn()
  const onCancel = vi.fn()
  const hold = createHold<ReturnType<typeof setTimeout>>({
    onComplete,
    onCancel,
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (id) => clearTimeout(id),
  })
  return { hold, onComplete, onCancel }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  cleanup()
})

describe('D5 · segurar — prova', () => {
  it('constantes do desenho: 500 ms, 10 px, some em 120 ms', () => {
    expect(HOLD_MS).toBe(500)
    expect(HOLD_SLOP_PX).toBe(10)
    expect(HOLD_CANCEL_FADE_MS).toBe(120)
  })

  it('segurar 500 ms completa exatamente uma vez', () => {
    const { hold, onComplete, onCancel } = makeHold()
    hold.down(100, 100)
    expect(hold.active).toBe(true)
    vi.advanceTimersByTime(499)
    expect(onComplete).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(onComplete).toHaveBeenCalledTimes(1)
    expect(hold.active).toBe(false)
    // soltar depois de completar não cancela nem completa de novo
    hold.up()
    vi.advanceTimersByTime(2000)
    expect(onComplete).toHaveBeenCalledTimes(1)
    expect(onCancel).not.toHaveBeenCalled()
  })

  it('mexer até 10 px (folga) não cancela', () => {
    const { hold, onComplete } = makeHold()
    hold.down(0, 0)
    hold.move(6, 8) // 10 px
    vi.advanceTimersByTime(HOLD_MS)
    expect(onComplete).toHaveBeenCalledTimes(1)
  })

  it('o anel: 64 px, r 26, dasharray 163,4, aria-hidden, posicionado no toque', () => {
    const { getByTestId } = render(createElement(HoldRing, { x: 100, y: 50, phase: 'filling', reduced: false }))
    const svg = getByTestId('hold-ring')
    expect(svg.getAttribute('aria-hidden')).toBe('true')
    expect(svg.getAttribute('width')).toBe('64')
    expect(svg.style.left).toBe('68px')
    expect(svg.style.top).toBe('18px')
    const arc = svg.querySelector('.hold-ring__arc')!
    expect(arc.getAttribute('r')).toBe('26')
    expect(arc.getAttribute('stroke-dasharray')).toBe('163.4')
  })

  it('PostViewer: completar vibra e abre o menu; o card vai a 98 %', () => {
    const pv = readFileSync('src/components/Post/PostViewer.tsx', 'utf8')
    expect(pv).toMatch(/navigator\.vibrate\?\.\(20\)\s*\n\s*setShowActionsMenu\(true\)/)
    expect(pv).toMatch(/'scale\(0\.98\)'/)
    expect(pv).toMatch(/<HoldRing /)
  })
})

describe('D5 · segurar — contraprova', () => {
  it('mexer 11 px antes de 500 ms cancela e o menu não abre', () => {
    const { hold, onComplete, onCancel } = makeHold()
    hold.down(0, 0)
    vi.advanceTimersByTime(200)
    hold.move(11, 0)
    expect(onCancel).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(2000)
    expect(onComplete).not.toHaveBeenCalled()
  })

  it('soltar em 499 ms cancela', () => {
    const { hold, onComplete, onCancel } = makeHold()
    hold.down(0, 0)
    vi.advanceTimersByTime(499)
    hold.up()
    vi.advanceTimersByTime(2000)
    expect(onComplete).not.toHaveBeenCalled()
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('cancelado, o anel fica com data-phase="cancel" (opacity some em 120 ms no CSS)', () => {
    const { getByTestId } = render(createElement(HoldRing, { x: 0, y: 0, phase: 'cancel', reduced: false }))
    expect(getByTestId('hold-ring').getAttribute('data-phase')).toBe('cancel')
    const css = readFileSync('src/styles/ripple.css', 'utf8')
    expect(css).toMatch(/\.hold-ring\[data-phase='cancel'\]\s*\{\s*opacity:\s*0;/)
  })

  it('reduced-motion: o anel não enche, só muda de cor', () => {
    const { getByTestId } = render(createElement(HoldRing, { x: 0, y: 0, phase: 'filling', reduced: true }))
    expect(getByTestId('hold-ring').getAttribute('class')).toContain('hold-ring--reduced')
    const css = readFileSync('src/styles/ripple.css', 'utf8')
    const reduced = css.slice(css.indexOf('.hold-ring--reduced .hold-ring__arc'))
    expect(reduced).toMatch(/stroke-dashoffset:\s*0;\s*\n\s*animation:\s*hold-ring-color/)
  })

  it('o anel só anima stroke-dashoffset, opacity e transform — nenhum filtro', () => {
    const css = readFileSync('src/styles/ripple.css', 'utf8')
    const ring = css.slice(css.indexOf('.hold-ring {'))
    expect(ring).not.toMatch(/filter|blur/i)
    expect(css).not.toMatch(/liquid-ripple|drift-liquid-ripple/)
  })

  it('useLiquidRipple não existe nem é importado', () => {
    expect(existsSync('src/hooks/useLiquidRipple.tsx')).toBe(false)
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((n) => {
        const p = join(dir, n)
        return statSync(p).isDirectory() ? walk(p) : /\.(tsx?|css)$/.test(n) ? [p] : []
      })
    for (const f of walk('src')) {
      expect(readFileSync(f, 'utf8'), f).not.toMatch(/useLiquidRipple|liquid-ripple-host/)
    }
  })

  it("preferência antiga liquid_ripple='1' não lança e não volta nas prefs", async () => {
    execMock.mockResolvedValue([
      { key: 'liquid_ripple', value: '1' },
      { key: 'compact_mode', value: '1' },
    ])
    vi.useRealTimers()
    const { loadPrefs, getPrefs } = await import('../src/lib/prefs')
    const { DEFAULT_USER_PREFS } = await import('../src/types/drift')
    await expect(loadPrefs()).resolves.toBeUndefined()
    expect('liquid_ripple' in DEFAULT_USER_PREFS).toBe(false)
    expect('liquid_ripple' in getPrefs()).toBe(false)
    expect(getPrefs().compact_mode).toBe(true)
  })
})
