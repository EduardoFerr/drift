/**
 * useMapInstance — monta MapLibre + overlay deck.gl num container
 * (restaurado de src/components/Feed/useMapInstance.ts, f88bee5).
 *
 * O hook não devolve a instância: `onReady` roda dentro do efeito, com
 * `{ map, overlay, deps }`, e pode devolver uma limpeza. Assim nenhuma
 * referência ao mapa escapa do ciclo de vida do efeito.
 *
 * Novo na v3.1: `onFail`. O Mapa volta ao desenho local (CityMap) quando:
 *   - 'webgl'  — o MapLibre não consegue criar o contexto (ou o perde);
 *   - 'tiles'  — os tiles não chegam (offline, servidor fora, bloqueio):
 *                erros seguidos sem nenhum tile bom, ou nenhum tile
 *                chega em LOAD_TIMEOUT_MS (rede lenta que já desenhou
 *                parte do mapa não conta como falha);
 *   - 'init'   — o código do mapa não baixou (chunk fora do cache, offline).
 */

import { useEffect, useRef } from 'react'
import { loadMapDeps, type MapDeps, type OverlayInstance } from './useMapDeps'
import { localizeMapLabels } from './mapLabels'

export type MapFailReason = 'webgl' | 'tiles' | 'init'

/** Sem nenhum tile bom depois de tantos erros: o mapa de fundo falhou. */
export const TILE_ERRORS_BEFORE_FAIL = 3
/** Tempo máximo até o primeiro tile chegar (ou o mapa carregar inteiro). */
export const LOAD_TIMEOUT_MS = 12000

export interface MapInstanceHandle {
  /** Instância maplibregl.Map (tipo opaco). */
  map: unknown
  /** Overlay deck.gl já ligado ao mapa. */
  overlay: OverlayInstance
  deps: MapDeps
}

export interface UseMapInstanceOptions {
  containerRef: React.RefObject<HTMLDivElement>
  /** Style spec do MapLibre (src/lib/map-tiles.ts). */
  style: unknown
  center: [number, number]
  zoom: number
  /** Sem animações de câmera nem fade de tiles (reduzir movimento). */
  reducedMotion?: boolean
  onReady: (handle: MapInstanceHandle) => (() => void) | void
  onFail?: (reason: MapFailReason) => void
  /** Mudança aqui recria o mapa (ex.: troca de tiles ou de tema). */
  deps: ReadonlyArray<unknown>
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function useMapInstance(opts: UseMapInstanceOptions): void {
  const { containerRef, style, center, zoom, reducedMotion = false, deps } = opts
  // Callbacks mais recentes sem recriar o mapa a cada render.
  const cb = useRef({ onReady: opts.onReady, onFail: opts.onFail })
  cb.current = { onReady: opts.onReady, onFail: opts.onFail }

  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    let cancelled = false
    let failed = false
    let map: any = null
    let callerCleanup: (() => void) | void = undefined
    let timer: ReturnType<typeof setTimeout> | null = null

    const fail = (reason: MapFailReason) => {
      if (cancelled || failed) return
      failed = true
      cb.current.onFail?.(reason)
    }

    void (async () => {
      let mapDeps: MapDeps
      try {
        mapDeps = await loadMapDeps()
      } catch {
        fail('init')
        return
      }
      if (cancelled) return
      try {
        map = new mapDeps.maplibregl.Map({
          container: el,
          style,
          center,
          zoom,
          attributionControl: false,
          dragRotate: false,
          pitchWithRotate: false,
          touchPitch: false,
          fadeDuration: reducedMotion ? 0 : 300,
          renderWorldCopies: false,
        })
      } catch {
        // Sem contexto WebGL (ou GPU na lista negra): desenho local.
        fail('webgl')
        return
      }

      let loaded = false
      let tilesOk = 0
      let tileErrors = 0
      map.on('load', () => {
        loaded = true
        // Estilo padrão (URL do OpenFreeMap): rótulos em pt-BR, sem caixa-alta.
        if (typeof style === 'string') localizeMapLabels(map)
        if (timer) { clearTimeout(timer); timer = null }
      })
      map.on('data', (e: any) => {
        if (e?.dataType === 'source' && e?.tile) tilesOk += 1
      })
      // O estilo padrão vem por URL (OpenFreeMap): se nem o estilo chega,
      // não há tile por vir — cai no desenho local na hora.
      let styleLoaded = typeof style !== 'string'
      map.on('style.load', () => { styleLoaded = true })
      map.on('error', () => {
        if (!styleLoaded && tilesOk === 0) { fail('tiles'); return }
        tileErrors += 1
        if (tilesOk === 0 && tileErrors >= TILE_ERRORS_BEFORE_FAIL) fail('tiles')
      })
      try {
        map.getCanvas?.()?.addEventListener?.('webglcontextlost', () => fail('webgl'))
      } catch { /* noop */ }
      timer = setTimeout(() => { if (!loaded && tilesOk === 0) fail('tiles') }, LOAD_TIMEOUT_MS)

      try {
        const overlay = new mapDeps.MapboxOverlay({ layers: [] })
        map.addControl(overlay)
        callerCleanup = cb.current.onReady({ map, overlay, deps: mapDeps })
      } catch {
        fail('webgl')
      }
    })()

    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
      if (typeof callerCleanup === 'function') {
        try { callerCleanup() } catch { /* noop */ }
      }
      try { (map as any)?.remove() } catch { /* noop */ }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
}
/* eslint-enable @typescript-eslint/no-explicit-any */
