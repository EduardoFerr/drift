/**
 * Rótulos do mapa padrão (OpenFreeMap) em português e sem caixa-alta.
 *
 * Os estilos do OpenFreeMap escrevem os nomes em latim/inglês e com
 * `text-transform: uppercase` ("UNITED STATES", "РОССИЯ"). O drift fala
 * pt-BR e não força MAIÚSCULAS, então, ao carregar o estilo, troca o texto
 * dos rótulos de lugar e de água por `name:pt` (com recuo para o nome
 * latino e depois o local) e tira a caixa-alta e o espaçamento largo.
 *
 * Só mexe em camadas `symbol` de lugar e água: `place_*`/`label_*`
 * (estilos dark e positron), `water_name*` e `waterway*`. Nomes de rua,
 * aeroportos e números de rodovia ficam como vêm.
 */

/** Expressão do MapLibre: nome em português, senão o latino, senão o local. */
export const PT_NAME = ['coalesce', ['get', 'name:pt'], ['get', 'name:latin'], ['get', 'name']] as const

interface StyleLayerLike { id: string; type: string; layout?: Record<string, unknown> }
interface MapLike {
  getStyle?: () => { layers?: StyleLayerLike[] } | undefined
  setLayoutProperty: (layer: string, prop: string, value: unknown) => void
}

export function isPlaceLabelLayer(l: StyleLayerLike): boolean {
  return l.type === 'symbol' && /^(place_|label_|water_name|waterway)/.test(l.id) && !!l.layout?.['text-field']
}

/** Aplica os rótulos em português. Devolve quantas camadas mudou. */
export function localizeMapLabels(map: MapLike): number {
  const layers = map.getStyle?.()?.layers ?? []
  let n = 0
  for (const l of layers) {
    if (!isPlaceLabelLayer(l)) continue
    try {
      map.setLayoutProperty(l.id, 'text-field', PT_NAME)
      map.setLayoutProperty(l.id, 'text-transform', 'none')
      map.setLayoutProperty(l.id, 'text-letter-spacing', 0)
      n += 1
    } catch { /* camada sumiu no meio da troca de estilo: ignora */ }
  }
  return n
}
