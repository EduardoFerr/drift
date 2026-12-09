// @vitest-environment jsdom
/**
 * Rodada 2 · revisão do PR #13 — achados de interface.
 *
 *  1. Diálogo: Tab/Shift+Tab presos nos botões do diálogo; o resto da
 *     página fica `inert` enquanto ele está aberto; o foco volta para onde
 *     estava ao fechar. Enter em Cancelar não confirma; Esc resolve false.
 *  2. Pílula de alcance: área de toque ≥ 44 px (visual de 36 px).
 *  3. "dá Drift" / "dá Sink" com maiúscula (Aparência e Sua identidade).
 *  4. Guia: "descobre sozinho onde você está"; "quem publicou" no lugar
 *     de "o autor".
 *  5. OpenTimestamps: atualizar prova antiga não contacta host sem CORS.
 *  6. Segurar o post: só o ponteiro que começou conta; um segundo dedo
 *     cancela.
 *  7. Região aria-live do segurar sempre montada (só o texto muda).
 *  8. Relays: com 0 respondendo, falhas aparecem mesmo com algum
 *     verificando; erro mais novo que o último contato bom não conta como
 *     ok; títulos de status com aria-live="polite".
 *  9. Sobre: sem service worker não diz "Você já está na versão mais
 *     recente".
 * 10. framer-motion respeita "reduzir movimento" (MotionConfig na raiz).
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { createElement } from 'react'
import { readFileSync } from 'node:fs'
import { render, cleanup, act, fireEvent, screen } from '@testing-library/react'

vi.mock('../src/lib/db', () => ({
  db: { get: vi.fn(async () => null), exec: vi.fn(async () => []), run: vi.fn(async () => {}) },
}))
vi.mock('../src/lib/post-reach', () => ({
  loadPostReach: vi.fn(async () => ({ people: 3, cities: 2 })),
  reachPeopleLabel: (n: number) => (n === 1 ? 'espalhou' : 'espalharam'),
  reachCitiesLabel: (n: number) => (n === 1 ? 'cidade' : 'cidades'),
}))
vi.mock('../src/lib/profiles', () => ({ useUserMetadata: () => null }))
vi.mock('../src/lib/relay-probe', () => ({
  probeRelayReachable: vi.fn(async () => ({ reachable: true, latencyMs: 50, nip11: null })),
}))

import { DialogHost } from '../src/components/UI/DialogHost'
import { dialog, useDialogStore } from '../src/lib/dialog'
import { ReachPill } from '../src/components/Post/ReachPill'
import { createHold, HOLD_MS } from '../src/lib/hold-gesture'
import { relayOk, relayStatusSummary, _resetRelayStatusForTests } from '../src/lib/relay-status'
import { useRelaysStore } from '../src/lib/relays'
import { upgradeOtsFile } from '../src/lib/ots-client'
import { newOtsFile, collectLeaves, serializeTimestampBytes, bytesToHex, type OtsTimestamp } from '../src/lib/ots'
import { createHash } from 'node:crypto'

const sha256 = (b: Uint8Array) => new Uint8Array(createHash('sha256').update(b).digest())

const read = (f: string) => readFileSync(f, 'utf8')
/** Texto do arquivo com quebras de linha e espaços colapsados. */
const flat = (f: string) => read(f).replace(/\s+/g, ' ')

afterEach(() => {
  cleanup()
  useDialogStore.setState({ current: null } as never)
  vi.useRealTimers()
})

// ─── 1. Diálogo ──────────────────────────────────────────────────────

describe('1 · diálogo: foco preso, fundo inert, foco devolvido', () => {
  function mountWithBackground() {
    const root = document.createElement('div')
    root.id = 'root'
    const fundo = document.createElement('button')
    fundo.textContent = 'fundo'
    root.appendChild(fundo)
    const host = document.createElement('div')
    root.appendChild(host)
    document.body.appendChild(root)
    render(createElement(DialogHost), { container: host })
    return { root, fundo }
  }

  /** Abre e devolve a promessa embrulhada (await direto esperaria o diálogo fechar). */
  async function open(p: () => Promise<unknown>): Promise<{ result: Promise<unknown> }> {
    let result!: Promise<unknown>
    await act(async () => {
      result = p()
    })
    return { result }
  }

  it('Tab no último botão volta ao primeiro; Shift+Tab no primeiro vai ao último', async () => {
    const { root } = mountWithBackground()
    void (await open(() => dialog.confirm('Apagar?', { title: 'Apagar?', okLabel: 'Apagar' })))
    const ok = screen.getByTestId('dialog-ok')
    const cancel = screen.getByTestId('dialog-cancel')
    expect(document.activeElement).toBe(ok)
    fireEvent.keyDown(ok, { key: 'Tab' })
    expect(document.activeElement).toBe(cancel)
    fireEvent.keyDown(cancel, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(ok)
    root.remove()
  })

  it('foco fora do diálogo (ex.: no body) volta para dentro com Tab', async () => {
    const { root } = mountWithBackground()
    void (await open(() => dialog.confirm('x')))
    ;(document.activeElement as HTMLElement | null)?.blur()
    fireEvent.keyDown(document.body, { key: 'Tab' })
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true)
    root.remove()
  })

  it('o fundo fica inert enquanto aberto; ao fechar sai o inert e o foco volta', async () => {
    const { root, fundo } = mountWithBackground()
    fundo.focus()
    expect(document.activeElement).toBe(fundo)
    const { result: p } = await open(() => dialog.confirm('x'))
    const box = screen.getByRole('dialog')
    expect(root.contains(box)).toBe(false)
    expect(root.hasAttribute('inert')).toBe(true)
    await act(async () => {
      fireEvent.click(screen.getByTestId('dialog-cancel'))
    })
    await expect(p).resolves.toBe(false)
    expect(root.hasAttribute('inert')).toBe(false)
    expect(document.activeElement).toBe(fundo)
    root.remove()
  })

  it('contraprova: Enter com foco em Cancelar não confirma; Esc resolve false', async () => {
    const { root } = mountWithBackground()
    const { result: p1 } = await open(() => dialog.confirm('a', { dangerous: true }))
    const cancel = screen.getByTestId('dialog-cancel')
    cancel.focus()
    await act(async () => {
      fireEvent.keyDown(cancel, { key: 'Enter' })
    })
    // Enter no botão não é interceptado: o diálogo segue aberto.
    expect(useDialogStore.getState().current).not.toBeNull()
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Escape' })
    })
    await expect(p1).resolves.toBe(false)
    root.remove()
  })
})

// ─── 2. Pílula de alcance ────────────────────────────────────────────

describe('2 · pílula de alcance: alvo ≥ 44 px', () => {
  it('visual de 36 px com área de toque estendida a 44 px (pseudo-elemento)', () => {
    const { getByTestId } = render(createElement(ReachPill, { postId: 'x', spreads: 0 }))
    const cls = getByTestId('reach-pill').getAttribute('class') ?? ''
    const ok = /\bmin-h-11\b/.test(cls) || (/\bmin-h-9\b/.test(cls) && /\brelative\b/.test(cls) && /before:-inset-y-1\b/.test(cls) && /before:content-\[''\]/.test(cls))
    expect(ok, cls).toBe(true)
  })
})

// ─── 3. Drift / Sink com maiúscula ───────────────────────────────────

describe('3 · "dá Drift" e "dá Sink"', () => {
  it.each(['src/components/Settings/AppearanceCard.tsx', 'src/components/Identity/IdentityPanel.tsx'])('%s', (f) => {
    const t = flat(f)
    expect(t).not.toMatch(/dá drift|dá sink/)
    expect(t).toMatch(/dá Drift/)
    expect(t).toMatch(/dá Sink/)
  })
})

// ─── 4. Guia ─────────────────────────────────────────────────────────

describe('4 · guia: frase dos mapas e "quem publicou"', () => {
  it('"descobre sozinho onde você está"; nunca "o autor" no texto do guia', () => {
    const t = flat('src/components/Settings/GuideCard.tsx')
    expect(t).not.toMatch(/descobre onde você está sozinho/)
    expect(t).toMatch(/descobre sozinho onde você está/)
    expect(t).not.toMatch(/\bo autor\b|\bdo autor\b|\bao autor\b|\bpróprio autor\b/)
  })
})

// ─── 5. OpenTimestamps ───────────────────────────────────────────────

describe('5 · upgrade de prova antiga: hosts sem CORS ficam de fora', () => {
  function pending(uri: string, tag: number): OtsTimestamp {
    return {
      attestations: [],
      ops: [{ op: { op: 'append', arg: new Uint8Array([tag]) }, next: { attestations: [{ type: 'pending', uri }], ops: [] } }],
    }
  }

  it('catallaxy (pool e calendário) não é contactada; alice é', async () => {
    const ALICE = 'https://alice.btc.calendar.opentimestamps.org'
    const file = {
      ...newOtsFile(sha256(new Uint8Array([9]))),
      timestamp: {
        attestations: [],
        ops: [
          { op: { op: 'append' as const, arg: new Uint8Array([1]) }, next: pending(ALICE, 1) },
          { op: { op: 'append' as const, arg: new Uint8Array([2]) }, next: pending('https://ots.btc.catallaxy.com', 2) },
          { op: { op: 'append' as const, arg: new Uint8Array([3]) }, next: pending('https://btc.calendar.catallaxy.com', 3) },
        ],
      },
    }
    expect((await collectLeaves(file)).length).toBe(3)
    const urls: string[] = []
    const fetch = (async (url: string) => {
      urls.push(url)
      return new Response('', { status: 404 })
    }) as unknown as typeof globalThis.fetch
    await upgradeOtsFile(file, { fetch })
    expect(urls).toHaveLength(1)
    expect(urls[0]).toMatch(/^https:\/\/alice\./)
    expect(urls.some((u) => u.includes('catallaxy'))).toBe(false)
    // sanity: serializa (a prova é válida)
    expect(bytesToHex(serializeTimestampBytes(file.timestamp)).length).toBeGreaterThan(0)
  })
})

// ─── 6. Segurar: um ponteiro só ──────────────────────────────────────

describe('6 · segurar: ponteiro do down; segundo dedo cancela', () => {
  beforeEach(() => vi.useFakeTimers())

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

  it('move e up de outro ponteiro são ignorados; o gesto completa', () => {
    const { hold, onComplete, onCancel } = makeHold()
    hold.down(0, 0, 1)
    hold.move(50, 50, 7)
    hold.up(7)
    vi.advanceTimersByTime(HOLD_MS)
    expect(onCancel).not.toHaveBeenCalled()
    expect(onComplete).toHaveBeenCalledTimes(1)
  })

  it('segundo pointerdown (outro dedo) cancela', () => {
    const { hold, onComplete, onCancel } = makeHold()
    hold.down(0, 0, 1)
    vi.advanceTimersByTime(200)
    hold.down(30, 30, 2)
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(hold.active).toBe(false)
    vi.advanceTimersByTime(2000)
    expect(onComplete).not.toHaveBeenCalled()
  })

  it('contraprova: o mesmo ponteiro ainda cancela ao mexer além da folga ou soltar', () => {
    const { hold, onCancel } = makeHold()
    hold.down(0, 0, 1)
    hold.move(20, 0, 1)
    expect(onCancel).toHaveBeenCalledTimes(1)
    hold.down(0, 0, 1)
    hold.up(1)
    expect(onCancel).toHaveBeenCalledTimes(2)
  })

  it('PostViewer passa o pointerId para o gesto', () => {
    const pv = read('src/components/Post/PostViewer.tsx')
    expect(pv).toMatch(/\.down\(e\.clientX, e\.clientY, e\.pointerId\)/)
    expect(pv).toMatch(/\.move\(e\.clientX, e\.clientY, e\.pointerId\)/)
    expect(pv).toMatch(/\.up\(e\.pointerId\)/)
  })
})

// ─── 7. aria-live sempre montada ─────────────────────────────────────

describe('7 · aria-live do segurar sempre montada', () => {
  it('a região não é montada só durante o gesto', () => {
    const pv = read('src/components/Post/PostViewer.tsx')
    expect(pv).not.toMatch(/\{holding && \(\s*<span className="sr-only" aria-live/)
    expect(pv).toMatch(/<span className="sr-only" aria-live="polite"[^>]*>\s*\{holding \?/)
  })
})

// ─── 8. Relays ───────────────────────────────────────────────────────

describe('8 · resumo dos relays', () => {
  it('0 respondendo, 1 verificando, 2 fora → mostra as falhas, não só "Verificando"', () => {
    const s = relayStatusSummary({ total: 3, responding: 0, checking: 1 })
    expect(s.title).toBe('0 de 3 respondendo · verificando 1')
    expect(s.tone).toBe('down')
    expect(s.text).toMatch(/2 relays não responderam/)
  })

  it('contraprova: tudo verificando segue "Verificando os relays…"', () => {
    expect(relayStatusSummary({ total: 3, responding: 0, checking: 3 }).title).toBe('Verificando os relays…')
  })

  it('erro depois do último contato bom não conta como ok', () => {
    expect(relayOk({ lastOkAt: 1_000, lastErr: 'timeout' }, undefined)).toBe(false)
    expect(relayOk({ lastOkAt: 1_000, lastErr: null }, undefined)).toBe(true)
    expect(relayOk({ lastOkAt: null, lastErr: null }, undefined)).toBeNull()
  })

  it('Rede e Diagnóstico: título de status com aria-live="polite"', async () => {
    _resetRelayStatusForTests()
    useRelaysStore.setState({
      loaded: true,
      list: [
        {
          url: 'wss://um.exemplo',
          read: true,
          write: true,
          source: 'seed',
          addedAt: 0,
          lastOkAt: null,
          lastErr: null,
          enabled: true,
          demotedUntil: 0,
          consecutiveFails: 0,
        },
      ],
    })
    const { NetworkScreen } = await import('../src/components/Settings/NetworkScreen')
    const { DiagnosticScreen } = await import('../src/components/Settings/DiagnosticScreen')
    await act(async () => {
      render(createElement(NetworkScreen, { onClose: () => {} }))
    })
    const rede = screen.getByTestId('rede-status')
    expect(rede.closest('[aria-live="polite"]')).not.toBeNull()
    cleanup()
    await act(async () => {
      render(createElement(DiagnosticScreen, { onClose: () => {} }))
    })
    const diagTitle = screen.getByTestId('diagnostico-relays').querySelector('[aria-live="polite"]')
    expect(diagTitle).not.toBeNull()
  })
})

// ─── 9. Sobre ────────────────────────────────────────────────────────

describe('9 · Sobre: sem service worker registrado', () => {
  it('não diz "já está na versão mais recente"; diz que não deu para verificar', async () => {
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { getRegistration: async () => undefined },
    })
    const { AboutScreen } = await import('../src/components/Settings/AboutScreen')
    let r!: ReturnType<typeof render>
    await act(async () => {
      r = render(createElement(AboutScreen, { onClose: () => {}, reload: () => {} }))
    })
    await act(async () => {
      fireEvent.click(screen.getByTestId('about-update'))
      await new Promise((res) => setTimeout(res, 0))
    })
    const t = r.container.textContent ?? ''
    expect(t).not.toContain('Você já está na versão mais recente')
    expect(t).toContain('Não foi possível verificar')
  })
})

// ─── 10. Reduzir movimento ───────────────────────────────────────────

describe('10 · framer-motion respeita "reduzir movimento"', () => {
  it('MotionConfig reducedMotion="user" envolve o App na raiz', () => {
    const main = read('src/main.tsx')
    expect(main).toMatch(/import \{[^}]*\bMotionConfig\b[^}]*\} from 'framer-motion'/)
    expect(main).toMatch(/<MotionConfig reducedMotion="user">\s*<App \/>\s*<\/MotionConfig>/)
  })
})
