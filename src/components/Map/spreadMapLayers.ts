/**
 * Camadas deck.gl do Mapa — reexport ESTÁTICO para o Rollup podar o resto
 * do pacote (restaurado de src/components/Feed/spreadMapLayers.ts, f88bee5).
 *
 * `await import('@deck.gl/layers')` + desestruturar é dinâmico do ponto de
 * vista do Rollup e mantém todo o barrel. Importando só o que o Mapa usa
 * aqui, e importando ESTE arquivo de forma preguiçosa (useMapDeps), o
 * chunk fica só com ScatterplotLayer, ArcLayer e o MapboxOverlay (ponte
 * deck.gl ↔ MapLibre) — tudo num chunk nomeado (spreadMapLayers-*), fora
 * do precache e do entry.
 */

export { ScatterplotLayer, ArcLayer } from '@deck.gl/layers'
export { MapboxOverlay } from '@deck.gl/mapbox'
