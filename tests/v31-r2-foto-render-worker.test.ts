/**
 * Revisão do PR #13 · achados 5 e 6 — memória da regravação e o worker.
 *
 * Achado 5 · contraprova (falhava antes): `renderImage` clonava o bitmap
 * inteiro (`createImageBitmap(bitmap)`) para transferir ao worker — duas
 * cópias da foto cheia na memória. Prova: recorta e reduz já no
 * `createImageBitmap(src, sx, sy, sw, sh, { resizeWidth, resizeHeight,
 * resizeQuality: 'high' })` e transfere esse bitmap pequeno; sem suporte às
 * opções, transfere o bitmap decodificado (sem clonar) com o retângulo.
 *
 * Achado 6 · contraprova (falhava antes): listeners eram registrados a cada
 * pedido e o timeout deixava o worker vivo. Prova: listeners uma vez, na
 * criação; no timeout, terminate() e um worker novo no pedido seguinte.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

interface FakeBitmap {
  width: number
  height: number
  kind: string
  close: ReturnType<typeof vi.fn>
}

function bmp(kind: string, width: number, height: number): FakeBitmap {
  return { kind, width, height, close: vi.fn() }
}

/** JPEG limpo mínimo (SOI + SOF0 + EOI). */
const CLEAN = new Uint8Array([
  0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0, 5, 0, 4,
  0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xd9,
])

type Listener = (e: { data: unknown }) => void

class FakeWorker {
  static instances: FakeWorker[] = []
  static respond = true
  listeners = new Map<string, Set<Listener>>()
  posts: Array<{ msg: { id: number; bitmap: FakeBitmap; rect: unknown; width: number; height: number }; transfer: unknown[] }> = []
  addEventListener = vi.fn((type: string, fn: Listener) => {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set())
    this.listeners.get(type)!.add(fn)
  })
  removeEventListener = vi.fn((type: string, fn: Listener) => {
    this.listeners.get(type)?.delete(fn)
  })
  terminate = vi.fn()
  constructor() {
    FakeWorker.instances.push(this)
  }
  postMessage(msg: FakeWorker['posts'][number]['msg'], transfer: unknown[]) {
    this.posts.push({ msg, transfer })
    if (!FakeWorker.respond) return
    queueMicrotask(() => {
      for (const fn of this.listeners.get('message') ?? []) {
        fn({ data: { id: msg.id, blob: new Blob([CLEAN], { type: 'image/jpeg' }) } })
      }
    })
  }
}

let full: FakeBitmap
let cib: ReturnType<typeof vi.fn>
let cropResizeSupported = true

beforeEach(() => {
  vi.resetModules()
  FakeWorker.instances = []
  FakeWorker.respond = true
  cropResizeSupported = true
  full = bmp('full', 3000, 4000)
  cib = vi.fn(async (src: unknown, ...rest: unknown[]) => {
    if (rest.length === 1 && src instanceof Blob) return full
    if (rest.length === 0) return bmp('clone', (src as FakeBitmap).width, (src as FakeBitmap).height)
    if (rest.length >= 4) {
      if (!cropResizeSupported) throw new TypeError('opções não suportadas')
      const o = rest[4] as { resizeWidth: number; resizeHeight: number }
      return bmp('small', o.resizeWidth, o.resizeHeight)
    }
    throw new Error(`chamada inesperada: ${rest.length}`)
  })
  vi.stubGlobal('createImageBitmap', cib)
  vi.stubGlobal('Worker', FakeWorker)
  vi.stubGlobal('OffscreenCanvas', class {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const FILE = () => new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' })

describe('achado 5 · regravação sem clonar o bitmap inteiro', () => {
  it('contraprova: recorta e reduz no createImageBitmap e transfere só o bitmap pequeno', async () => {
    const { renderImage, initialView, cropRect } = await import('../src/lib/image-crop')
    const out = await renderImage(FILE(), 'retrato', initialView())
    expect(out).toMatchObject({ width: 1536, height: 1920 })
    const r = cropRect(3000, 4000, 'retrato', initialView())
    expect(cib).toHaveBeenCalledWith(full, r.sx, r.sy, r.sw, r.sh, {
      resizeWidth: 1536,
      resizeHeight: 1920,
      resizeQuality: 'high',
    })
    // nunca clona o bitmap inteiro
    expect(cib.mock.calls.some((c) => c.length === 1 && c[0] === full)).toBe(false)
    const w = FakeWorker.instances[0]!
    expect(w.posts).toHaveLength(1)
    const { msg, transfer } = w.posts[0]!
    expect(msg.bitmap.kind).toBe('small')
    expect(transfer).toEqual([msg.bitmap])
    expect(msg.rect).toEqual({ sx: 0, sy: 0, sw: 1536, sh: 1920 })
    // a foto cheia sai da memória logo depois do recorte
    expect(full.close).toHaveBeenCalled()
  })

  it('sem suporte às opções: transfere o bitmap decodificado (sem clone) com o retângulo do recorte', async () => {
    cropResizeSupported = false
    const { renderImage, initialView, cropRect } = await import('../src/lib/image-crop')
    const out = await renderImage(FILE(), 'quadrada', initialView())
    expect(out).toMatchObject({ width: 1920, height: 1920 })
    expect(cib.mock.calls.some((c) => c.length === 1)).toBe(false)
    const { msg, transfer } = FakeWorker.instances[0]!.posts[0]!
    expect(msg.bitmap).toBe(full)
    expect(transfer).toEqual([full])
    expect(msg.rect).toEqual(cropRect(3000, 4000, 'quadrada', initialView()))
  })
})

describe('achado 6 · ciclo de vida do worker', () => {
  it('contraprova: listeners registrados uma vez, na criação do worker', async () => {
    const { renderImage, initialView } = await import('../src/lib/image-crop')
    await renderImage(FILE(), 'retrato', initialView())
    await renderImage(FILE(), 'paisagem', initialView())
    expect(FakeWorker.instances).toHaveLength(1)
    const w = FakeWorker.instances[0]!
    expect(w.addEventListener.mock.calls.filter((c) => c[0] === 'message')).toHaveLength(1)
    expect(w.addEventListener.mock.calls.filter((c) => c[0] === 'error')).toHaveLength(1)
    expect(w.removeEventListener).not.toHaveBeenCalled()
  })

  it('contraprova: no timeout chama terminate() e o próximo pedido cria um worker novo', async () => {
    vi.useFakeTimers()
    FakeWorker.respond = false
    const { renderImage, initialView } = await import('../src/lib/image-crop')
    const p = renderImage(FILE(), 'retrato', initialView())
    const settled = p.then(
      () => 'ok',
      () => 'erro',
    )
    await vi.advanceTimersByTimeAsync(10_000)
    // sem document no Node: o caminho da thread principal falha, e tudo bem.
    expect(await settled).toBe('erro')
    expect(FakeWorker.instances[0]!.terminate).toHaveBeenCalledTimes(1)
    FakeWorker.respond = true
    vi.useRealTimers()
    await renderImage(FILE(), 'retrato', initialView())
    expect(FakeWorker.instances).toHaveLength(2)
  })
})
