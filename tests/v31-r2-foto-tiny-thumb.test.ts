// @vitest-environment jsdom
/**
 * Revisão do PR #13 · achado 7 — blob: da miniatura de fundo (useTinyThumb).
 *
 * Contraprova (falhava antes):
 *  - duas instâncias com a mesma foto calculavam ao mesmo tempo e a segunda
 *    sobrescrevia a primeira no cache sem revogar: um blob: vazava;
 *  - ao sair do cache (LRU de 200), o blob: era revogado mesmo com um card
 *    ainda mostrando a miniatura.
 * Prova: na disputa, as duas usam a mesma URL e a sobra é revogada; uma URL
 * em uso só é revogada quando o último que a usa desmonta.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'

import { useTinyThumb } from '../src/components/UI/Image'

let seq = 0
const OrigImage = window.Image

beforeEach(() => {
  seq = 0
  URL.createObjectURL = vi.fn(() => `blob:tiny-${++seq}`)
  URL.revokeObjectURL = vi.fn()
  HTMLCanvasElement.prototype.getContext = vi.fn(() => ({ drawImage: () => {} })) as never
  HTMLCanvasElement.prototype.toBlob = function (cb: BlobCallback) {
    cb(new Blob(['png'], { type: 'image/png' }))
  }
  // A "foto" carrega no próximo microtask.
  class FakeImg {
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    crossOrigin: string | null = null
    set src(_v: string) {
      queueMicrotask(() => this.onload?.())
    }
  }
  window.Image = FakeImg as unknown as typeof window.Image
})
afterEach(() => {
  cleanup()
  window.Image = OrigImage
})

const flush = () => act(async () => {})

describe('achado 7 · useTinyThumb — contraprova', () => {
  it('mesma foto em dois cards ao mesmo tempo: uma URL só, a sobra é revogada', async () => {
    const src = `https://x.test/disputa-${Math.random()}.jpg`
    const a = renderHook(() => useTinyThumb(src))
    const b = renderHook(() => useTinyThumb(src))
    await flush()
    expect(URL.createObjectURL).toHaveBeenCalledTimes(2)
    const created = (URL.createObjectURL as ReturnType<typeof vi.fn>).mock.results.map((r) => r.value as string)
    expect(a.result.current).toBe(b.result.current)
    const kept = a.result.current as string
    const extra = created.find((u) => u !== kept)!
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(extra)
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith(kept)
  })

  it('miniatura em uso não é revogada ao sair do cache; só quando o último card desmonta', async () => {
    const tag = Math.random()
    const first = renderHook(() => useTinyThumb(`https://x.test/em-uso-${tag}.jpg`))
    await flush()
    const inUse = first.result.current as string
    expect(inUse).toMatch(/^blob:/)
    // 200 outras fotos passam pelo cache e empurram a primeira para fora.
    for (let i = 0; i < 200; i++) {
      const h = renderHook(() => useTinyThumb(`https://x.test/outra-${tag}-${i}.jpg`))
      await flush()
      h.unmount()
    }
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith(inUse)
    first.unmount()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(inUse)
  })
})

describe('achado 7 · useTinyThumb — prova', () => {
  it('foto já no cache é reaproveitada e não é revogada ao desmontar', async () => {
    const src = `https://x.test/cache-${Math.random()}.jpg`
    const a = renderHook(() => useTinyThumb(src))
    await flush()
    const url = a.result.current as string
    a.unmount()
    const b = renderHook(() => useTinyThumb(src))
    await flush()
    expect(b.result.current).toBe(url)
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
    b.unmount()
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith(url)
  })
})
