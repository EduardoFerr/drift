// @vitest-environment jsdom
/**
 * Mapa · o ponto de destino surge quando a linha chega, nunca antes.
 *
 * Relato de 2026-12-11 (celular, produção): no Mapa › Global o ponto de
 * Tóquio aparecia e só depois a linha vinha de São Paulo até ele. Causa:
 * o ponto entrava na hora do post feito ali (firstAt), mas a linha do
 * SpreadMap começa na hora do Drift e leva DRAW_FRAC da barra para chegar.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { createElement } from 'react'
import { render, cleanup } from '@testing-library/react'
import { visibleDots, spreadDrawWindow } from '../src/components/Map/SpreadMap'
import { CityMap } from '../src/components/Map/CityMap'
import { pointAppearAt, type MapModel } from '../src/lib/map-view'
import type { Place } from '../src/lib/map-places'
import { DRAW_FRAC } from '../src/lib/map-color'

afterEach(cleanup)

const city = (name: string, lat: number, lng: number): Place => ({ key: `c:${name}`, label: name, lat, lng, level: 'city' })
const SP = city('São Paulo', -23.55, -46.63)
const TOQUIO = city('Tóquio', 35.68, 139.69)
const LISBOA = city('Lisboa', 38.72, -9.14)

// Janela de 0 a 1000 s: fração = at / 1000.
function model(opts: { toquioPostAt: number; arcAt: number; lisboaPostAt?: number }): MapModel {
  return {
    points: [
      { place: SP, count: 1, people: 1, firstAt: 100 },
      { place: TOQUIO, count: 1, people: 1, firstAt: opts.toquioPostAt },
      ...(opts.lisboaPostAt != null ? [{ place: LISBOA, count: 1, people: 1, firstAt: opts.lisboaPostAt }] : []),
    ],
    arcs: [{ from: SP, to: TOQUIO, at: opts.arcAt, count: 1 }],
    startAt: 0,
    endAt: 1000,
  }
}
const keys = (m: MapModel, c: number) => visibleDots(m, 'global', c).map((d) => d.key).sort()

describe('SpreadMap · ponto de destino espera a linha', () => {
  // Caso do relato: post em Tóquio 4 min antes do Drift que liga SP a Tóquio.
  const m = model({ toquioPostAt: 595, arcAt: 600 })

  it('PROVA: com a linha a caminho, Tóquio ainda não aparece', () => {
    expect(keys(m, 0.6)).toEqual(['c:São Paulo'])
    expect(keys(m, 0.6 + DRAW_FRAC / 2)).toEqual(['c:São Paulo'])
  })

  it('PROVA: Tóquio surge quando a linha chega', () => {
    expect(keys(m, 0.6 + DRAW_FRAC)).toEqual(['c:São Paulo', 'c:Tóquio'])
    expect(pointAppearAt(m, spreadDrawWindow).get('c:Tóquio')).toBeCloseTo(0.6 + DRAW_FRAC, 9)
  })

  it('CONTRAPROVA: post feito ali bem antes de a linha sair aparece na hora dele', () => {
    const antes = model({ toquioPostAt: 200, arcAt: 600 })
    expect(keys(antes, 0.25)).toEqual(['c:São Paulo', 'c:Tóquio'])
  })

  it('CONTRAPROVA: ponto sem linha chegando e a origem não mudam', () => {
    const m2 = model({ toquioPostAt: 595, arcAt: 600, lisboaPostAt: 300 })
    expect(keys(m2, 0.3)).toEqual(['c:Lisboa', 'c:São Paulo'])
    expect(keys(m2, 0.29)).toEqual(['c:São Paulo'])
    const post: MapModel = { ...m, points: m.points.map((p) => (p.place.key === SP.key ? { ...p, isOrigin: true } : p)) }
    expect(visibleDots(post, 'post', 0).map((d) => d.key)).toEqual(['c:São Paulo'])
  })

  it('CONTRAPROVA: no fim da barra (e com reduzir movimento, que usa o fim) tudo aparece', () => {
    const tarde = model({ toquioPostAt: 990, arcAt: 980 })
    expect(keys(tarde, 1)).toEqual(['c:São Paulo', 'c:Tóquio'])
  })
})

describe('CityMap (desenho reserva) · mesma regra', () => {
  const opacity = (c: number) => {
    const m = model({ toquioPostAt: 595, arcAt: 600 })
    const { container } = render(createElement(CityMap, { model: m, mode: 'global', cursor: c, label: 'mapa' }))
    const g = container.querySelector('g[data-place="Tóquio"]')!
    const v = g.getAttribute('opacity')
    cleanup()
    return v
  }
  it('PROVA: aqui a linha chega na hora do Drift; antes disso Tóquio fica oculto', () => {
    expect(opacity(0.597)).toBe('0')
    expect(opacity(0.6)).toBe('1')
  })
})
