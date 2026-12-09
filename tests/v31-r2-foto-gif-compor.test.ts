// @vitest-environment jsdom
/**
 * Revisão do PR #13 · achado 3 (compositor) — só GIF de verdade e sem
 * metadados vai "como está".
 *
 * Contraprova (falhava antes): MIME image/gif bastava para pular o
 * recorte e subir o arquivo como veio, mesmo sem a assinatura GIF8 ou com
 * XMP. Agora esses casos abrem "Ajustar foto" (regravação estática).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

const H = vi.hoisted(() => ({ upload: vi.fn() }))

vi.mock('../src/lib/db', () => ({
  db: { exec: async () => [], get: async () => undefined, run: async () => {} },
}))
vi.mock('../src/lib/blobs', () => ({
  uploadBlob: (...a: unknown[]) => H.upload(...a),
  BlobError: class BlobError extends Error {},
}))

import { ComposeOverlay } from '../src/components/Create/ComposeOverlay'
import { usePrefsStore } from '../src/lib/prefs'
import { useIdentitiesStore } from '../src/lib/identities'

const enc = (s: string) => Array.from(new TextEncoder().encode(s))
const GIF_CLEAN = () => new Uint8Array([...enc('GIF89a'), 3, 0, 2, 0, 0, 0, 0, 0x3b])
const GIF_XMP = () =>
  new Uint8Array([...enc('GIF89a'), 3, 0, 2, 0, 0, 0, 0, 0x21, 0xff, 0x0b, ...enc('XMP DataXMP'), 1, 7, 0, 0x3b])
const JPEG_BYTES = () => new Uint8Array([0xff, 0xd8, 0xff, 0xd9])

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:local-1')
  URL.revokeObjectURL = vi.fn()
  H.upload.mockReset()
  H.upload.mockResolvedValue({ url: 'https://img/a.gif', hash: 'h' })
  usePrefsStore.setState({ location_granularity: 'off', upload_endpoint: undefined } as never)
  useIdentitiesStore.setState({ list: [], activeNpub: 'a'.repeat(64) } as never)
})
afterEach(() => cleanup())

async function attach(bytes: Uint8Array) {
  render(createElement(ComposeOverlay, { publishing: false, maxSubposts: 3, onClose: vi.fn(), onPublish: vi.fn() }))
  const file = new File([bytes], 'a.gif', { type: 'image/gif' })
  const input = document.querySelector('input[type="file"]') as HTMLInputElement
  await act(async () => {
    fireEvent.change(input, { target: { files: [file] } })
  })
  await act(async () => {})
  return file
}

describe('achado 3 · GIF no compositor — contraprova', () => {
  it('MIME image/gif sem assinatura GIF8: abre "Ajustar foto", nada sobe como está', async () => {
    await attach(JPEG_BYTES())
    expect(screen.getByRole('heading', { name: 'Ajustar foto' })).toBeTruthy()
    expect(H.upload).not.toHaveBeenCalled()
  })

  it('GIF com XMP: abre "Ajustar foto" em Original (regrava como imagem estática)', async () => {
    await attach(GIF_XMP())
    expect(screen.getByRole('heading', { name: 'Ajustar foto' })).toBeTruthy()
    expect(screen.getByRole('radio', { name: 'Original' }).getAttribute('aria-checked')).toBe('true')
    expect(H.upload).not.toHaveBeenCalled()
  })
})

describe('achado 3 · GIF no compositor — prova', () => {
  it('GIF limpo com assinatura sobe como está, sem recorte', async () => {
    const file = await attach(GIF_CLEAN())
    expect(document.querySelector('[data-crop-screen="true"]')).toBeNull()
    expect(H.upload).toHaveBeenCalledTimes(1)
    expect(H.upload.mock.calls[0]![0]).toBe(file)
    expect(screen.getByText('GIF · vai como está')).toBeTruthy()
  })
})
