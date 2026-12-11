/**
 * Mapa v3.1 (05a/05b): cidades por lat/lon sobre uma grade, em SVG puro.
 * Offline por construção — nenhum tile, fonte ou script externo.
 *
 * `cursor` ∈ [0,1] é o tempo da barra: pontos aparecem quando chegam,
 * arcos se desenham da origem até o destino (pathLength = 1).
 */

import { useMemo } from 'react'
import { fitProjection, pointAppearAt, timeFraction, type MapMode, type MapModel } from '../../lib/map-view'
import { FAINT_ALPHA } from '../../lib/map-color'
import { placeMapLabels, unlabeledNote, type LabelPoint, type PlacedLabel } from '../../lib/map-labels'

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
  // Aqui a linha de horário t se desenha de t - ARC_DRAW até t; o ponto de
  // destino surge quando ela chega (pointAppearAt).
  const appear = useMemo(() => pointAppearAt(model, (t) => [Math.max(0, t - ARC_DRAW), t]), [model])
  const labels = useMemo(() => placeLabels(model, mode, proj, maxCount), [model, mode, proj, maxCount])
  const missing = model.points.length - labels.size
  const fullLabel = missing > 0 ? `${label} ${unlabeledNote(missing)}` : label

  return (
    <svg
      viewBox={`0 0 ${MAP_W} ${MAP_H}`}
      width="100%"
      role="img"
      aria-label={fullLabel}
      className="block h-auto max-h-[52vh] w-full"
      data-testid="city-map"
    >
      <title>{fullLabel}</title>
      <g aria-hidden="true">
        {proj.gridLng.map((v) => (
          <line key={`x${v}`} x1={proj.x(v)} y1={0} x2={proj.x(v)} y2={MAP_H} stroke={LINE} strokeWidth={1} />
        ))}
        {proj.gridLat.map((v) => (
          <line key={`y${v}`} x1={0} y1={proj.y(v)} x2={MAP_W} y2={proj.y(v)} stroke={LINE} strokeWidth={1} />
        ))}

        {/* Linhas em todos os modos (antes: só Este post; Global e Sua rede
            ficavam sem malha no desenho reserva). Conta nova: fina e clara. */}
        {model.arcs.map((a) => {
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
                strokeWidth={a.faint ? 1.5 : 2}
                strokeOpacity={a.faint ? FAINT_ALPHA : 1}
                data-faint={a.faint ? 'true' : undefined}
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
          const visible = (appear.get(p.place.key) ?? frac(p.firstAt)) <= cursor + 1e-9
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
                  y={lab.y}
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
                  <text x={lab.x} y={lab.y} textAnchor={lab.anchor} fill={RED_TEXT} stroke={BG} strokeWidth={4} paintOrder="stroke" className="font-sans text-[12px] font-bold">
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

/** Raio do MAIOR círculo desenhado do ponto (halo incluso) — mesma conta do desenho. */
function outerRadius(mode: MapMode, count: number, maxCount: number, isOrigin?: boolean): number {
  if (isOrigin) return 11 + 1 // anel de 11 + metade do traço de 2
  if (mode === 'post') return 3.5 + Math.min(4, count)
  return 3 + (1 + 8 * Math.sqrt(count / maxCount)) * 1.6
}

/**
 * Nomes sem sobreposição (src/lib/map-labels.ts): origem primeiro, depois
 * os maiores; tenta à direita, à esquerda, acima e abaixo; os halos dos
 * pontos são obstáculos. Quem não couber fica sem nome no mapa (a lista
 * tem todos, e o aria-label diz quantos).
 */
function placeLabels(
  model: MapModel,
  mode: MapMode,
  proj: { x: (lng: number) => number; y: (lat: number) => number },
  maxCount: number,
): Map<string, PlacedLabel> {
  const points: LabelPoint[] = model.points.map((p) => ({
    key: p.place.key,
    label: p.place.label,
    x: proj.x(p.place.lng),
    y: proj.y(p.place.lat),
    r: outerRadius(mode, p.count, maxCount, p.isOrigin),
    isOrigin: p.isOrigin,
    weight: p.count,
  }))
  return placeMapLabels(points, { width: MAP_W, height: MAP_H })
}
