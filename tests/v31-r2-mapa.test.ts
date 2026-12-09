// @vitest-environment jsdom
/**
 * Rodada 2 · F4 · item 7 — nomes do mapa sem sobreposição.
 *
 * O texto real é Inter 600 12px com contorno de 4px: cada letra ocupa
 * ~7,4px e o contorno soma ~8px na largura; na altura vai de 11px acima a
 * 10px abaixo do ponto (baseline em y+4). A conta antiga (6,6px/letra,
 * y-9..y+7) deixava nomes longos como "Distrito Federal" encostarem.
 *
 * Prova: com DF, MG, GO e SP (1 autor) na tela, nenhum nome encosta em
 * outro nem no halo de outro ponto; São Paulo com 1 autor aparece (como
 * estado) e tem nome.
 * Contraprova: 20 pontos próximos — nenhum par de nomes se sobrepõe; quem
 * ficou sem nome está na Lista e o aria-label diz quantos ficaram sem nome.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { createElement } from 'react'
import { render, cleanup } from '@testing-library/react'
import { CityMap } from '../src/components/Map/CityMap'
import { MapList } from '../src/components/Map/MapScreen'
import { deriveAreaMap, type AreaPostInput, type MapModel } from '../src/lib/map-view'

afterEach(cleanup)

const NOW = 1_800_000_000
const H = 3600
type Box = [number, number, number, number]

/** Caixa real do texto desenhado (Inter 600 12px + contorno 4px). */
function textBox(t: SVGTextElement): Box {
  const x = Number(t.getAttribute('x'))
  const y = Number(t.getAttribute('y'))
  const w = (t.textContent ?? '').length * 7.4 + 8
  const anchor = t.getAttribute('text-anchor') ?? 'start'
  const left = anchor === 'start' ? x - 4 : anchor === 'end' ? x + 4 - w : x - w / 2
  return [left, y - 15, left + w, y + 6]
}
const overlap = (a: Box, b: Box) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]
function circleHitsBox(cx: number, cy: number, r: number, b: Box): boolean {
  const nx = Math.max(b[0], Math.min(cx, b[2]))
  const ny = Math.max(b[1], Math.min(cy, b[3]))
  return (cx - nx) ** 2 + (cy - ny) ** 2 < r * r
}

function drawn(model: MapModel, mode: 'global' | 'post' = 'global') {
  const { container } = render(createElement(CityMap, { model, mode, cursor: 1, label: 'Mapa' }))
  const groups = [...container.querySelectorAll<SVGGElement>('g[data-place]')]
  const labels = groups.flatMap((g) => {
    const t = g.querySelector<SVGTextElement>('text')
    return t ? [{ place: g.getAttribute('data-place')!, g, box: textBox(t) }] : []
  })
  const circles = groups.flatMap((g) =>
    [...g.querySelectorAll('circle')].map((c) => ({
      g, cx: Number(c.getAttribute('cx')), cy: Number(c.getAttribute('cy')), r: Number(c.getAttribute('r')),
    })),
  )
  const svg = container.querySelector('svg')!
  return { groups, labels, circles, aria: svg.getAttribute('aria-label') ?? '' }
}

function assertNoCollisions(d: ReturnType<typeof drawn>) {
  for (let i = 0; i < d.labels.length; i++) {
    for (let j = i + 1; j < d.labels.length; j++) {
      expect(overlap(d.labels[i]!.box, d.labels[j]!.box), `${d.labels[i]!.place} × ${d.labels[j]!.place}`).toBe(false)
    }
    for (const c of d.circles) {
      if (c.g === d.labels[i]!.g) continue
      expect(circleHitsBox(c.cx, c.cy, c.r, d.labels[i]!.box), `${d.labels[i]!.place} × ponto de ${c.g.getAttribute('data-place')}`).toBe(false)
    }
    const b = d.labels[i]!.box
    expect(b[0] >= 0 && b[2] <= 336 && b[1] >= 0 && b[3] <= 360, `${d.labels[i]!.place} dentro do mapa`).toBe(true)
  }
}

let n = 0
function posts(where: { lat: number; lng: number }, authors: number, tag: string): AreaPostInput[] {
  return Array.from({ length: authors }, (_, i) => ({
    id: `${tag}${i}-${++n}`, authorPub: `${tag}-autor-${i}`, createdAt: NOW - (i + 1) * H, location: where,
  }))
}

/** Centro-Oeste/Sudeste cheio: DF (2 autores), MG, GO, SP (1 autor cada) + cidades com ≥3. */
function centroSul(): MapModel {
  return deriveAreaMap([
    ...posts({ lat: -15.8, lng: -47.9 }, 2, 'bsb'), // → Distrito Federal
    ...posts({ lat: -19.9, lng: -43.9 }, 1, 'bh'), // → Minas Gerais
    ...posts({ lat: -16.7, lng: -49.3 }, 1, 'gyn'), // → Goiás
    ...posts({ lat: -23.5, lng: -46.6 }, 1, 'sp'), // → São Paulo (estado)
    ...posts({ lat: -22.9, lng: -43.2 }, 5, 'rio'),
    ...posts({ lat: -25.4, lng: -49.3 }, 4, 'cwb'),
    ...posts({ lat: -12.9, lng: -38.5 }, 4, 'ssa'),
    ...posts({ lat: -30.0, lng: -51.2 }, 4, 'poa'),
    ...posts({ lat: -3.7, lng: -38.5 }, 3, 'for'),
    ...posts({ lat: -8.1, lng: -34.9 }, 3, 'rec'),
    ...posts({ lat: -3.1, lng: -60.0 }, 3, 'mao'),
    ...posts({ lat: -1.4, lng: -48.5 }, 3, 'bel'),
    ...posts({ lat: -27.6, lng: -48.5 }, 3, 'flo'),
  ], NOW)
}

describe('r2 · mapa — prova', () => {
  it('DF, MG, GO: nenhum nome encosta em outro nem no ponto de outro lugar', () => {
    const d = drawn(centroSul())
    expect(d.groups.map((g) => g.getAttribute('data-place'))).toEqual(
      expect.arrayContaining(['Distrito Federal', 'Minas Gerais', 'Goiás', 'São Paulo (estado)']),
    )
    assertNoCollisions(d)
  })

  it('São Paulo com 1 autor: o ponto aparece (como estado) e tem nome; DF e MG também', () => {
    const d = drawn(centroSul())
    expect(d.labels.map((l) => l.place)).toEqual(
      expect.arrayContaining(['São Paulo (estado)', 'Distrito Federal', 'Minas Gerais']),
    )
  })

  it('São Paulo com 1 autor sozinho no mapa também aparece com nome', () => {
    const d = drawn(deriveAreaMap(posts({ lat: -23.5, lng: -46.6 }, 1, 'só'), NOW))
    expect(d.labels.map((l) => l.place)).toEqual(['São Paulo (estado)'])
  })
})

describe('r2 · mapa — contraprova', () => {
  /** 20 lugares distintos (cidades com 3 autores) num raio pequeno. */
  function cluster(): MapModel {
    const out: AreaPostInput[] = []
    const cities = [
      [-23.55, -46.63], [-22.91, -47.06], [-23.96, -46.33], [-21.18, -47.81], [-23.5, -47.46],
      [-23.18, -45.88], [-22.91, -43.17], [-21.76, -43.35], [-19.92, -43.94], [-25.43, -49.27],
      [-23.31, -51.16], [-23.42, -51.94], [-26.3, -48.85], [-27.6, -48.55], [-18.92, -48.28],
      [-20.32, -40.34], [-15.79, -47.88], [-16.68, -49.25], [-20.47, -54.62], [-29.17, -51.18],
    ] as const
    cities.forEach(([lat, lng], i) => out.push(...posts({ lat, lng }, 3 + (i % 4), `c${i}`)))
    return deriveAreaMap(out, NOW)
  }

  it('20 pontos próximos: nenhum par de nomes se sobrepõe', () => {
    const model = cluster()
    expect(model.points).toHaveLength(20)
    assertNoCollisions(drawn(model))
  })

  it('quem ficou sem nome está na Lista, e o aria-label diz quantos', () => {
    const model = cluster()
    const d = drawn(model)
    const named = new Set(d.labels.map((l) => l.place))
    const unnamed = model.points.filter((p) => !named.has(p.place.label))
    expect(unnamed.length).toBeGreaterThan(0)
    const { getByTestId } = render(createElement(MapList, { mode: 'global', model }))
    const list = getByTestId('map-list').textContent ?? ''
    for (const p of unnamed) expect(list).toContain(p.place.label)
    expect(d.aria).toContain(`${unnamed.length} ${unnamed.length === 1 ? 'lugar' : 'lugares'} sem nome no mapa`)
  })

  it('no modo "Este post" os nomes também não se sobrepõem', () => {
    const area = cluster()
    const model: MapModel = {
      ...area,
      points: area.points.map((p, i) => ({ ...p, isOrigin: i === 0, count: p.people })),
    }
    assertNoCollisions(drawn(model, 'post'))
  })
})
