// @vitest-environment jsdom
/**
 * Rodada 2 · pendência 1 — a foto larga desce quando a faixa de status
 * aparece com ela já na tela.
 *
 * Decisão: o recuo continua (a faixa nunca cobre a foto, o card não se
 * move), mas a foto não pula mais. Ela desliza até o lugar novo só com
 * transform (FLIP: o recuo entra no layout e um translateY compensa no
 * mesmo quadro; depois o translateY volta a 0 com transição de transform).
 * Com "menos movimento", assenta direto. Um card que já nasce com a faixa
 * na tela não anima.
 *
 * Contraprova (falhava antes): a moldura não expunha o deslocamento, então
 * a foto mudava de lugar no mesmo quadro em que a faixa aparecia.
 * Prova: primeiro quadro com a foto onde estava (slide = -recuo, sem
 * transição); depois slide = 0 com transição só de transform; o texto não
 * recebe transform; reduced-motion e card novo não deslizam.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createElement } from 'react'
import { readFileSync } from 'node:fs'
import { render, cleanup, act } from '@testing-library/react'

const reducedMotion = { value: false }
vi.mock('framer-motion', async (orig) => {
  const mod = await orig<typeof import('framer-motion')>()
  return { ...mod, useReducedMotion: () => reducedMotion.value }
})

import { FeedCardFrame } from '../src/components/Feed/FeedCardFrame'
import { useStatusBandShown } from '../src/components/Feed/StatusBand'

let frames: FrameRequestCallback[] = []
function flushFrames() {
  // Dois rAF encadeados: roda até a fila esvaziar.
  for (let i = 0; i < 4 && frames.length; i++) {
    const run = frames
    frames = []
    run.forEach((f) => f(0))
  }
}

beforeEach(() => {
  reducedMotion.value = false
  frames = []
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frames.push(cb)
    return frames.length
  })
  vi.stubGlobal('cancelAnimationFrame', () => {})
  // jsdom: offsetTop = 0, então a faixa cobre `bottom` px do card.
  useStatusBandShown.setState({ shown: false, bottom: 0 })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function frame(): HTMLElement {
  return document.querySelector('[data-feed-card-frame-band]') as HTMLElement
}
const v = (name: string) => frame().style.getPropertyValue(name).trim()

function mount() {
  return render(createElement(FeedCardFrame, { bandVisible: true }, createElement('div', null, 'card')))
}

describe('faixa de status com foto larga na tela — contraprova', () => {
  it('no quadro em que a faixa aparece, a foto continua onde estava (sem pulo)', () => {
    mount()
    expect(v('--status-band-inset')).toBe('0px')
    act(() => useStatusBandShown.setState({ shown: true, bottom: 42 }))
    // recuo de layout entra (42 + 6 de folga) …
    expect(v('--status-band-inset')).toBe('48px')
    // … e o transform compensa no mesmo quadro, sem transição
    expect(v('--status-band-slide')).toBe('-48px')
    expect(v('--status-band-slide-transition')).toBe('none')
  })
})

describe('faixa de status com foto larga na tela — prova', () => {
  it('depois a foto desliza até o lugar novo só com transform', () => {
    mount()
    act(() => useStatusBandShown.setState({ shown: true, bottom: 42 }))
    act(() => flushFrames())
    expect(v('--status-band-slide')).toBe('0px')
    const t = v('--status-band-slide-transition')
    expect(t).toMatch(/^transform \d+ms /)
    expect(t).not.toMatch(/padding|top|height|margin|all/)
  })

  it('a faixa some: a foto sobe deslizando também', () => {
    mount()
    act(() => useStatusBandShown.setState({ shown: true, bottom: 42 }))
    act(() => flushFrames())
    act(() => useStatusBandShown.setState({ shown: false }))
    expect(v('--status-band-inset')).toBe('0px')
    expect(v('--status-band-slide')).toBe('48px')
    act(() => flushFrames())
    expect(v('--status-band-slide')).toBe('0px')
  })

  it('com "menos movimento", assenta direto (sem transform nem transição)', () => {
    reducedMotion.value = true
    mount()
    act(() => useStatusBandShown.setState({ shown: true, bottom: 42 }))
    expect(v('--status-band-inset')).toBe('48px')
    expect(v('--status-band-slide')).toBe('0px')
    expect(v('--status-band-slide-transition')).toBe('none')
    act(() => flushFrames())
    expect(v('--status-band-slide')).toBe('0px')
  })

  it('card que já nasce com a faixa na tela não anima', () => {
    useStatusBandShown.setState({ shown: true, bottom: 42 })
    mount()
    expect(v('--status-band-inset')).toBe('48px')
    expect(v('--status-band-slide')).toBe('0px')
    expect(v('--status-band-slide-transition')).toBe('none')
  })

  it('o transform fica só na foto larga; o texto não se move', () => {
    const src = readFileSync('src/components/Post/SubpostLayout.tsx', 'utf8')
    const wide = src.slice(src.indexOf('function WideLayout'), src.indexOf('function TextLayout'))
    // a foto usa o deslocamento e a transição da moldura
    const photo = wide.slice(wide.indexOf('data-testid="wide-photo"'), wide.indexOf('<Image', wide.indexOf('data-testid="wide-photo"')))
    expect(photo).toContain('translateY(var(--status-band-slide, 0px))')
    expect(photo).toContain('var(--status-band-slide-transition, none)')
    // só um transform no bloco largo (o da foto)
    expect(wide.match(/translateY\(var\(--status-band-slide,/g)?.length).toBe(1)
  })
})
