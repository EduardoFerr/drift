/**
 * Mapa de fundo (tiles) do Mapa v3.1 — puro, sem MapLibre (§7).
 *
 * Padrão: CARTO (Dark Matter no tema escuro, Positron no claro), sem
 * chave. Cada tile pedido conta ao provedor o IP de quem abriu o mapa,
 * por isso:
 *   - a pessoa pode trocar pelo próprio servidor (URL https com {z}{x}{y});
 *   - ou desligar o mapa externo ("Sem mapa externo") e ficar com o
 *     desenho local em SVG (CityMap), que não pede nada a ninguém.
 *
 * Este módulo só monta strings e o style spec; quem pede tile é o
 * MapLibre, carregado sob demanda em SpreadMap.tsx.
 */

export const CARTO_DARK_TILES = [
  'https://a.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png',
  'https://b.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png',
  'https://c.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png',
  'https://d.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png',
] as const

export const CARTO_LIGHT_TILES = [
  'https://a.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png',
  'https://b.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png',
  'https://c.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png',
  'https://d.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png',
] as const

/** Créditos exigidos pelos tiles (OSM + CARTO). Links abrem fora do app. */
export const OSM_COPYRIGHT_URL = 'https://www.openstreetmap.org/copyright'
export const CARTO_ATTRIBUTION_URL = 'https://carto.com/attributions'

export type TileUrlProblem = 'vazio' | 'https' | 'marcadores' | 'invalida'

/**
 * Valida a URL do servidor de tiles próprio. Aceita só https e exige os
 * três marcadores {z}, {x} e {y}. Devolve null quando está ok.
 */
export function tileUrlProblem(raw: string): TileUrlProblem | null {
  const v = raw.trim()
  if (!v) return 'vazio'
  if (!v.startsWith('https://')) return 'https'
  if (!v.includes('{z}') || !v.includes('{x}') || !v.includes('{y}')) return 'marcadores'
  try {
    const u = new URL(v.replace(/\{[xyz]\}/g, '0'))
    if (u.protocol !== 'https:' || !u.hostname) return 'invalida'
  } catch {
    return 'invalida'
  }
  return null
}

export function isValidTileUrl(raw: string | null | undefined): raw is string {
  return typeof raw === 'string' && tileUrlProblem(raw) === null
}

/** Texto curto do problema, para o campo das Configurações. */
export function tileUrlProblemText(p: TileUrlProblem): string {
  switch (p) {
    case 'vazio': return 'Escreva o endereço do servidor.'
    case 'https': return 'O endereço precisa começar com https://'
    case 'marcadores': return 'O endereço precisa ter {z}, {x} e {y}.'
    case 'invalida': return 'Esse endereço não parece válido.'
  }
}

/** URLs de tile em uso: o servidor próprio (se válido) ou o CARTO do tema. */
export function tileUrls(custom: string | null | undefined, dark: boolean): string[] {
  if (isValidTileUrl(custom)) return [custom.trim()]
  return [...(dark ? CARTO_DARK_TILES : CARTO_LIGHT_TILES)]
}

/** O mapa de fundo vem do CARTO (e não de um servidor próprio)? */
export function usesCartoTiles(custom: string | null | undefined): boolean {
  return !isValidTileUrl(custom)
}

export interface RasterStyle {
  version: 8
  sources: Record<string, { type: 'raster'; tiles: string[]; tileSize: number; maxzoom?: number }>
  layers: Array<{ id: string; type: 'background' | 'raster'; source?: string; paint?: Record<string, unknown> }>
}

/**
 * Style spec do MapLibre: só uma camada raster. Sem glyphs nem sprite
 * (nada de fontes ou ícones de terceiros). A atribuição fica na tela, fora
 * do mapa (MapScreen), porque o controle do MapLibre vem desligado.
 */
export function buildMapStyle(custom: string | null | undefined, dark: boolean): RasterStyle {
  return {
    version: 8,
    sources: {
      base: { type: 'raster', tiles: tileUrls(custom, dark), tileSize: 256, maxzoom: 19 },
    },
    layers: [
      { id: 'fundo', type: 'background', paint: { 'background-color': dark ? '#0e0e0e' : '#f4f3ef' } },
      { id: 'base', type: 'raster', source: 'base' },
    ],
  }
}

/**
 * O aparelho desenha WebGL? Testa sem criar contexto quando a API nem
 * existe (jsdom, navegadores muito velhos) — aí o Mapa usa o SVG local.
 */
export function hasWebGL(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false
  const w = window as unknown as { WebGLRenderingContext?: unknown; WebGL2RenderingContext?: unknown }
  if (!w.WebGLRenderingContext && !w.WebGL2RenderingContext) return false
  try {
    const c = document.createElement('canvas')
    return !!(c.getContext('webgl2') || c.getContext('webgl'))
  } catch {
    return false
  }
}
