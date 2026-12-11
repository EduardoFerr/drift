// @vitest-environment jsdom
/**
 * UX-b (revisão de UX, itens 7b e 7c) — rótulos de tempo do Mapa e dos Anéis.
 *
 * Prova:
 *  - Anéis: abaixo de 1 min usa segundos; rótulos repetidos somem; o eixo
 *    usa a mesma unidade nos dois extremos ("0 min … 3 min", "0 h … 35 h").
 *  - Anéis: nenhum nome de lugar encosta no rótulo de um anel.
 *  - Mapa "Este post": os extremos da linha do tempo trazem o dia junto da
 *    hora ("hoje 14:30", "ontem 09:10", "ter 14:30", "10 dez, 14:30").
 *  - Mapa: o chip do topo diz o estado do local ("Seu local: Desligado").
 */
import { afterEach, describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { cleanup, render } from '@testing-library/react'
import { axisLabels, PathRings, ringLabelTexts, shortDur } from '../src/components/Path/PathRings'
import { dayTime } from '../src/lib/map-view'
import { locationChipText } from '../src/components/Map/MapScreen'
import type { PathPerson, PostPath } from '../src/lib/post-path'

afterEach(cleanup)

describe('Anéis · durações curtas', () => {
  it('segundos abaixo de 1 min, depois min, h e d', () => {
    expect(shortDur(20)).toBe('20 s')
    expect(shortDur(59)).toBe('59 s')
    expect(shortDur(60)).toBe('1 min')
    expect(shortDur(180)).toBe('3 min')
    expect(shortDur(4 * 3600)).toBe('4 h')
    expect(shortDur(35 * 3600)).toBe('35 h')
    expect(shortDur(3 * 86400)).toBe('3 d')
  })

  it('post de 3 min: "20 s, 1 min, 3 min" (não "1 min, 1 min, 3 min")', () => {
    expect(ringLabelTexts(180)).toEqual(['20 s', '1 min', '3 min'])
  })

  it('rótulo igual ao do anel de fora some', () => {
    // T = 100 min: T/9 ≈ 11 min, T/3 ≈ 33 min, T = 1 h 40 → "2 h".
    const [a, b, c] = ringLabelTexts(100 * 60)
    expect([a, b, c]).toEqual(['11 min', '33 min', '2 h'])
    // T = 61 min: T/3 ≈ 20 min, T = "1 h"; T/9 ≈ 7 min. Nenhum repetido.
    expect(new Set(ringLabelTexts(61 * 60).filter(Boolean)).size).toBe(3)
    // Caso forçado de repetição: 2 rótulos iguais → o de dentro vazio.
    for (const T of [60, 90, 3600, 3 * 3600, 47 * 3600, 49 * 3600, 30 * 86400]) {
      const labels = ringLabelTexts(T).filter(Boolean)
      expect(new Set(labels).size).toBe(labels.length)
    }
  })

  it('eixo com a mesma unidade nos dois extremos', () => {
    expect(axisLabels(180)).toEqual(['0 min', '3 min'])
    expect(axisLabels(35 * 3600)).toEqual(['0 h', '35 h'])
    expect(axisLabels(5 * 86400)).toEqual(['0 d', '5 d'])
  })
})

describe('Anéis · nomes de lugar não encostam nos rótulos dos anéis', () => {
  type Box = [number, number, number, number]
  const overlap = (a: Box, b: Box) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]
  /** Caixa real do texto (Inter 600 12px, ~7,4 por letra, contorno incluso). */
  function textBox(t: SVGTextElement): Box {
    const x = Number(t.getAttribute('x'))
    const y = Number(t.getAttribute('y'))
    const w = (t.textContent ?? '').length * 7.4 + 6
    const anchor = t.getAttribute('text-anchor') ?? 'start'
    const left = anchor === 'end' ? x + 3 - w : x - 3
    return [left, y - 15, left + w, y + 6]
  }

  /** Gerador determinístico. */
  function rng(seed: number) {
    let s = seed >>> 0
    return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32)
  }

  const PLACES = ['São Paulo (estado)', 'Estados Unidos', 'Portugal', 'Polônia', 'Austrália', 'Malásia', 'Japão', 'Egito', 'Espanha', 'Singapura (país)', 'Minas Gerais (estado)', 'Rio de Janeiro']

  function fakePath(seed: number): PostPath {
    const r = rng(seed)
    const T = 35 * 3600
    const n = 8 + Math.floor(r() * 25)
    const people: PathPerson[] = [{ pub: 'o', role: 'origin', at: 0, place: { key: 'bsb', label: 'Brasília' } as never, parent: null, descendants: 0, generation: 0 }]
    for (let i = 1; i < n; i++) {
      const label = PLACES[Math.floor(r() * PLACES.length)]!
      people.push({
        pub: `p${i}`, role: 'spread', at: Math.floor(r() * T), place: { key: label, label } as never,
        parent: r() < 0.7 ? 0 : Math.floor(r() * i), descendants: Math.floor(r() * 4), generation: 1,
      })
    }
    people.sort((a, b) => a.at - b.at)
    // pais sempre antes (índice menor) dos filhos
    people.forEach((p, i) => { if (i > 0 && (p.parent === null || p.parent >= i)) p.parent = 0 })
    people[0]!.parent = null
    return { postId: 'x', spreaderCount: n - 1, placeCount: 0, startAt: 0, endAt: T, durationSec: T, people, places: [], edges: [] }
  }

  it('em 60 caminhos sintéticos, nenhum nome sobre um rótulo de anel', () => {
    let placed = 0
    for (let seed = 1; seed <= 60; seed++) {
      const { container } = render(createElement(PathRings, { path: fakePath(seed), cursorSec: 35 * 3600 }))
      const texts = [...container.querySelectorAll<SVGTextElement>('text')]
      const rings = texts.filter((t) => /^\d+ (s|min|h|d)$/.test(t.textContent ?? ''))
      const places = texts.filter((t) => !rings.includes(t))
      placed += places.length
      expect(rings.length).toBeGreaterThan(0)
      for (const p of places) for (const ring of rings) {
        expect(overlap(textBox(p), textBox(ring)), `seed ${seed}: "${p.textContent}" sobre "${ring.textContent}"`).toBe(false)
      }
      cleanup()
    }
    // Os nomes continuam aparecendo (a prova não passa por esconder tudo).
    expect(placed).toBeGreaterThan(60 * 3)
  })
})

describe('Mapa · linha do tempo com dia e hora', () => {
  const at = (y: number, mo: number, d: number, h: number, mi: number) => Math.floor(new Date(y, mo, d, h, mi).getTime() / 1000)
  const now = at(2026, 11, 10, 18, 0) // qui, 10 dez 2026, 18:00 (hora local)

  it('hoje, ontem, dia da semana e data', () => {
    expect(dayTime(at(2026, 11, 10, 14, 30), now)).toBe('hoje 14:30')
    expect(dayTime(at(2026, 11, 9, 9, 10), now)).toBe('ontem 09:10')
    expect(dayTime(at(2026, 11, 8, 14, 30), now)).toBe('ter 14:30')
    expect(dayTime(at(2026, 11, 4, 8, 5), now)).toBe('sex 08:05')
    expect(dayTime(at(2026, 11, 3, 8, 5), now)).toBe('3 dez, 08:05')
    expect(dayTime(at(2026, 0, 15, 23, 59), now)).toBe('15 jan, 23:59')
  })

  it('caminho de 35 h: os dois extremos não ficam só com a hora', () => {
    const end = at(2026, 11, 10, 21, 31)
    const start = end - 35 * 3600
    expect(dayTime(start, now)).toBe('ontem 10:31')
    expect(dayTime(end, now)).toBe('hoje 21:31')
  })
})

describe('Mapa · chip do local', () => {
  it('diz o estado em texto', () => {
    expect(locationChipText('off')).toBe('Seu local: Desligado')
    expect(locationChipText('city')).toBe('Seu local: Cidade')
    expect(locationChipText('country')).toBe('Seu local: País')
    expect(locationChipText(undefined)).toBe('Seu local: Desligado')
  })
})
