/**
 * Layout auto-inference — V9.1 (compose simplification).
 *
 * Substitui o seletor manual RETRATO/PAISAGEM/TEXTO no ComposeOverlay por
 * inferência determinística baseada em (a) presença de imagem e (b)
 * aspect ratio da mídia, alinhado a Twitter/Threads/Bluesky.
 *
 * **Determinismo (manifesto §7):** função pura, mesmo input → mesmo
 * output. NÃO consulta `Date.now()`, network, nem prefs locais.
 *
 * **Wire format inalterado:** `Subpost.layout` continua sendo um dos 3
 * valores de `LAYOUT_VALUES`; só muda quem decide o valor (antes user,
 * agora client). Posts antigos com layout explícito renderizam idêntico.
 *
 * **Algoritmo:**
 *   1. sem imagem → 'text' (decorative letter, body editorial)
 *   2. imagem com `meta.dim` válido → ratio = w/h
 *      - ratio < 1 → 'portrait' (3:4, 4:5, 9:16)
 *      - ratio ≥ 1 → 'landscape' (quadrada, 4:3, 16:9, panorama)
 *   3. imagem sem `meta.dim` (ou malformado) → fallback 'landscape'
 *
 * Rodada 2 (D1): o limiar é o mesmo de `imageShapeFromDim`. Retrato
 * preenche o card (cover); quadrada e larga encostam no topo inteiras
 * (contain), com o texto abaixo. Antes o limiar 1.2 jogava a quadrada no
 * retrato e ela ficava em encaixe inteiro com faixa vazia.
 */

import type { LayoutKind } from '../types/drift'
import type { BlobMeta } from './nip94'

/** Limiar w/h: abaixo de 1 é retrato. Quadrada (1.0) é larga. */
const PORTRAIT_RATIO_THRESHOLD = 1

/** Forma da foto no card: retrato cobre o card; larga encosta no topo. */
export type ImageShape = 'portrait' | 'wide'

/**
 * Parseia `meta.dim` (`"WxH"` per NIP-94) em [w, h] de números finitos
 * positivos. Retorna `null` se ausente/malformado/zero.
 */
export function parseDim(dim: string | null | undefined): [number, number] | null {
  if (!dim) return null
  const parts = dim.split('x')
  if (parts.length !== 2) return null
  const w = Number(parts[0])
  const h = Number(parts[1])
  if (!Number.isFinite(w) || !Number.isFinite(h)) return null
  if (w <= 0 || h <= 0) return null
  return [w, h]
}

/**
 * Forma da foto a partir de `meta.dim`. `null` quando não há dim válido
 * (o card então usa o tamanho natural da imagem carregada e, antes dela,
 * o `subpost.layout`). Pura.
 */
export function imageShapeFromDim(dim?: string | null): ImageShape | null {
  const d = parseDim(dim)
  if (!d) return null
  return d[0] / d[1] < PORTRAIT_RATIO_THRESHOLD ? 'portrait' : 'wide'
}

/** Mesma regra para um tamanho natural (w, h) já medido. */
export function imageShapeFromSize(w: number, h: number): ImageShape | null {
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null
  return w / h < PORTRAIT_RATIO_THRESHOLD ? 'portrait' : 'wide'
}

/**
 * Infere `LayoutKind` a partir do conteúdo do subpost. Pure function.
 *
 * @param _text   texto do subpost (não usado hoje, reservado pra futuro
 *                — ex.: heuristic "texto longo + imagem pequena" → text).
 *                Prefixed `_` pra manter assinatura estável sem warning.
 * @param imageUrl URL da imagem; `null` se subpost só-texto.
 * @param imageMeta NIP-94 BlobMeta com `dim`. Quando ausente, fallback.
 */
export function inferLayout(
  _text: string,
  imageUrl: string | null,
  imageMeta?: BlobMeta | null,
): LayoutKind {
  if (!imageUrl) return 'text'
  return imageShapeFromDim(imageMeta?.dim) === 'portrait' ? 'portrait' : 'landscape'
}
