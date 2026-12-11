// @vitest-environment jsdom
/**
 * Redesign v3.1 — leva 0 (base visual) e F112/F115 (foco preso e devolvido).
 * Prova: fontes Inter / Inter Tight / IBM Plex Mono locais; marca e ícones
 * vindos do design; folhas e telas cheias prendem o foco e devolvem.
 * Contraprova: nenhuma fonte antiga nem externa; só a armadilha do topo
 * reage ao Tab; fechar uma folha empilhada não rouba o foco da de baixo.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ICONS, SYM } from '../src/components/Brand/brand-data'
import { DriftSymbol, Icon, Wordmark, pickSymVariant } from '../src/components/Brand/Brand'
import { nextTabTarget, trapFocus, trapDepth } from '../src/lib/focus-trap'

const css = readFileSync('src/index.css', 'utf8')
const tw = readFileSync('tailwind.config.js', 'utf8')
const pkg = JSON.parse(readFileSync('package.json', 'utf8'))

describe('leva 0 · fontes — prova', () => {
  it('Inter, Inter Tight e IBM Plex Mono vêm do @fontsource (locais)', () => {
    expect(css).toContain("@import '@fontsource-variable/inter/wght.css'")
    expect(css).toContain("@import '@fontsource-variable/inter-tight/wght.css'")
    expect(css).toMatch(/@import '@fontsource\/ibm-plex-mono\/500\.css'/)
  })
  it('sans = Inter, display = Inter Tight, mono = IBM Plex Mono', () => {
    expect(tw).toMatch(/sans: \['"Inter Variable"'/)
    expect(tw).toMatch(/display: \['"Inter Tight Variable"'/)
    expect(tw).toMatch(/mono: \['"IBM Plex Mono"'/)
  })
  it('preload das fontes críticas aponta para Inter', () => {
    expect(readFileSync('scripts/preload-fonts.mjs', 'utf8')).toMatch(/\^inter-latin-wght-normal/)
  })
})

describe('leva 0 · fontes — contraprova', () => {
  it('Syne e DM Mono saíram do CSS e das dependências', () => {
    expect(css).not.toMatch(/fontsource(-variable)?\/(syne|dm-mono)/)
    expect(pkg.dependencies['@fontsource-variable/syne']).toBeUndefined()
    expect(pkg.dependencies['@fontsource/dm-mono']).toBeUndefined()
  })
  it('nenhuma fonte de servidor externo', () => {
    expect(css).not.toMatch(/fonts\.(googleapis|gstatic)\.com/)
    expect(readFileSync('index.html', 'utf8')).not.toMatch(/fonts\.(googleapis|gstatic)\.com/)
  })
})

describe('leva 0 · marca e ícones — prova', () => {
  it('os ícones das telas v3.1 existem', () => {
    for (const n of ['drift', 'sink', 'conversa', 'inicio', 'mapa', 'atividade', 'perfil', 'via', 'voltar', 'compartilhar', 'silenciar', 'caminhos'] as const)
      expect(ICONS[n]).toBeTruthy()
  })
  it('o símbolo troca de variante pelo tamanho (M < 24 ≤ B ≤ 32 < A)', () => {
    expect(pickSymVariant(16)).toBe('M')
    expect(pickSymVariant(24)).toBe('B')
    expect(pickSymVariant(64)).toBe('A')
    const html = renderToStaticMarkup(createElement(DriftSymbol, { size: 64 }))
    expect(html.match(/<circle/g)).toHaveLength(SYM.A.spokes.length + 1)
    expect(html).toContain('#E5341D')
  })
  it('wordmark tem rótulo "drift"; ícone com label vira img', () => {
    expect(renderToStaticMarkup(createElement(Wordmark, { size: 26 }))).toContain('aria-label="drift"')
    expect(renderToStaticMarkup(createElement(Icon, { name: 'drift', label: 'Drift' }))).toContain('role="img"')
  })
})

describe('leva 0 · marca e ícones — contraprova', () => {
  it('ícone sem label é decorativo (aria-hidden)', () => {
    expect(renderToStaticMarkup(createElement(Icon, { name: 'mapa' }))).toContain('aria-hidden="true"')
  })
  it('nenhum ícone de seta para cima/baixo para Drift e Sink', () => {
    expect(ICONS.drift).not.toMatch(/M12 19V5|l-4 4m4-4 4 4/)
    expect(ICONS.sink).not.toMatch(/M12 5v14/)
  })
})

function box(n: number, id: string) {
  const root = document.createElement('div')
  root.id = id
  for (let i = 0; i < n; i++) {
    const b = document.createElement('button')
    b.textContent = `${id}${i}`
    root.appendChild(b)
  }
  document.body.appendChild(root)
  return root
}
const tab = (shift = false) =>
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: shift, bubbles: true, cancelable: true }))

describe('F112/F115 · foco — prova', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })
  it('abrir foca o primeiro; Tab no último volta ao primeiro; Shift+Tab no primeiro vai ao último', () => {
    const r = box(3, 'a')
    const undo = trapFocus(r)
    const [b0, , b2] = r.querySelectorAll('button')
    expect(document.activeElement).toBe(b0)
    expect(nextTabTarget(r, b2!, false)).toBe(b0)
    expect(nextTabTarget(r, b0!, true)).toBe(b2)
    undo()
  })
  it('data-autofocus (título) vence o primeiro botão ao abrir', () => {
    const r = box(2, 'h')
    const h = document.createElement('h2')
    h.tabIndex = -1
    h.setAttribute('data-autofocus', '')
    r.prepend(h)
    const undo = trapFocus(r)
    expect(document.activeElement).toBe(h)
    undo()
  })
  it('fechar devolve o foco a quem abriu', () => {
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    opener.focus()
    const undo = trapFocus(box(2, 'f'))
    expect(document.activeElement).not.toBe(opener)
    undo()
    expect(document.activeElement).toBe(opener)
    expect(trapDepth()).toBe(0)
  })
  it('folha e tela cheia usam a armadilha', () => {
    expect(readFileSync('src/components/UI/SlideUpOverlay.tsx', 'utf8')).toMatch(/useFocusTrap\(sheetRef\)/)
    expect(readFileSync('src/components/UI/FullPageCard.tsx', 'utf8')).toMatch(/useFocusTrap\(rootRef\)/)
  })
})

describe('F112/F115 · foco — contraprova', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })
  it('com duas empilhadas, só a do topo reage ao Tab', () => {
    const under = box(2, 'u')
    const undoUnder = trapFocus(under)
    const top = box(2, 't')
    const undoTop = trapFocus(top)
    const tb = top.querySelectorAll('button')
    tb[1]!.focus()
    tab()
    expect(document.activeElement).toBe(tb[0])
    expect(under.contains(document.activeElement)).toBe(false)
    undoTop()
    undoUnder()
  })
  it('meio da lista: o Tab segue o navegador (não intercepta)', () => {
    const r = box(3, 'm')
    const undo = trapFocus(r)
    expect(nextTabTarget(r, r.querySelectorAll('button')[1]!, false)).toBeNull()
    undo()
  })
})
