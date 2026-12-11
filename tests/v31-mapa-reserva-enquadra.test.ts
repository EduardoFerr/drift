// @vitest-environment jsdom
/**
 * Mapa reserva (CityMap, sem mapa de fundo) enquadra TUDO o que desenha.
 *
 * Exercício 2, N3: no Mapa › Este post, quando o mapa de fundo não carregou,
 * o desenho local enquadrava só os pontos. Com Drifts só de conta nova, o
 * único ponto é a origem e as linhas claras saíam da moldura. O mapa com
 * fundo (`modelBounds`) já incluía as pontas dos arcos.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { createElement } from 'react'
import { render, cleanup } from '@testing-library/react'
import { CityMap, MAP_W, MAP_H } from '../src/components/Map/CityMap'
import { fitProjection, modelCoords, type MapModel } from '../src/lib/map-view'
import type { Place } from '../src/lib/map-places'

afterEach(cleanup)

const state = (name: string, lat: number, lng: number): Place => ({ key: `s:${name}`, label: name, lat, lng, level: 'state' })
const SP = state('São Paulo (estado)', -23.55, -46.63)
const RJ = state('Rio de Janeiro (estado)', -22.9, -43.2)
const DF = state('Distrito Federal', -15.79, -47.88)
const JP = state('Japão', 35.68, 139.69)

// Caso do exercício: só a origem vira ponto; os Drifts são de conta nova.
const soClaros: MapModel = {
  points: [{ place: SP, count: 0, people: 1, firstAt: 0, isOrigin: true }],
  arcs: [
    { from: SP, to: RJ, at: 200, faint: true },
    { from: SP, to: DF, at: 400, faint: true },
    { from: SP, to: JP, at: 600, faint: true },
  ],
  startAt: 0,
  endAt: 1000,
}

const dentro = (x: number, y: number) => x >= 0 && x <= MAP_W && y >= 0 && y <= MAP_H

describe('Mapa reserva · enquadramento', () => {
  it('modelCoords inclui pontos e as duas pontas de cada arco', () => {
    const c = modelCoords(soClaros)
    expect(c).toHaveLength(1 + 2 * 3)
    expect(c).toContainEqual(expect.objectContaining({ lat: JP.lat, lng: JP.lng }))
  })

  it('PROVA: todas as pontas das linhas ficam dentro da moldura', () => {
    const { container } = render(createElement(CityMap, { model: soClaros, mode: 'post', cursor: 1, label: 'Mapa' }))
    const arcos = [...container.querySelectorAll('path[data-arc]')]
    expect(arcos.length).toBe(3)
    for (const p of arcos) {
      const nums = (p.getAttribute('d') ?? '').match(/-?\d+(\.\d+)?/g)!.map(Number)
      const [x0, y0] = [nums[0]!, nums[1]!]
      const [x1, y1] = [nums[nums.length - 2]!, nums[nums.length - 1]!]
      expect(dentro(x0, y0), `início de ${p.getAttribute('data-arc')}`).toBe(true)
      expect(dentro(x1, y1), `fim de ${p.getAttribute('data-arc')}`).toBe(true)
    }
  })

  it('CONTRAPROVA: enquadrar só os pontos deixaria Japão fora', () => {
    const soPontos = fitProjection(soClaros.points.map((p) => p.place), MAP_W, MAP_H)
    expect(dentro(soPontos.x(JP.lng), soPontos.y(JP.lat))).toBe(false)
  })

  it('CONTRAPROVA: sem arcos, um ponto só continua com a caixa mínima', () => {
    const um: MapModel = { ...soClaros, arcs: [] }
    const p = fitProjection(modelCoords(um), MAP_W, MAP_H)
    const q = fitProjection([SP], MAP_W, MAP_H)
    expect(p.x(RJ.lng)).toBeCloseTo(q.x(RJ.lng))
    expect(p.y(RJ.lat)).toBeCloseTo(q.y(RJ.lat))
  })
})
