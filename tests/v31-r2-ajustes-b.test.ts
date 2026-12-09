// @vitest-environment jsdom
/**
 * Rodada 2 · F6 — Ajustes v3.1 parte B (item 12): Sobre/Versão,
 * Diagnóstico, Como a ordem funciona, Manifesto e guia, e a lista de Ajustes.
 *
 * Prova: cada tela monta com os textos do v3.1 ("Atualizar versão",
 * "Limpar dados temporários", "Reconectar aos relays", "Buscar todos os
 * meus posts", "Posts recentes e com mais Drift sobem"); Ajustes abre Sobre
 * e Diagnóstico sem callback do App.
 * Varredura (mesma da F5): nada em caixa alta, nenhum jargão, emoji ou §N,
 * nunca "contágio", todo botão e link com nome e alvo ≥ 44 px.
 * Contraprova: "Atualizar versão" chama `updateServiceWorker` (mock); sem
 * versão nova, não chama; "Limpar dados temporários" cancelado não limpa;
 * botões do Diagnóstico chamam as funções certas.
 *
 * Sem rede: banco, service worker, sincronização e probe são falsos.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { createElement } from 'react'
import { render, cleanup, act, fireEvent, screen, waitFor } from '@testing-library/react'

vi.mock('../src/lib/db', () => ({
  db: { get: vi.fn(async () => null), exec: vi.fn(async () => []), run: vi.fn(async () => {}) },
}))

/** Service worker falso: `waiting` = versão nova pronta. */
const sw = {
  waiting: null as { postMessage: ReturnType<typeof vi.fn> } | null,
  update: vi.fn(async () => {}),
}
function stubServiceWorker() {
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      getRegistration: async () => ({ waiting: sw.waiting, installing: null, update: sw.update }),
    },
  })
}

vi.mock('../src/lib/relay-probe', () => ({
  probeRelayReachable: vi.fn(async () => ({ reachable: true, latencyMs: 50, nip11: null })),
}))

const calls = vi.hoisted(() => ({ refresh: 0, restart: 0, history: [] as string[], clear: 0, confirm: true }))
vi.mock('../src/lib/sync', async (orig) => ({
  ...(await orig<typeof import('../src/lib/sync')>()),
  restartSync: async () => {
    calls.restart++
  },
  rebuildIdentityHistory: async (npub: string) => {
    calls.history.push(npub)
  },
}))
vi.mock('../src/lib/feed', async (orig) => ({
  ...(await orig<typeof import('../src/lib/feed')>()),
  refreshFeed: async () => {
    calls.refresh++
  },
}))
vi.mock('../src/lib/dialog', async (orig) => {
  const real = await orig<typeof import('../src/lib/dialog')>()
  return { ...real, dialog: { ...real.dialog, confirm: async () => calls.confirm } }
})
vi.mock('../src/components/UI/LazyBoundary', async (orig) => ({
  ...(await orig<typeof import('../src/components/UI/LazyBoundary')>()),
  clearServiceWorkerAndReload: async () => {
    calls.clear++
  },
}))

import { AboutScreen } from '../src/components/Settings/AboutScreen'
import { DiagnosticScreen } from '../src/components/Settings/DiagnosticScreen'
import { GuideCard } from '../src/components/Settings/GuideCard'
import { SettingsHome } from '../src/components/Settings/SettingsHome'
import { useLayerStack } from '../src/lib/layer-stack'
import { useRelaysStore } from '../src/lib/relays'
import { _resetRelayStatusForTests } from '../src/lib/relay-status'

const identity = {
  nsec: '00',
  npub: 'a'.repeat(64),
  nsecBech32: 'nsec1x',
  npubBech32: 'npub1q8xaaaaaaaaaaaaaaaaaaaa4k2m',
  createdAt: 0,
}

async function mount(el: ReturnType<typeof createElement>) {
  let r!: ReturnType<typeof render>
  await act(async () => {
    r = render(el)
  })
  await act(async () => {
    await new Promise((res) => setTimeout(res, 0))
  })
  return r
}

async function click(el: Element) {
  await act(async () => {
    fireEvent.click(el)
    await new Promise((res) => setTimeout(res, 0))
  })
}

// ─── Varredura (mesma regra da F5) ───────────────────────────────────

const JARGON =
  /\bOFF\b|THRESHOLD|\bcompose\b|SCORE|WEIGHT|PPR|stale|RE-SUBSCRIBE|\bcursor\b|ENDPOINT|§\d|\p{Extended_Pictographic}/iu
const TARGET = /\b(min-h-1[1-9]|h-1[1-9]|min-h-\[(4[4-9]|[5-9]\d)px\])\b/

function scan(root: HTMLElement): string[] {
  const problems: string[] = []
  const text = root.textContent ?? ''
  const m = text.match(JARGON)
  if (m) problems.push(`jargão "${m[0]}"`)
  if (/cont[áa]gio/i.test(text)) problems.push('"contágio" na tela')
  if (/\d+\s*sinks?\b/i.test(text)) problems.push('número de sink')
  for (const el of root.querySelectorAll<HTMLElement>('*')) {
    const cls = el.getAttribute('class') ?? ''
    if (/\buppercase\b/.test(cls) && /\btracking-/.test(cls)) problems.push(`caixa alta: <${el.tagName.toLowerCase()} class="${cls}">`)
    for (const attr of ['aria-label', 'title', 'placeholder']) {
      const v = el.getAttribute(attr)
      if (v && (JARGON.test(v) || /cont[áa]gio/i.test(v))) problems.push(`${attr}="${v}"`)
    }
  }
  for (const el of root.querySelectorAll<HTMLElement>('button, a[href], input, [role="switch"]')) {
    const name = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim()
    if (!name) problems.push(`sem nome: <${el.tagName.toLowerCase()} class="${el.getAttribute('class')}">`)
    if (el.tagName !== 'INPUT' && !TARGET.test(el.getAttribute('class') ?? ''))
      problems.push(`alvo < 44 px: "${name}" class="${el.getAttribute('class')}"`)
  }
  return problems
}

beforeEach(() => {
  sw.waiting = null
  sw.update = vi.fn(async () => {})
  stubServiceWorker()
  calls.refresh = 0
  calls.restart = 0
  calls.history = []
  calls.clear = 0
  calls.confirm = true
  _resetRelayStatusForTests()
  useRelaysStore.setState({
    loaded: true,
    list: ['wss://um.exemplo', 'wss://dois.exemplo'].map((url) => ({
      url,
      read: true,
      write: true,
      source: 'seed' as const,
      addedAt: 0,
      lastOkAt: null,
      lastErr: null,
      enabled: true,
      demotedUntil: 0,
      consecutiveFails: 0,
    })),
  })
})

afterEach(() => {
  cleanup()
  useLayerStack.setState({ layers: [] } as never)
})

describe('r2 · Ajustes parte B — prova', () => {
  it('Sobre: versão, "Atualizar versão", "Limpar dados temporários" e o manifesto simples', async () => {
    const r = await mount(createElement(AboutScreen, { onClose: () => {}, reload: () => {} }))
    const t = r.container.textContent ?? ''
    for (const s of ['Versão', 'Atualizar versão', 'Limpar dados temporários', 'Ninguém tem chave mestra', 'Manifesto e guia'])
      expect(t).toContain(s)
    expect(scan(r.container)).toEqual([])
  })

  it('Diagnóstico: relays pela fonte única e ações em linguagem simples', async () => {
    const r = await mount(createElement(DiagnosticScreen, { onClose: () => {}, identity }))
    const t = r.container.textContent ?? ''
    for (const s of ['Tudo certo', 'Reconectar aos relays', 'Buscar todos os meus posts', 'Atualizar o feed'])
      expect(t).toContain(s)
    expect(scan(r.container)).toEqual([])
  })

  it('Manifesto e guia: hub, cada seção e cada tópico aberto passam na varredura', async () => {
    const r = await mount(createElement(GuideCard, { onClose: () => {} }))
    expect(r.container.textContent).toContain('Manifesto e guia')
    expect(scan(r.container)).toEqual([])
    const sections = ['Como a ordem funciona', 'O que cada gesto faz', 'Os mapas', 'Privacidade', 'Cultivar a rede']
    for (const title of sections) {
      await click(screen.getByRole('button', { name: new RegExp(title) }))
      const topics = r.container.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')
      for (const b of topics) {
        if (b.getAttribute('aria-expanded') !== 'true') await click(b)
        expect(b.getAttribute('aria-expanded')).toBe('true')
        expect(scan(r.container), `${title} › ${b.textContent}`).toEqual([])
      }
      await click(screen.getByRole('button', { name: /Voltar ao guia/ }))
    }
  })

  it('Como a ordem funciona: abre direto na seção, com frase em vez de fórmula', async () => {
    const r = await mount(createElement(GuideCard, { onClose: () => {}, initialSection: 'algos' }))
    const t = r.container.textContent ?? ''
    expect(t).toContain('Como a ordem funciona')
    expect(t).toContain('Posts recentes e com mais Drift sobem')
    expect(screen.getByRole('button', { name: /Voltar ao guia/ })).toBeTruthy()
  })

  it('Ajustes: lista passa na varredura; Versão abre Sobre e Diagnóstico abre Diagnóstico, sem callback', async () => {
    const r = await mount(createElement(SettingsHome, { identity, onClose: () => {} }))
    expect(scan(r.container)).toEqual([])
    await click(screen.getByRole('button', { name: /Versão/ }))
    await click(screen.getByRole('button', { name: /Diagnóstico/ }))
    const layers = useLayerStack.getState().layers
    const about = layers.find((l) => l.id === 'about')
    const status = layers.find((l) => l.id === 'status')
    expect(about?.parent).toBe('settings')
    expect(status?.parent).toBe('settings')
    expect((about?.component as { _payload?: unknown } | undefined)).toBeTruthy()
  })
})

describe('r2 · Ajustes parte B — contraprova', () => {
  it('"Atualizar versão" com versão nova chama updateServiceWorker (SKIP_WAITING) e recarrega', async () => {
    sw.waiting = { postMessage: vi.fn() }
    const reload = vi.fn()
    const r = await mount(createElement(AboutScreen, { onClose: () => {}, reload }))
    expect(r.container.textContent).toContain('Há uma versão nova pronta')
    await click(screen.getByTestId('about-update'))
    expect(sw.waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' })
    await waitFor(() => expect(reload).toHaveBeenCalledOnce(), { timeout: 2000 })
  })

  it('sem versão nova, "Atualizar versão" só procura: não aplica nem recarrega', async () => {
    const reload = vi.fn()
    const r = await mount(createElement(AboutScreen, { onClose: () => {}, reload }))
    await click(screen.getByTestId('about-update'))
    expect(sw.update).toHaveBeenCalledOnce()
    expect(reload).not.toHaveBeenCalled()
    expect(r.container.textContent).toContain('Você já está na versão mais recente')
  })

  it('"Limpar dados temporários" cancelado não limpa; confirmado limpa', async () => {
    calls.confirm = false
    await mount(createElement(AboutScreen, { onClose: () => {}, reload: () => {} }))
    await click(screen.getByTestId('about-clear'))
    expect(calls.clear).toBe(0)
    calls.confirm = true
    await click(screen.getByTestId('about-clear'))
    await waitFor(() => expect(calls.clear).toBe(1))
  })

  it('botões do Diagnóstico chamam atualizar feed, reconectar e buscar histórico da identidade', async () => {
    await mount(createElement(DiagnosticScreen, { onClose: () => {}, identity }))
    await click(screen.getByRole('button', { name: 'Atualizar o feed' }))
    await click(screen.getByRole('button', { name: 'Reconectar aos relays' }))
    await click(screen.getByRole('button', { name: 'Buscar todos os meus posts' }))
    expect(calls.refresh).toBe(1)
    expect(calls.restart).toBe(1)
    expect(calls.history).toEqual([identity.npub])
  })

  it('sem identidade, "Buscar todos os meus posts" fica desligado', async () => {
    await mount(createElement(DiagnosticScreen, { onClose: () => {}, identity: null }))
    const b = screen.getByRole('button', { name: 'Buscar todos os meus posts' }) as HTMLButtonElement
    expect(b.disabled).toBe(true)
  })
})
