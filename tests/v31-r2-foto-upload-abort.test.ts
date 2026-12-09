/**
 * Revisão do PR #13 · achado 2 (camada de blobs) — o signal chega ao fetch
 * e um envio abortado nunca devolve resultado, nem se o servidor responder
 * depois do abort.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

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

import { uploadBlob } from '../src/lib/blobs'

function cleanJpeg(): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8,
    0xff, 0xc0, 0x00, 0x11, 0x08, 0, 5, 0, 4,
    0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
    0xff, 0xd9,
  ])
}

let seenSignal: AbortSignal | undefined
let release: () => void = () => {}

beforeEach(() => {
  seenSignal = undefined
  // Servidor que ignora o abort e responde mesmo assim.
  globalThis.fetch = vi.fn((_u: string, init?: RequestInit) => {
    seenSignal = init?.signal ?? undefined
    return new Promise<Response>((r) => {
      release = () => r(new Response(JSON.stringify({ data: [{ url: 'https://example.test/x.jpg' }] }), { status: 200 }))
    })
  }) as unknown as typeof fetch
})

describe('achado 2 · uploadBlob com signal', () => {
  it('o signal de uploadBlob chega ao fetch', async () => {
    const ctrl = new AbortController()
    const p = uploadBlob(new Blob([cleanJpeg()], { type: 'image/jpeg' }), {
      processed: { width: 4, height: 5 },
      signal: ctrl.signal,
    })
    await vi.waitFor(() => expect(seenSignal).toBeDefined())
    expect(seenSignal).toBe(ctrl.signal)
    release()
    await expect(p).resolves.toMatchObject({ url: 'https://example.test/x.jpg' })
  })

  it('contraprova: abortado durante o envio, não devolve a URL mesmo se o servidor responder', async () => {
    const ctrl = new AbortController()
    const p = uploadBlob(new Blob([cleanJpeg()], { type: 'image/jpeg' }), {
      processed: { width: 4, height: 5 },
      signal: ctrl.signal,
    })
    await vi.waitFor(() => expect(seenSignal).toBeDefined())
    ctrl.abort()
    release()
    await expect(p).rejects.toMatchObject({ cause: 'aborted' })
  })
})
