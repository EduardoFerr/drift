// @vitest-environment jsdom
/**
 * Anéis · um nome de lugar não cobre o ponto de outra pessoa.
 *
 * Exercício em produção (2026-12-11), post do Barney: com 6 Drifts de conta
 * nova, o nome "Portugal" ficava em cima de um ponto claro vizinho. Os nomes
 * já desviavam uns dos outros e dos rótulos dos anéis, mas não dos pontos.
 * Sem lado livre, o nome sai do desenho (a Linha do tempo tem todos).
 */
import { afterEach, describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { cleanup, render } from '@testing-library/react'
import { derivePostPath, type PathInput } from '../src/lib/post-path'
import { PathRings } from '../src/components/Path/PathRings'

afterEach(cleanup)

const T0 = 1_800_000_000
const SP = { lat: -23.55, lng: -46.63 }
const RJ = { lat: -22.9, lng: -43.2 }
const DF = { lat: -15.79, lng: -47.88 }
const PT = { lat: 38.72, lng: -9.14 }
const JP = { lat: 35.68, lng: 139.69 }

/** Caixas dos nomes (mesma medida do componente: 7,4 por letra). */
function labelBoxes(svg: Element) {
  return [...svg.querySelectorAll('g[data-role="spread"] > text')].map((t) => {
    const x = Number(t.getAttribute('x')), y = Number(t.getAttribute('y'))
    const w = (t.textContent ?? '').length * 7.4
    const start = t.getAttribute('text-anchor') === 'start'
    return { name: t.textContent, owner: t.parentElement!.querySelector('circle')!, box: [start ? x : x - w, y - 15, start ? x + w : x, y + 6] as const }
  })
}
function circles(svg: Element) {
  return [...svg.querySelectorAll('circle')]
    .filter((c) => c.getAttribute('fill') !== 'none' || c.getAttribute('data-role') === 'talk')
    .map((c) => ({ el: c, x: Number(c.getAttribute('cx')), y: Number(c.getAttribute('cy')), r: Number(c.getAttribute('r')) }))
    .filter((c) => !(c.x === 160 && c.y === 160 && c.r > 40)) // anéis de tempo
}
/** Nomes mais perto de outro ponto que do próprio (leitura ambígua). */
function ambiguous(svg: Element) {
  const out: string[] = []
  const all = circles(svg)
  for (const l of labelBoxes(svg)) {
    const [x0, y0, x1, y1] = l.box
    const d = (c: { x: number; y: number }) => Math.hypot(c.x - Math.max(x0, Math.min(c.x, x1)), c.y - Math.max(y0, Math.min(c.y, y1)))
    const own = d({ x: Number(l.owner.getAttribute('cx')), y: Number(l.owner.getAttribute('cy')) })
    for (const c of all) {
      if (c.el.parentElement === l.owner.parentElement) continue
      if (d(c) < own) { out.push(`${l.name} mais perto de ${c.x.toFixed(0)},${c.y.toFixed(0)}`); break }
    }
  }
  return out
}
function overlaps(svg: Element) {
  const out: string[] = []
  for (const l of labelBoxes(svg)) {
    for (const c of circles(svg)) {
      if (c.el === l.owner || c.el.parentElement === l.owner.parentElement) continue
      const [x0, y0, x1, y1] = l.box
      const dx = c.x - Math.max(x0, Math.min(c.x, x1)), dy = c.y - Math.max(y0, Math.min(c.y, y1))
      if (dx * dx + dy * dy < c.r * c.r) out.push(`${l.name} cobre ponto em ${c.x.toFixed(0)},${c.y.toFixed(0)}`)
    }
  }
  return out
}

// Caso do relato, reconstruído: origem no DF; Drifts de conta nova (alguns
// sem local), um comentário só; horas espalhadas em 40 h.
const barney: PathInput = {
  post: { id: 'b', authorPub: 'o', createdAt: T0, location: DF },
  spreads: [
    { pub: 'a', createdAt: T0 + 3_600, location: null, faint: true },
    { pub: 'b', createdAt: T0 + 4 * 3_600, location: SP, faint: true },
    { pub: 'c', createdAt: T0 + 6 * 3_600, location: null, faint: true },
    { pub: 'd', createdAt: T0 + 13 * 3_600, location: DF, faint: true },
    { pub: 'e', createdAt: T0 + 30 * 3_600, location: PT, faint: true },
    { pub: 'f', createdAt: T0 + 39 * 3_600, location: RJ, faint: true },
  ],
  comments: [{ pub: 'b', createdAt: T0 + 4 * 3_600 + 60 }, { pub: 'c', createdAt: T0 + 6 * 3_600 + 60 }, { pub: 'd', createdAt: T0 + 13 * 3_600 + 60 }, { pub: 'e', createdAt: T0 + 30 * 3_600 + 60 }, { pub: 'g', createdAt: T0 + 20 * 3_600 }],
}

// Varredura: muitos posts sintéticos (cadeias e leques, quem conta e conta nova).
function sintetico(seed: number): PathInput {
  let s = seed
  const rnd = () => ((s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31)
  const lugares = [SP, RJ, DF, PT, JP, null]
  const spreads = Array.from({ length: 3 + Math.floor(rnd() * 9) }, (_, k) => ({
    pub: `p${k}`,
    createdAt: T0 + Math.floor(rnd() * 40 * 3_600),
    location: lugares[Math.floor(rnd() * lugares.length)]!,
    faint: rnd() < 0.5,
  }))
  const comments = spreads.filter(() => rnd() < 0.3).map((x) => ({ pub: x.pub, createdAt: x.createdAt + 60 }))
  return { post: { id: `s${seed}`, authorPub: 'o', createdAt: T0, location: SP }, spreads, comments }
}

const draw = (inp: PathInput) => {
  const counted = derivePostPath({ ...inp, spreads: inp.spreads.filter((x) => !x.faint) })
  const all = derivePostPath(inp)
  const { container } = render(createElement(PathRings, { path: counted, drawPath: all, cursorSec: 1e9, nowSec: T0 + 41 * 3_600 }))
  return container.querySelector('svg')!
}

describe('Anéis · nome não cobre ponto', () => {
  it('PROVA: caso do relato, nenhum nome cobre ponto de outra pessoa', () => {
    const svg = draw(barney)
    expect(labelBoxes(svg).length).toBeGreaterThan(0)
    expect(overlaps(svg)).toEqual([])
  })

  it('PROVA: 200 posts sintéticos, nenhum nome cobre ponto', () => {
    const ruins: string[] = []
    for (let k = 1; k <= 200; k++) {
      const o = overlaps(draw(sintetico(k)))
      if (o.length) ruins.push(`#${k}: ${o[0]}`)
      cleanup()
    }
    expect(ruins).toEqual([])
  })

  it('PROVA: nenhum nome fica mais perto de outro ponto que do próprio (caso do relato e 200 sintéticos)', () => {
    const ruins: string[] = ambiguous(draw(barney)).map((x) => `relato: ${x}`)
    cleanup()
    for (let k = 1; k <= 200; k++) {
      const a = ambiguous(draw(sintetico(k)))
      if (a.length) ruins.push(`#${k}: ${a[0]}`)
      cleanup()
    }
    expect(ruins).toEqual([])
  })

  it('CONTRAPROVA: com espaço livre, todo lugar continua com nome', () => {
    const inp: PathInput = {
      post: { id: 'l', authorPub: 'o', createdAt: T0, location: SP },
      spreads: [
        { pub: 'x', createdAt: T0 + 12 * 3_600, location: DF },
        { pub: 'y', createdAt: T0 + 20 * 3_600, location: PT },
      ],
      comments: [],
    }
    const nomes = labelBoxes(draw(inp)).map((l) => l.name).sort()
    expect(nomes).toEqual(['Distrito Federal', 'Portugal'])
  })
})
