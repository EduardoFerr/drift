/**
 * Rodada 2 · F2 · D3/item 14 — nunca enviar foto com metadados.
 *
 * Prova: a fixture sintética (e2e/fixtures/foto-gps.jpg, APP1 com GPS falso)
 * é reconhecida por `hasExifOrGps`; a saída regravada não tem EXIF; o blob
 * que vai para a rede nunca contém "Exif".
 * Contraprova: compressão rejeitando → BlobError 'process-failed' com o
 * aviso "Não deu para preparar a foto. Nada foi enviado." e NENHUMA chamada
 * de rede; compressão que devolve o próprio arquivo é recusada; arquivo já
 * processado que ainda tem EXIF é recusado.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'

const H = vi.hoisted(() => ({
  compress: vi.fn(),
}))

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
// NIP-98: sem identidade no teste (o header é best-effort).
vi.mock('../src/lib/identity', () => ({
  getOrCreateIdentity: async () => {
    throw new Error('sem identidade no teste')
  },
  nsecHexToBytes: () => new Uint8Array(32),
}))

import { uploadBlob, BlobError } from '../src/lib/blobs'

const FIXTURE = new Uint8Array(readFileSync('e2e/fixtures/foto-gps.jpg'))

function fixtureFile(): File {
  return new File([FIXTURE], 'foto-gps.jpg', { type: 'image/jpeg' })
}

/** JPEG mínimo sem APP1: SOI + SOF0 (W×H) + EOI. Só cabeçalho, sem pixels. */
function cleanJpeg(w: number, h: number): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8,
    0xff, 0xc0, 0x00, 0x11, 0x08, (h >> 8) & 255, h & 255, (w >> 8) & 255, w & 255,
    0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
    0xff, 0xd9,
  ])
}

let fetchMock: ReturnType<typeof vi.fn>
const sentBodies: Blob[] = []

beforeEach(() => {
  H.compress.mockReset()
  sentBodies.length = 0
  fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    const f = init?.body as FormData | undefined
    const b = f?.get('fileToUpload')
    if (b instanceof Blob) sentBodies.push(b)
    return new Response(JSON.stringify({ data: [{ url: 'https://example.test/x.jpg' }] }), { status: 200 })
  })
  globalThis.fetch = fetchMock as unknown as typeof fetch
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('F2 · metadados — contraprova (prova antes da correção)', () => {
  it('compressão falhando → nada é enviado e o erro é process-failed', async () => {
    H.compress.mockRejectedValue(new Error('canvas quebrado'))
    const err = await uploadBlob(fixtureFile()).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(BlobError)
    expect((err as BlobError).cause).toBe('process-failed')
    expect((err as BlobError).message).toBe('Não deu para preparar a foto. Nada foi enviado.')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('compressão que devolve o próprio arquivo (saída === entrada) é recusada', async () => {
    H.compress.mockImplementation(async (f: File) => f)
    const err = await uploadBlob(fixtureFile()).catch((e: unknown) => e)
    expect((err as BlobError).cause).toBe('process-failed')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('compressão que mantém o EXIF é recusada', async () => {
    H.compress.mockImplementation(async () => new Blob([FIXTURE.slice()], { type: 'image/jpeg' }))
    const err = await uploadBlob(fixtureFile()).catch((e: unknown) => e)
    expect((err as BlobError).cause).toBe('process-failed')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('arquivo "já processado" que ainda tem EXIF é recusado (compositor)', async () => {
    const err = await uploadBlob(fixtureFile(), { processed: { width: 600, height: 800 } }).catch(
      (e: unknown) => e,
    )
    expect((err as BlobError).cause).toBe('process-failed')
    expect(fetchMock).not.toHaveBeenCalled()
    expect(H.compress).not.toHaveBeenCalled()
  })
})

describe('F2 · metadados — prova', () => {
  it('hasExifOrGps reconhece a fixture com GPS e não acusa JPEG limpo', async () => {
    const { hasExifOrGps } = await import('../src/lib/image-crop')
    expect(hasExifOrGps(FIXTURE)).toBe(true)
    expect(hasExifOrGps(cleanJpeg(10, 10))).toBe(false)
  })

  it('hasExifOrGps reconhece PNG eXIf e WebP EXIF', async () => {
    const { hasExifOrGps } = await import('../src/lib/image-crop')
    const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
    const chunk = (type: string, len: number) => [0, 0, 0, len, ...[...type].map((c) => c.charCodeAt(0)), ...new Array(len + 4).fill(0)]
    expect(hasExifOrGps(new Uint8Array([...sig, ...chunk('IHDR', 13), ...chunk('eXIf', 4), ...chunk('IEND', 0)]))).toBe(true)
    expect(hasExifOrGps(new Uint8Array([...sig, ...chunk('IHDR', 13), ...chunk('IEND', 0)]))).toBe(false)
    const riff = (fourcc: string) =>
      new Uint8Array([
        ...'RIFF'.split('').map((c) => c.charCodeAt(0)), 30, 0, 0, 0,
        ...'WEBP'.split('').map((c) => c.charCodeAt(0)),
        ...'VP8X'.split('').map((c) => c.charCodeAt(0)), 10, 0, 0, 0, 0x08, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        ...fourcc.split('').map((c) => c.charCodeAt(0)), 2, 0, 0, 0, 0, 0,
      ])
    expect(hasExifOrGps(riff('EXIF'))).toBe(true)
    expect(hasExifOrGps(riff('ICCP'))).toBe(false)
  })

  it('compressão boa: envia bytes regravados, sem "Exif", e devolve dim', async () => {
    H.compress.mockImplementation(async () => new Blob([cleanJpeg(1536, 1920)], { type: 'image/jpeg' }))
    const out = await uploadBlob(fixtureFile())
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(H.compress).toHaveBeenCalledTimes(1)
    expect(H.compress.mock.calls[0]![1]).toMatchObject({ preserveExif: false })
    const sent = new Uint8Array(await sentBodies[0]!.arrayBuffer())
    expect(new TextDecoder('latin1').decode(sent)).not.toContain('Exif')
    expect(out.dim).toBe('1536x1920')
  })

  it('compositor: arquivo processado limpo vai sem recomprimir, com dim do recorte', async () => {
    const blob = new Blob([cleanJpeg(1536, 1920)], { type: 'image/jpeg' })
    const out = await uploadBlob(blob, { processed: { width: 1536, height: 1920 } })
    expect(H.compress).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(out.dim).toBe('1536x1920')
  })

  it('GIF sem EXIF vai como está (preserva animação) e com dim do cabeçalho', async () => {
    // GIF89a 3x2, sem extensão de aplicação com EXIF.
    const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 3, 0, 2, 0, 0, 0, 0, 0x3b])
    const out = await uploadBlob(new File([gif], 'a.gif', { type: 'image/gif' }))
    expect(H.compress).not.toHaveBeenCalled()
    const sent = new Uint8Array(await sentBodies[0]!.arrayBuffer())
    expect(Array.from(sent)).toEqual(Array.from(gif))
    expect(out.dim).toBe('3x2')
  })
})
