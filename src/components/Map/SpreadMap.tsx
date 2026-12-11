/**
 * SpreadMap — o mapa de verdade da malha (MapLibre GL + deck.gl).
 *
 * Restaurado de src/components/Feed/SpreadMap.tsx (removido em f88bee5) e
 * refeito para a tela Mapa v3.1: recebe o MESMO modelo do desenho local
 * (src/lib/map-view.ts, com k-anonimato K ≥ 3 já aplicado: cidade com
 * menos de 3 pessoas aparece como o estado) e o cursor da MapTimeline.
 *
 *   - Global / Sua rede: pontos por lugar + a malha (arcos de quem espalhou
 *     de onde para onde), que se desenha conforme a barra de tempo anda.
 *   - Este post: o caminho do post (cascata), origem em vermelho.
 *
 * Carregado só quando o Mapa abre com mapa de fundo ligado (React.lazy no
 * MapScreen); MapLibre e deck.gl vêm por import() em useMapDeps. Qualquer
 * falha (sem WebGL, tiles fora, código não baixou) chama `onFail` e o
 * MapScreen volta ao CityMap (SVG local).
 */

import 'maplibre-gl/dist/maplibre-gl.css'
import { useEffect, useMemo, useRef } from 'react'
import { pointAppearAt, type MapMode, type MapModel } from '../../lib/map-view'
import type { MapStyle } from '../../lib/map-tiles'
import {
  arcColor,
  buildVisSegs,
  DRAW_FRAC,
  FAINT_ALPHA,
  glowColor,
  glowDensityFactor,
  mapPalette,
  type DrawArc,
  type MapPalette,
  type RGBA,
  type TimedArc,
} from '../../lib/map-color'
import type { MapView } from '../../types/drift'
import type { LayerCtor } from './useMapDeps'
import { useMapInstance, type MapFailReason, type MapInstanceHandle } from './useMapInstance'

export interface SpreadMapProps {
  model: MapModel
  mode: MapMode
  /** [0,1] — tempo da barra (MapTimeline). */
  cursor: number
  /** Reduzir movimento: arcos completos, sem animação de câmera. */
  reduced: boolean
  /** Resumo para leitor de tela (o canvas é uma imagem). */
  label: string
  /**
   * Style spec do MapLibre (buildMapStyle em src/lib/map-tiles.ts:
   * OpenFreeMap ou o servidor próprio). Montado no MapScreen: assim este chunk não
   * importa nada do chunk do MapScreen além de tipos.
   */
  mapStyle: MapStyle
  dark: boolean
  /** Enquadramento inicial (Configurações › Mapa). */
  framing: MapView
  onFail: (reason: MapFailReason) => void
}

/** Fração [0,1] de `at` na janela (mesma conta de timeFraction em map-view). */
function frac(at: number, start: number, end: number): number {
  if (end <= start) return 1
  return Math.min(1, Math.max(0, (at - start) / (end - start)))
}

interface DotDatum {
  key: string
  position: [number, number]
  radius: number
  origin: boolean
  halo: boolean
}

/** Aqui a linha de horário t sai em t e chega em t + DRAW_FRAC (buildVisSegs). */
export const spreadDrawWindow = (t: number): [number, number] => [t, t >= 1 ? 1 : Math.min(1, t + DRAW_FRAC)]

/**
 * Pontos visíveis no cursor. Ponto que recebe uma linha só surge quando a
 * linha chega (pointAppearAt); antes, surgia na saída e a linha vinha depois.
 */
export function visibleDots(model: MapModel, mode: MapMode, cursor: number): DotDatum[] {
  const maxCount = Math.max(1, ...model.points.map((p) => p.count))
  const appear = pointAppearAt(model, spreadDrawWindow)
  const out: DotDatum[] = []
  for (const p of model.points) {
    const visible = p.isOrigin || (appear.get(p.place.key) ?? frac(p.firstAt, model.startAt, model.endAt)) <= cursor + 1e-9
    if (!visible) continue
    const k = 1 + 8 * Math.sqrt(p.count / maxCount)
    out.push({
      key: p.place.key,
      position: [p.place.lng, p.place.lat],
      radius: p.isOrigin ? 7 : mode === 'post' ? 3.5 + Math.min(4, p.count) : 2 + k * 0.5,
      origin: !!p.isOrigin,
      halo: mode !== 'post' && !p.isOrigin,
    })
  }
  return out
}

/** Arcos do modelo com horário em fração da janela (entrada do buildVisSegs). */
export function timedArcs(model: MapModel): TimedArc[] {
  return model.arcs.map((a) => ({
    key: `${a.from.key}>${a.to.key}`,
    from: [a.from.lng, a.from.lat],
    to: [a.to.lng, a.to.lat],
    t: frac(a.at, model.startAt, model.endAt),
    count: a.count ?? 1,
    ...(a.faint ? { faint: true } : {}),
  }))
}

/** Caixa [[oeste, sul], [leste, norte]] dos lugares e pontas de arco. */
export function modelBounds(model: MapModel): [[number, number], [number, number]] | null {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity
  const add = (lng: number, lat: number) => {
    w = Math.min(w, lng); e = Math.max(e, lng); s = Math.min(s, lat); n = Math.max(n, lat)
  }
  for (const p of model.points) add(p.place.lng, p.place.lat)
  for (const a of model.arcs) { add(a.from.lng, a.from.lat); add(a.to.lng, a.to.lat) }
  if (!Number.isFinite(w)) return null
  // Caixa mínima (~4°) para um lugar só não virar zoom de rua.
  const pad = 2
  if (e - w < pad * 2) { const c = (w + e) / 2; w = c - pad; e = c + pad }
  if (n - s < pad * 2) { const c = (s + n) / 2; s = c - pad; n = c + pad }
  return [[w, s], [e, n]]
}

function withAlpha(rgb: readonly number[], a: number): RGBA {
  return [rgb[0]!, rgb[1]!, rgb[2]!, Math.round(a)]
}

function makeLayers(
  L: { ScatterplotLayer: LayerCtor; ArcLayer: LayerCtor },
  pal: MapPalette,
  dots: DotDatum[],
  segs: DrawArc[],
  cursor: number,
): unknown[] {
  const glowF = glowDensityFactor(segs.length)
  const arrived = segs.filter((d) => d.draw >= 1)
  return [
    new L.ArcLayer({
      id: 'malha-halo',
      // Conta nova: sem brilho.
      data: segs.filter((d) => !d.faint),
      getSourcePosition: (d: DrawArc) => d.from,
      getTargetPosition: (d: DrawArc) => d.tip,
      getHeight: (d: DrawArc) => 0.35 * d.draw,
      greatCircle: false,
      getWidth: (d: DrawArc) => (5 + Math.min(4, d.count)) * (0.55 + 0.45 * glowF),
      widthUnits: 'pixels',
      getSourceColor: (d: DrawArc) => glowColor(pal, d, glowF),
      getTargetColor: (d: DrawArc) => glowColor(pal, d, glowF),
      parameters: { depthTest: false },
      updateTriggers: { getSourceColor: [cursor, glowF], getTargetColor: [cursor, glowF], getWidth: glowF, getHeight: cursor, getTargetPosition: cursor },
    }),
    new L.ArcLayer({
      id: 'malha',
      data: segs,
      getSourcePosition: (d: DrawArc) => d.from,
      getTargetPosition: (d: DrawArc) => d.tip,
      getHeight: (d: DrawArc) => 0.35 * d.draw,
      greatCircle: false,
      getWidth: (d: DrawArc) => (d.faint ? 1.5 : 1.5 + Math.min(2.5, Math.log2(d.count + 1))),
      widthUnits: 'pixels',
      getSourceColor: (d: DrawArc) => arcColor(pal, d, 'source'),
      getTargetColor: (d: DrawArc) => arcColor(pal, d, 'target'),
      parameters: { depthTest: false },
      updateTriggers: { getSourceColor: cursor, getTargetColor: cursor, getHeight: cursor, getTargetPosition: cursor },
    }),
    // Ponta de chegada de cada arco (o destino pode não ser um ponto de post).
    new L.ScatterplotLayer({
      id: 'malha-chegadas',
      data: arrived,
      getPosition: (d: DrawArc) => d.to,
      getRadius: 3,
      radiusUnits: 'pixels',
      getFillColor: (d: DrawArc) => withAlpha(pal.ink, 200 * d.recency * (d.faint ? FAINT_ALPHA : 1)),
      updateTriggers: { getFillColor: cursor },
    }),
    new L.ScatterplotLayer({
      id: 'lugares-halo',
      data: dots.filter((d) => d.halo),
      getPosition: (d: DotDatum) => d.position,
      getRadius: (d: DotDatum) => d.radius * 2.4,
      radiusUnits: 'pixels',
      getFillColor: withAlpha(pal.ink, 40),
    }),
    new L.ScatterplotLayer({
      id: 'lugares',
      data: dots,
      getPosition: (d: DotDatum) => d.position,
      getRadius: (d: DotDatum) => d.radius,
      radiusUnits: 'pixels',
      stroked: true,
      lineWidthUnits: 'pixels',
      getLineWidth: (d: DotDatum) => (d.origin ? 3 : 1.5),
      getLineColor: withAlpha(pal.ring, 255),
      getFillColor: (d: DotDatum) => withAlpha(d.origin ? pal.origin : pal.ink, 255),
    }),
  ]
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function SpreadMap({ model, mode, cursor, reduced, label, mapStyle, dark, framing, onFail }: SpreadMapProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const handleRef = useRef<MapInstanceHandle | null>(null)
  const pal = mapPalette(dark)
  const arcs = useMemo(() => timedArcs(model), [model])
  const bounds = useMemo(() => modelBounds(model), [model])

  // Estado mais recente para o onReady (que roda depois, assíncrono).
  const latest = useRef({ model, mode, cursor, reduced, arcs, bounds, pal, framing, label })
  latest.current = { model, mode, cursor, reduced, arcs, bounds, pal, framing, label }

  const draw = () => {
    const h = handleRef.current
    if (!h) return
    const s = latest.current
    const p = s.reduced ? 1 : s.cursor
    h.overlay.setProps({
      layers: makeLayers(h.deps.layers, s.pal, visibleDots(s.model, s.mode, p), buildVisSegs(s.arcs, p, s.reduced), p),
    })
  }

  const frame = (animate: boolean) => {
    const h = handleRef.current
    if (!h) return
    const { bounds: b, framing: f, reduced: r } = latest.current
    const map = h.map as any
    try {
      if (f === 'open' || !b) map.jumpTo({ center: [-30, 10], zoom: 0.6 })
      else map.fitBounds(b, { padding: 36, maxZoom: 7, animate: animate && !r, duration: r ? 0 : 600 })
    } catch { /* noop */ }
  }

  useMapInstance({
    containerRef,
    style: mapStyle,
    center: [-47, -15],
    zoom: 2,
    reducedMotion: reduced,
    onFail,
    deps: [mapStyle],
    onReady: (h) => {
      handleRef.current = h
      try { (h.map as any).getCanvas?.()?.setAttribute('aria-label', latest.current.label) } catch { /* noop */ }
      frame(false)
      draw()
      return () => { handleRef.current = null }
    },
  })

  // Cursor, modo ou modelo mudou: redesenha as camadas (sem recriar o mapa).
  useEffect(draw, [model, mode, cursor, reduced, arcs, pal]) // eslint-disable-line react-hooks/exhaustive-deps
  // Modelo novo (troca de modo/post): reenquadra.
  useEffect(() => { frame(true) }, [bounds, framing]) // eslint-disable-line react-hooks/exhaustive-deps

  // O canvas do MapLibre recebe o resumo (ele é focável para mover o mapa).
  useEffect(() => {
    try { (handleRef.current?.map as any)?.getCanvas?.()?.setAttribute('aria-label', label) } catch { /* noop */ }
  }, [label])

  return (
    <div data-testid="spread-map" className="relative">
      <p className="sr-only">{label}</p>
      <div ref={containerRef} className="relative block aspect-[336/360] max-h-[52vh] w-full bg-drift-surf2" />
    </div>
  )
}
/* eslint-enable @typescript-eslint/no-explicit-any */
