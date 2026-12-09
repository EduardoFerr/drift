/**
 * Revisão do PR #13 · achado 3 — GIF e metadados (privacidade).
 *
 * Contraprova (falhava antes):
 *  - `hasExifOrGps` não via XMP em GIF (extensão de aplicação "XMP DataXMP"),
 *    `<x:xmpmeta`/`http://ns.adobe.com/xap/1.0/` fora do APP1, nem PNG
 *    tEXt/zTXt/iTXt "Raw profile type exif|xmp";
 *  - o parser JPEG (metadados e tamanho) tropeçava em bytes 0xFF de
 *    preenchimento antes do marcador;
 *  - `uploadBlob` mandava "como está" qualquer arquivo com MIME image/gif,
 *    mesmo sem a assinatura GIF8; GIF com XMP era recusado em vez de
 *    regravado.
 * Prova: GIF limpo com assinatura continua indo como está (animação
 * preservada); o resto é regravado e nada sai com metadados.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const H = vi.hoisted(() => ({ compress: vi.fn() }))

vi.mock('browser-image-compression', () => ({
  default: (...a: unknown[]) => H.compress(...a),
}))
vi.mock('../src/lib/helia', () => ({
  addBlob: vi.fn(async () => {
    throw new Error('sem helia no teste')
  }),
  cidToString: vi.fn(),
}))
vi.mock('../src/lib/prefs', () => ({
  getPrefs: () => ({ use_ipfs: false }),
}))
vi.mock('../src/lib/identity', () => ({
  getOrCreateIdentity: async () => {
    throw new Error('sem identidade no teste')
  },
  nsecHexToBytes: () => new Uint8Array(32),
}))

import { hasExifOrGps, hasGifSignature, readImageSize } from '../src/lib/image-crop'
import { uploadBlob } from '../src/lib/blobs'

const enc = (s: string) => Array.from(new TextEncoder().encode(s))

/** GIF89a 3x2 com blocos extras antes do trailer. */
function gif(extra: number[] = []): Uint8Array {
  return new Uint8Array([...enc('GIF89a'), 3, 0, 2, 0, 0, 0, 0, ...extra, 0x3b])
}

/** Extensão de aplicação XMP do GIF, com carga sem as assinaturas textuais. */
function gifXmpExt(payload: number[] = [1, 2, 3]): number[] {
  return [0x21, 0xff, 0x0b, ...enc('XMP DataXMP'), payload.length, ...payload, 0x00]
}

function crc0(): number[] {
  return [0, 0, 0, 0]
}

function pngChunk(type: string, data: number[]): number[] {
  const n = data.length
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255, ...enc(type), ...data, ...crc0()]
}

function png(chunks: number[][]): Uint8Array {
  const sig = [0x89, ...enc('PNG'), 0x0d, 0x0a, 0x1a, 0x0a]
  const ihdr = pngChunk('IHDR', [0, 0, 0, 4, 0, 0, 0, 5, 8, 2, 0, 0, 0])
  return new Uint8Array([...sig, ...ihdr, ...chunks.flat(), ...pngChunk('IEND', [])])
}

/** JPEG com bytes 0xFF de preenchimento antes de cada marcador. */
function jpegWithFill(app1: number[] | null): Uint8Array {
  const seg = app1 ? [0xff, 0xff, 0xff, 0xe1, ((app1.length + 2) >> 8) & 255, (app1.length + 2) & 255, ...app1] : []
  return new Uint8Array([
    0xff, 0xd8,
    ...seg,
    0xff, 0xff, 0xc0, 0x00, 0x11, 0x08, 0, 5, 0, 4,
    0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
    0xff, 0xd9,
  ])
}

describe('achado 3 · hasExifOrGps — contraprova', () => {
  it('GIF com extensão de aplicação "XMP DataXMP"', () => {
    expect(hasExifOrGps(gif(gifXmpExt()))).toBe(true)
  })
  it('<x:xmpmeta em qualquer contêiner', () => {
    expect(hasExifOrGps(gif([0x21, 0xfe, 12, ...enc('<x:xmpmeta x'), 0]))).toBe(true)
  })
  it('http://ns.adobe.com/xap/1.0/ fora do APP1', () => {
    expect(hasExifOrGps(png([pngChunk('tEXt', [...enc('Comment'), 0, ...enc('http://ns.adobe.com/xap/1.0/')])]))).toBe(true)
  })
  it('PNG tEXt "Raw profile type exif"', () => {
    expect(hasExifOrGps(png([pngChunk('tEXt', [...enc('Raw profile type exif'), 0, ...enc('\nexif\n 10\n00ff')])]))).toBe(true)
  })
  it('PNG zTXt "Raw profile type xmp" (carga comprimida)', () => {
    expect(hasExifOrGps(png([pngChunk('zTXt', [...enc('Raw profile type xmp'), 0, 0, 0x78, 0x9c, 1, 2, 3])]))).toBe(true)
  })
  it('PNG iTXt "Raw profile type exif"', () => {
    expect(hasExifOrGps(png([pngChunk('iTXt', [...enc('Raw profile type exif'), 0, 1, 0, 0, 0, 0x78, 0x9c, 9])]))).toBe(true)
  })
  it('JPEG com 0xFF de preenchimento antes do APP1 XMP', () => {
    // APP1 XMP sem assinatura textual reconhecível fora do cabeçalho.
    const xmp = [...enc('http://ns.adobe.com/xap/1.0/'), 0, 1, 2, 3]
    expect(hasExifOrGps(jpegWithFill(xmp))).toBe(true)
  })
})

describe('achado 3 · leitura JPEG — contraprova', () => {
  it('readImageSize pula 0xFF de preenchimento', () => {
    expect(readImageSize(jpegWithFill(null))).toEqual({ width: 4, height: 5 })
  })
})

describe('achado 3 · hasExifOrGps — prova (sem falso positivo)', () => {
  it('GIF limpo, PNG com tEXt comum e JPEG limpo com preenchimento', () => {
    expect(hasExifOrGps(gif())).toBe(false)
    expect(hasExifOrGps(gif([0x21, 0xff, 0x0b, ...enc('NETSCAPE2.0'), 3, 1, 0, 0, 0]))).toBe(false)
    expect(hasExifOrGps(png([pngChunk('tEXt', [...enc('Software'), 0, ...enc('drift')])]))).toBe(false)
    expect(hasExifOrGps(jpegWithFill(null))).toBe(false)
  })
  it('hasGifSignature exige GIF8 no começo', () => {
    expect(hasGifSignature(gif())).toBe(true)
    expect(hasGifSignature(jpegWithFill(null))).toBe(false)
    expect(hasGifSignature(new Uint8Array([0x47, 0x49]))).toBe(false)
  })
})

const sent: Blob[] = []
beforeEach(() => {
  H.compress.mockReset()
  sent.length = 0
  globalThis.fetch = vi.fn(async (_u: string, init?: RequestInit) => {
    const b = (init?.body as FormData).get('fileToUpload')
    if (b instanceof Blob) sent.push(b)
    return new Response(JSON.stringify({ data: [{ url: 'https://example.test/x' }] }), { status: 200 })
  }) as unknown as typeof fetch
})

describe('achado 3 · uploadBlob e GIF', () => {
  it('contraprova: MIME image/gif sem assinatura GIF8 não vai como está (é regravado)', async () => {
    const clean = jpegWithFill(null)
    H.compress.mockResolvedValue(new Blob([clean], { type: 'image/jpeg' }))
    const fake = new File([png([])], 'a.gif', { type: 'image/gif' })
    await uploadBlob(fake)
    expect(H.compress).toHaveBeenCalledTimes(1)
    const out = new Uint8Array(await sent[0]!.arrayBuffer())
    expect(Array.from(out)).toEqual(Array.from(clean))
  })

  it('contraprova: GIF com XMP é regravado como imagem estática, sem metadados', async () => {
    const clean = jpegWithFill(null)
    H.compress.mockResolvedValue(new Blob([clean], { type: 'image/jpeg' }))
    const g = new File([gif(gifXmpExt())], 'a.gif', { type: 'image/gif' })
    await uploadBlob(g)
    expect(H.compress).toHaveBeenCalledTimes(1)
    expect(hasExifOrGps(new Uint8Array(await sent[0]!.arrayBuffer()))).toBe(false)
  })

  it('prova: GIF limpo com assinatura vai como está', async () => {
    const g = gif()
    const out = await uploadBlob(new File([g], 'a.gif', { type: 'image/gif' }))
    expect(H.compress).not.toHaveBeenCalled()
    expect(Array.from(new Uint8Array(await sent[0]!.arrayBuffer()))).toEqual(Array.from(g))
    expect(out.dim).toBe('3x2')
  })
})
