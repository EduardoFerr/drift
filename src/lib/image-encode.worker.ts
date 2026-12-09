/**
 * image-encode.worker — regrava o recorte em JPEG fora da thread principal.
 *
 * Por que um worker: na thread principal o Chromium só codifica
 * (`toBlob`/`convertToBlob`) num intervalo ocioso e, sem ele, espera até
 * 1 s. Com o app parado depois do toque em "Usar", a miniatura atrasava
 * esse 1 s. Aqui o worker está sempre ocioso e volta em milissegundos.
 *
 * Recebe o ImageBitmap (transferido) e o retângulo; devolve só o Blob.
 * O bitmap normalmente já vem recortado e reduzido (`rect` = ele inteiro);
 * sem suporte a `resizeWidth`, vem a foto decodificada com o retângulo do
 * recorte. Quem chama (`image-crop.ts`) registra os listeners uma vez e
 * termina o worker se ele não responder em 10 s.
 * O canvas leva apenas pixels: local e modelo do aparelho não passam.
 */
export interface EncodeRequest {
  id: number
  bitmap: ImageBitmap
  rect: { sx: number; sy: number; sw: number; sh: number }
  width: number
  height: number
  quality: number
}

export type EncodeResponse = { id: number; blob: Blob } | { id: number; error: string }

self.onmessage = async (e: MessageEvent<EncodeRequest>) => {
  const { id, bitmap, rect, width, height, quality } = e.data
  try {
    const canvas = new OffscreenCanvas(width, height)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('sem contexto 2d')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, rect.sx, rect.sy, rect.sw, rect.sh, 0, 0, width, height)
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality })
    ;(self as unknown as Worker).postMessage({ id, blob } satisfies EncodeResponse)
  } catch (err) {
    ;(self as unknown as Worker).postMessage({ id, error: String(err) } satisfies EncodeResponse)
  } finally {
    bitmap.close()
  }
}
