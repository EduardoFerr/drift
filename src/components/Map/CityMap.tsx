/**
 * Mapa v3.1 (05a/05b): cidades por lat/lon sobre uma grade, em SVG puro.
 * Offline por construção — nenhum tile, fonte ou script externo.
 *
 * `cursor` ∈ [0,1] é o tempo da barra: pontos aparecem quando chegam,
 * arcos se desenham da origem até o destino (pathLength = 1).
 */

import { useMemo } from 'react'
import { fitProjection, timeFraction, type MapMode, type MapModel } from '../../lib/map-view'

export const MAP_W = 336
export const MAP_H = 360

const INK = 'var(--drift-text)'
const LINE = 'var(--drift-line, var(--drift-border))'
const BG = 'var(--drift-surface)'
const RED = 'var(--drift-red, var(--drift-accent))'
const RED_TEXT = 'var(--drift-accent)'

/** Janela (fração da barra) em que um arco se desenha até o destino. */
const ARC_DRAW = 0.08

export function CityMap({
  model,
  mode,
  cursor,
  label,
}: {
  model: MapModel
  mode: MapMode
  cursor: number
  /** Resumo para leitor de tela (o SVG é uma imagem). */
  label: string
}) {
  const proj = useMemo(
    () => fitProjection(model.points.map((p) => p.place), MAP_W, MAP_H),
    [model.points],
  )
  const maxCount = Math.max(1, ...model.points.map((p) => p.count))
  const frac = (at: number) => timeFraction(at, model.startAt, model.endAt)
  const labels = placeLabels(model, mode, proj, maxCount)

  return (
    <svg
      viewBox={`0 0 ${MAP_W} ${MAP_H}`}
      width="100%"
      role="img"
      aria-label={label}
      className="block h-auto max-h-[52vh] w-full"
      data-testid="city-map"
    >
      <title>{label}</title>
      <g aria-hidden="true">
        {proj.gridLng.map((v) => (
          <line key={`x${v}`} x1={proj.x(v)} y1={0} x2={proj.x(v)} y2={MAP_H} stroke={LINE} strokeWidth={1} />
        ))}
        {proj.gridLat.map((v) => (
          <line key={`y${v}`} x1={0} y1={proj.y(v)} x2={MAP_W} y2={proj.y(v)} stroke={LINE} strokeWidth={1} />
        ))}

        {mode === 'post' &&
          model.arcs.map((a) => {
            const x1 = proj.x(a.from.lng), y1 = proj.y(a.from.lat)
            const x2 = proj.x(a.to.lng), y2 = proj.y(a.to.lat)
            const mx = (x1 + x2) / 2 + (y2 - y1) * 0.18
            const my = (y1 + y2) / 2 - (x2 - x1) * 0.18
            const t = frac(a.at)
            const s0 = Math.max(0, t - ARC_DRAW)
            const local = cursor >= t ? 1 : cursor <= s0 ? 0 : (cursor - s0) / (t - s0)
            return (
              <path
                key={`${a.from.key}>${a.to.key}`}
                data-arc={`${a.from.label}>${a.to.label}`}
                d={`M${x1} ${y1}Q${mx} ${my} ${x2} ${y2}`}
                fill="none"
                stroke={INK}
                strokeWidth={2}
                strokeLinecap="round"
                pathLength={1}
                strokeDasharray="1"
                strokeDashoffset={1 - local}
              />
            )
          })}

        {model.points.map((p) => {
          if (p.isOrigin) return null
          const x = proj.x(p.place.lng), y = proj.y(p.place.lat)
          const visible = frac(p.firstAt) <= cursor + 1e-9
          const k = 1 + 8 * Math.sqrt(p.count / maxCount)
          const lab = labels.get(p.place.key)
          const rCore = mode === 'post' ? 3.5 + Math.min(4, p.count) : 2 + k * 0.5
          return (
            <g key={p.place.key} opacity={visible ? 1 : 0} style={{ transition: 'opacity 200ms' }} data-place={p.place.label}>
              {mode !== 'post' && <circle cx={x} cy={y} r={3 + k * 1.6} fill={INK} fillOpacity={0.14} />}
              <circle cx={x} cy={y} r={rCore} fill={INK} />
              {lab && (
                <text
                  x={lab.x}
                  y={y + 4}
                  textAnchor={lab.anchor}
                  fill={INK}
                  stroke={BG}
                  strokeWidth={4}
                  paintOrder="stroke"
                  className="font-sans text-[12px] font-semibold"
                >
                  {p.place.label}
                </text>
              )}
            </g>
          )
        })}

        {model.points
          .filter((p) => p.isOrigin)
          .map((p) => {
            const x = proj.x(p.place.lng), y = proj.y(p.place.lat)
            const lab = labels.get(p.place.key)
            return (
              <g key={`o:${p.place.key}`} data-place={p.place.label} data-origin="true">
                <circle cx={x} cy={y} r={11} fill={BG} stroke={RED} strokeWidth={2} />
                <circle cx={x} cy={y} r={7} fill={RED} />
                {lab && (
                  <text x={lab.x} y={y + 4} textAnchor={lab.anchor} fill={RED_TEXT} stroke={BG} strokeWidth={4} paintOrder="stroke" className="font-sans text-[12px] font-bold">
                    {p.place.label}
                  </text>
                )}
              </g>
            )
          })}
      </g>
    </svg>
  )
}

/** Raio do ponto (mesma conta do desenho). */
function coreRadius(mode: MapMode, count: number, maxCount: number, isOrigin?: boolean): number {
  if (isOrigin) return 11
  if (mode === 'post') return 3.5 + Math.min(4, count)
  return 2 + (1 + 8 * Math.sqrt(count / maxCount)) * 0.5
}

/**
 * Posição dos nomes sem sobreposição: origem primeiro, depois os maiores;
 * tenta à direita, depois à esquerda; se não couber sem encostar em outro
 * nome ou sair da caixa, o lugar fica sem nome no mapa (a lista tem todos).
 */
function placeLabels(
  model: MapModel,
  mode: MapMode,
  proj: { x: (lng: number) => number; y: (lat: number) => number },
  maxCount: number,
): Map<string, { x: number; anchor: 'start' | 'end' }> {
  const out = new Map<string, { x: number; anchor: 'start' | 'end' }>()
  const boxes: Array<[number, number, number, number]> = []
  const limit = mode === 'post' ? 14 : 8
  const order = [...model.points].sort((a, b) => (a.isOrigin ? -1 : b.isOrigin ? 1 : b.count - a.count))
  for (const p of order) {
    if (out.size >= limit) break
    const x = proj.x(p.place.lng), y = proj.y(p.place.lat)
    const r = coreRadius(mode, p.count, maxCount, p.isOrigin)
    const w = p.place.label.length * 6.6 + 4
    const tries: Array<{ x0: number; lx: number; anchor: 'start' | 'end' }> = [
      { x0: x + r + 5, lx: x + r + 5, anchor: 'start' },
      { x0: x - r - 5 - w, lx: x - r - 5, anchor: 'end' },
    ]
    for (const t of tries) {
      const box: [number, number, number, number] = [t.x0, y - 9, t.x0 + w, y + 7]
      if (box[0] < 2 || box[2] > MAP_W - 2) continue
      if (boxes.some((b) => b[0] < box[2] && box[0] < b[2] && b[1] < box[3] && box[1] < b[3])) continue
      boxes.push(box)
      out.set(p.place.key, { x: t.lx, anchor: t.anchor })
      break
    }
  }
  return out
}
