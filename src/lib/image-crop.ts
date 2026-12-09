/**
 * image-crop.ts — recorte e regravação da foto no aparelho (rodada 2, D2/D3).
 *
 * Parte pura (sem DOM): formatos, geometria do recorte, tamanho de saída,
 * leitura de dimensões do cabeçalho e detecção de metadados (EXIF/GPS/XMP).
 * Parte com DOM: `renderImage`, que decodifica, recorta e regrava em JPEG
 * pelo canvas. A regravação descarta qualquer metadado do arquivo original
 * (local, modelo do aparelho), por isso roda inclusive em "Original".
 *
 * Geometria: a vista é `{ zoom, cx, cy }`. `cx`/`cy` são o centro do quadro
 * em coordenadas normalizadas da imagem (0..1); `zoom` ≥ 1 aproxima a partir
 * do maior quadro que cabe na imagem. `clampView` garante que o quadro fica
 * sempre inteiro dentro da imagem (nenhuma borda vazia no recorte).
 */

export type CropFormat = 'retrato' | 'quadrada' | 'paisagem' | 'original'

/** Proporção largura ÷ altura de cada formato. `null` = a da própria foto. */
export const CROP_ASPECT: Record<CropFormat, number | null> = {
  retrato: 4 / 5,
  quadrada: 1,
  paisagem: 16 / 9,
  original: null,
}

export const CROP_FORMATS: readonly CropFormat[] = ['retrato', 'quadrada', 'paisagem', 'original']

export const CROP_LABEL: Record<CropFormat, string> = {
  retrato: 'Retrato 4:5',
  quadrada: 'Quadrada',
  paisagem: 'Paisagem 16:9',
  original: 'Original',
}

export interface CropView {
  zoom: number
  cx: number
  cy: number
}

export interface CropRect {
  sx: number
  sy: number
  sw: number
  sh: number
}

export const MAX_ZOOM = 4
export const MAX_SIDE = 1920
export const JPEG_QUALITY = 0.85

/** Aviso único quando a foto não pôde ser regravada (nada sai do aparelho). */
export const PROCESS_FAILED_MESSAGE = 'Não deu para preparar a foto. Nada foi enviado.'

export function initialView(): CropView {
  return { zoom: 1, cx: 0.5, cy: 0.5 }
}

function aspectFor(format: CropFormat, imgW: number, imgH: number): number {
  return CROP_ASPECT[format] ?? imgW / imgH
}

/** Tamanho (px da imagem) do quadro com zoom 1: o maior que cabe. */
function baseFrame(imgW: number, imgH: number, aspect: number): { w: number; h: number } {
  if (imgW / imgH > aspect) return { w: imgH * aspect, h: imgH }
  return { w: imgW, h: imgW / aspect }
}

/**
 * Prende a vista: zoom em [1, MAX_ZOOM] e centro de modo que o quadro fique
 * inteiro dentro da imagem. "Original" é sempre a imagem inteira.
 */
export function clampView(view: CropView, imgW: number, imgH: number, format: CropFormat): CropView {
  if (format === 'original' || imgW <= 0 || imgH <= 0) return initialView()
  const zoom = Math.min(MAX_ZOOM, Math.max(1, Number.isFinite(view.zoom) ? view.zoom : 1))
  const base = baseFrame(imgW, imgH, aspectFor(format, imgW, imgH))
  const halfW = base.w / zoom / 2 / imgW
  const halfH = base.h / zoom / 2 / imgH
  const clamp = (v: number, half: number) =>
    Math.min(1 - half, Math.max(half, Number.isFinite(v) ? v : 0.5))
  return { zoom, cx: clamp(view.cx, halfW), cy: clamp(view.cy, halfH) }
}

/** Retângulo de origem (px inteiros da imagem) para a vista e o formato. */
export function cropRect(imgW: number, imgH: number, format: CropFormat, view: CropView): CropRect {
  if (format === 'original') return { sx: 0, sy: 0, sw: imgW, sh: imgH }
  const v = clampView(view, imgW, imgH, format)
  const base = baseFrame(imgW, imgH, aspectFor(format, imgW, imgH))
  const sw = Math.max(1, Math.min(imgW, Math.round(base.w / v.zoom)))
  const sh = Math.max(1, Math.min(imgH, Math.round(base.h / v.zoom)))
  const sx = Math.min(imgW - sw, Math.max(0, Math.round(v.cx * imgW - sw / 2)))
  const sy = Math.min(imgH - sh, Math.max(0, Math.round(v.cy * imgH - sh / 2)))
  return { sx, sy, sw, sh }
}

/** Tamanho de saída: no máximo `maxSide` no maior lado, mantendo proporção. */
export function outputSize(sw: number, sh: number, maxSide = MAX_SIDE): { width: number; height: number } {
  const scale = Math.min(1, maxSide / Math.max(sw, sh))
  return {
    width: Math.max(1, Math.round(sw * scale)),
    height: Math.max(1, Math.round(sh * scale)),
  }
}

// ─── Metadados ───────────────────────────────────────────────────────

function ascii(bytes: Uint8Array, at: number, len: number): string {
  let s = ''
  for (let i = 0; i < len && at + i < bytes.length; i++) s += String.fromCharCode(bytes[at + i]!)
  return s
}

function u32be(b: Uint8Array, at: number): number {
  return ((b[at]! << 24) >>> 0) + (b[at + 1]! << 16) + (b[at + 2]! << 8) + b[at + 3]!
}

function u32le(b: Uint8Array, at: number): number {
  return b[at]! + (b[at + 1]! << 8) + (b[at + 2]! << 16) + ((b[at + 3]! << 24) >>> 0)
}

function isJpeg(b: Uint8Array): boolean {
  return b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff
}

function isPng(b: Uint8Array): boolean {
  return b.length >= 8 && ascii(b, 1, 3) === 'PNG' && b[0] === 0x89
}

function isWebp(b: Uint8Array): boolean {
  return b.length >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP'
}

function isGif(b: Uint8Array): boolean {
  return b.length >= 10 && ascii(b, 0, 4) === 'GIF8'
}

/**
 * true se os bytes começam com a assinatura "GIF8". Só um GIF de verdade
 * (não só o MIME image/gif) pode ir "como está".
 */
export function hasGifSignature(b: Uint8Array): boolean {
  return b.length >= 4 && ascii(b, 0, 4) === 'GIF8'
}

/** Posição do primeiro marcador JPEG a partir de `i`, pulando 0xFF de preenchimento. */
function jpegMarkerAt(b: Uint8Array, i: number): number {
  while (i + 2 < b.length && b[i] === 0xff && b[i + 1] === 0xff) i++
  return i
}

/** true se a sequência ASCII `needle` aparece em qualquer ponto de `b`. */
function containsAscii(b: Uint8Array, needle: string): boolean {
  const n = needle.length
  const first = needle.charCodeAt(0)
  outer: for (let i = 0; i + n <= b.length; i++) {
    if (b[i] !== first) continue
    for (let k = 1; k < n; k++) if (b[i + k] !== needle.charCodeAt(k)) continue outer
    return true
  }
  return false
}

/**
 * Assinaturas de metadados procuradas em qualquer ponto do arquivo:
 * EXIF cru, pacote XMP (o elemento e o namespace), a extensão de aplicação
 * XMP do GIF e os "raw profiles" de EXIF/XMP/IPTC do ImageMagick em PNG.
 */
const METADATA_SIGNATURES = [
  'Exif\0\0',
  '<x:xmpmeta',
  'http://ns.adobe.com/xap/1.0/',
  'XMP DataXMP',
]

/** Chaves de texto PNG (tEXt/zTXt/iTXt) que carregam EXIF/XMP/IPTC. */
const PNG_RAW_PROFILE = /^Raw profile type (exif|xmp|app1|iptc)\0/i

/**
 * true se os bytes carregam EXIF (onde mora o GPS e o modelo do aparelho)
 * ou XMP: JPEG com APP1 "Exif\0\0"/XMP (pulando 0xFF de preenchimento),
 * PNG com chunk eXIf, texto XMP ou "Raw profile type exif|xmp|app1|iptc"
 * (tEXt/zTXt/iTXt), WebP com chunk EXIF/XMP. Também varre o arquivo atrás
 * de "Exif\0\0", "<x:xmpmeta", "http://ns.adobe.com/xap/1.0/" e da
 * extensão de aplicação "XMP DataXMP" do GIF.
 */
export function hasExifOrGps(bytes: Uint8Array): boolean {
  if (isJpeg(bytes)) {
    let i = 2
    while (i + 4 <= bytes.length) {
      if (bytes[i] !== 0xff) break
      i = jpegMarkerAt(bytes, i)
      const marker = bytes[i + 1]!
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2
        continue
      }
      if (marker === 0xda || marker === 0xd9) break // início dos dados / fim
      const len = (bytes[i + 2]! << 8) + bytes[i + 3]!
      if (marker === 0xe1) {
        const head = ascii(bytes, i + 4, 29)
        if (head.startsWith('Exif\0') || head.startsWith('http://ns.adobe.com/xap/')) return true
      }
      i += 2 + len
    }
  } else if (isPng(bytes)) {
    let i = 8
    while (i + 8 <= bytes.length) {
      const len = u32be(bytes, i)
      const type = ascii(bytes, i + 4, 4)
      if (type === 'eXIf') return true
      if (type === 'iTXt' || type === 'tEXt' || type === 'zTXt') {
        const key = ascii(bytes, i + 8, Math.min(len, 80))
        if (key.startsWith('XML:com.adobe.xmp') || PNG_RAW_PROFILE.test(key)) return true
      }
      if (type === 'IEND') break
      i += 12 + len
    }
  } else if (isWebp(bytes)) {
    let i = 12
    while (i + 8 <= bytes.length) {
      const type = ascii(bytes, i, 4)
      const len = u32le(bytes, i + 4)
      if (type === 'EXIF' || type === 'XMP ') return true
      i += 8 + len + (len % 2)
    }
  }
  // Rede de segurança: assinaturas de EXIF/XMP em qualquer lugar (formato
  // desconhecido, contêiner estranho, extensão de aplicação em GIF, XMP
  // fora do APP1).
  return METADATA_SIGNATURES.some((sig) => containsAscii(bytes, sig))
}

/** Dimensões lidas do cabeçalho (JPEG SOF, PNG IHDR, GIF, WebP). */
export function readImageSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (isPng(bytes) && bytes.length >= 24) {
    return { width: u32be(bytes, 16), height: u32be(bytes, 20) }
  }
  if (isGif(bytes)) {
    return { width: bytes[6]! + (bytes[7]! << 8), height: bytes[8]! + (bytes[9]! << 8) }
  }
  if (isJpeg(bytes)) {
    let i = 2
    while (i + 9 <= bytes.length) {
      if (bytes[i] !== 0xff) return null
      i = jpegMarkerAt(bytes, i)
      if (i + 9 > bytes.length) return null
      const marker = bytes[i + 1]!
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2
        continue
      }
      const len = (bytes[i + 2]! << 8) + bytes[i + 3]!
      const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
      if (isSof) {
        const height = (bytes[i + 5]! << 8) + bytes[i + 6]!
        const width = (bytes[i + 7]! << 8) + bytes[i + 8]!
        return width > 0 && height > 0 ? { width, height } : null
      }
      i += 2 + len
    }
    return null
  }
  if (isWebp(bytes) && bytes.length >= 30) {
    const chunk = ascii(bytes, 12, 4)
    if (chunk === 'VP8X') {
      const w = 1 + bytes[24]! + (bytes[25]! << 8) + (bytes[26]! << 16)
      const h = 1 + bytes[27]! + (bytes[28]! << 8) + (bytes[29]! << 16)
      return { width: w, height: h }
    }
    if (chunk === 'VP8 ') {
      return { width: (bytes[26]! + (bytes[27]! << 8)) & 0x3fff, height: (bytes[28]! + (bytes[29]! << 8)) & 0x3fff }
    }
    if (chunk === 'VP8L') {
      const b0 = bytes[21]!, b1 = bytes[22]!, b2 = bytes[23]!, b3 = bytes[24]!
      return { width: 1 + (((b1 & 0x3f) << 8) | b0), height: 1 + (((b3 & 0xf) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)) }
    }
  }
  return null
}

// ─── Regravação (DOM) ────────────────────────────────────────────────

export class ImageProcessError extends Error {
  constructor(public readonly reason: string) {
    super(PROCESS_FAILED_MESSAGE)
    this.name = 'ImageProcessError'
  }
}

export interface RenderedImage {
  blob: Blob
  width: number
  height: number
}

type Rect = { sx: number; sy: number; sw: number; sh: number }

let encodeWorker: Worker | null = null
let encodeSeq = 0
/** Pedidos em curso no worker atual: id → quem espera a resposta. */
const encodePending = new Map<number, (v: Blob | undefined) => void>()
const ENCODE_TIMEOUT_MS = 10_000

/** Descarta o worker (erro ou timeout): termina, e os pedidos dele caem no canvas da página. */
function dropEncodeWorker(w: Worker): void {
  if (encodeWorker === w) encodeWorker = null
  try {
    w.terminate()
  } catch {
    /* já morto */
  }
  const waiting = [...encodePending.values()]
  encodePending.clear()
  for (const resolve of waiting) resolve(undefined)
}

/**
 * Worker de codificação, ou `null` sem Worker/OffscreenCanvas ou se não deu
 * para criar. Os listeners são registrados uma vez, na criação: as
 * respostas são entregues a `encodePending` pelo id.
 */
function getEncodeWorker(): Worker | null {
  if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function') return null
  if (encodeWorker) return encodeWorker
  let w: Worker
  try {
    w = new Worker(new URL('./image-encode.worker.ts', import.meta.url), {
      type: 'module',
      name: 'drift-image-encode',
    })
  } catch {
    return null
  }
  w.addEventListener('message', (e: MessageEvent<{ id: number; blob?: Blob; error?: string }>) => {
    const resolve = encodePending.get(e.data?.id)
    if (!resolve) return
    encodePending.delete(e.data.id)
    resolve(e.data.blob && e.data.blob.size > 0 ? e.data.blob : undefined)
  })
  w.addEventListener('error', () => dropEncodeWorker(w))
  encodeWorker = w
  return w
}

/**
 * Manda o bitmap (transferido, sem cópia) ao worker. Devolve `undefined`
 * se o worker falhar ou não responder em 10 s (aí ele é terminado e o
 * próximo pedido cria outro): o bitmap já foi transferido, então quem
 * chamou decodifica de novo para cair na thread principal.
 */
function postToWorker(w: Worker, bitmap: ImageBitmap, rect: Rect, width: number, height: number): Promise<Blob | undefined> {
  const id = ++encodeSeq
  return new Promise<Blob | undefined>((resolve) => {
    const timer = setTimeout(() => {
      if (encodePending.has(id)) dropEncodeWorker(w)
    }, ENCODE_TIMEOUT_MS)
    encodePending.set(id, (v) => {
      clearTimeout(timer)
      resolve(v)
    })
    try {
      w.postMessage({ id, bitmap, rect, width, height, quality: JPEG_QUALITY }, [bitmap])
    } catch {
      bitmap.close()
      encodePending.get(id)?.(undefined)
      encodePending.delete(id)
    }
  })
}

/**
 * Recorta e reduz já na decodificação: `createImageBitmap(src, sx, sy, sw,
 * sh, { resizeWidth, resizeHeight, resizeQuality })`. O bitmap que sai tem
 * o tamanho final (≤ 1920 px), não a foto cheia. `null` quando o navegador
 * não aceita essas opções.
 */
async function cropAndShrink(src: ImageBitmap, rect: Rect, width: number, height: number): Promise<ImageBitmap | null> {
  try {
    return await createImageBitmap(src, rect.sx, rect.sy, rect.sw, rect.sh, {
      resizeWidth: width,
      resizeHeight: height,
      resizeQuality: 'high',
    })
  } catch {
    return null
  }
}

async function decode(file: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch (err) {
    throw new ImageProcessError(`decodificar: ${String(err)}`)
  }
}

/** Canvas da página: onde o Chromium pode esperar até 1 s por um intervalo ocioso. */
async function encodeOnCanvas(bitmap: ImageBitmap, rect: Rect, width: number, height: number): Promise<Blob | null> {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new ImageProcessError('sem contexto 2d')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bitmap, rect.sx, rect.sy, rect.sw, rect.sh, 0, 0, width, height)
  return new Promise<Blob | null>((resolve) => {
    try {
      canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY)
    } catch {
      resolve(null)
    }
  })
}

/**
 * Decodifica `file` já com a orientação do EXIF aplicada, recorta conforme
 * `format`/`view`, reduz a no máximo 1920 px e regrava em JPEG 0,85.
 * O canvas não carrega metadados: a saída nunca tem EXIF/GPS. "Original"
 * também passa por aqui (regrava sem cortar).
 *
 * Memória: a foto cheia é decodificada uma vez; o recorte já reduzido sai
 * de `createImageBitmap(src, sx, sy, sw, sh, { resize… })`, a foto cheia é
 * liberada e só o bitmap pequeno vai (transferido) ao worker. Sem suporte
 * às opções de redução, o bitmap decodificado é transferido como está
 * (nunca clonado), com o retângulo do recorte. Sem worker, ou se ele
 * falhar, a codificação cai no canvas da página.
 *
 * @throws ImageProcessError em qualquer falha (decodificar, canvas, toBlob)
 *   ou se, por qualquer motivo, a saída ainda tiver metadados.
 */
export async function renderImage(file: Blob, format: CropFormat, view: CropView): Promise<RenderedImage> {
  if (typeof createImageBitmap !== 'function') throw new ImageProcessError('sem createImageBitmap')
  // `owned`: bitmap da foto cheia que ainda é nosso (fechar no fim).
  let owned: ImageBitmap | null = await decode(file)
  try {
    const rect = cropRect(owned.width, owned.height, format, view)
    const { width, height } = outputSize(rect.sw, rect.sh)
    let blob: Blob | null | undefined
    const w = getEncodeWorker()
    if (w) {
      const piece = await cropAndShrink(owned, rect, width, height)
      let send: ImageBitmap
      let sendRect: Rect
      if (piece) {
        owned.close()
        send = piece
        sendRect = { sx: 0, sy: 0, sw: piece.width, sh: piece.height }
      } else {
        send = owned
        sendRect = rect
      }
      owned = null // transferido ao worker
      blob = await postToWorker(w, send, sendRect, width, height)
    }
    if (!blob) {
      owned ??= await decode(file)
      blob = await encodeOnCanvas(owned, rect, width, height)
    }
    if (!blob || blob.size === 0) throw new ImageProcessError('toBlob vazio')
    const bytes = new Uint8Array(await blob.arrayBuffer())
    if (hasExifOrGps(bytes)) throw new ImageProcessError('saída com metadados')
    return { blob, width, height }
  } catch (err) {
    if (err instanceof ImageProcessError) throw err
    throw new ImageProcessError(String(err))
  } finally {
    owned?.close()
  }
}
