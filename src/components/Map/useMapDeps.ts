/**
 * loadMapDeps — carrega MapLibre + deck.gl sob demanda (restaurado de
 * src/components/Feed/useMapDeps.ts, f88bee5).
 *
 * Nada aqui é importado estaticamente: os `import()` viram chunks
 * próprios (maplibre-gl-*, spreadMapLayers-*), baixados só quando o Mapa abre com o mapa de fundo ligado.
 * O entry e o MapScreen não crescem.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
export type MaplibreStatic = { Map: any }
export type LayerCtor = new (props: any) => any
export type OverlayInstance = { setProps: (p: { layers: unknown[] }) => void; finalize?: () => void }
export type OverlayCtor = new (props: { layers: unknown[]; interleaved?: boolean }) => OverlayInstance
/* eslint-enable @typescript-eslint/no-explicit-any */

export interface MapDeps {
  maplibregl: MaplibreStatic
  MapboxOverlay: OverlayCtor
  layers: {
    ScatterplotLayer: LayerCtor
    ArcLayer: LayerCtor
  }
}

let pending: Promise<MapDeps> | null = null

export function loadMapDeps(): Promise<MapDeps> {
  if (pending) return pending
  const p = Promise.all([
    import('maplibre-gl'),
    import('./spreadMapLayers'),
  ]).then(([maplibreModule, layersWrapper]) => ({
    maplibregl: ((maplibreModule as { default?: unknown }).default ?? maplibreModule) as MaplibreStatic,
    MapboxOverlay: layersWrapper.MapboxOverlay as unknown as OverlayCtor,
    layers: {
      ScatterplotLayer: layersWrapper.ScatterplotLayer as unknown as LayerCtor,
      ArcLayer: layersWrapper.ArcLayer as unknown as LayerCtor,
    },
  }))
  pending = p
  // Falha (offline, chunk sumiu): a próxima abertura tenta de novo.
  p.catch(() => { if (pending === p) pending = null })
  return p
}
