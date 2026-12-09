// @vitest-environment jsdom
/**
 * Revisão do PR #13 · achado 4 — foto com erro de envio.
 *
 * Contraprova (falhava antes): com a foto sem subir (erro de rede), a
 * prévia mostrava a foto local, mas "Publicar" saía sem ela: a prévia
 * divergia do que era publicado.
 * Prova: enquanto houver foto com erro de envio, "Publicar" fica
 * bloqueado com aviso (no Novo drift e na prévia), com "Tentar de novo" e
 * "Tirar imagem"; a prévia não mostra a foto que não subiu. Tirar a foto
 * libera o texto; tentar de novo com sucesso publica com a foto.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

const H = vi.hoisted(() => ({
  upload: vi.fn(),
  viewerProps: [] as Array<Record<string, unknown>>,
}))

vi.mock('../src/lib/db', () => ({
  db: { exec: async () => [], get: async () => undefined, run: async () => {} },
}))
vi.mock('../src/lib/blobs', () => ({
  uploadBlob: (...a: unknown[]) => H.upload(...a),
  BlobError: class BlobError extends Error {},
}))
vi.mock('../src/lib/profiles', () => ({
  useUserMetadata: () => ({ name: 'ana' }),
}))
vi.mock('../src/components/Post/PostViewer', async () => {
  const { createElement: h } = await import('react')
  return {
    PostViewer: (p: Record<string, unknown>) => {
      H.viewerProps.push(p)
      return h('article', { 'data-post-viewer': 'true' })
    },
  }
})
vi.mock('../src/components/Create/CropScreen', async () => {
  const { createElement: h } = await import('react')
  return {
    CropScreen: (p: { onDone: (r: unknown) => void }) =>
      h(
        'button',
        {
          type: 'button',
          onClick: () => p.onDone({ blob: new Blob(['x'], { type: 'image/jpeg' }), width: 4, height: 5, format: 'retrato' }),
        },
        'Usar',
      ),
  }
})

import { ComposeOverlay } from '../src/components/Create/ComposeOverlay'
import { usePrefsStore } from '../src/lib/prefs'
import { useIdentitiesStore } from '../src/lib/identities'

beforeEach(() => {
  H.viewerProps.length = 0
  H.upload.mockReset()
  URL.createObjectURL = vi.fn(() => 'blob:local-1')
  URL.revokeObjectURL = vi.fn()
  usePrefsStore.setState({ location_granularity: 'off', upload_endpoint: undefined } as never)
  useIdentitiesStore.setState({ list: [], activeNpub: 'a'.repeat(64) } as never)
})
afterEach(() => cleanup())

function publishBtn() {
  return document.querySelector('[data-publish="true"]') as HTMLButtonElement
}

async function setupFailed() {
  H.upload.mockRejectedValueOnce(new Error('Failed to fetch'))
  const onPublish = vi.fn(async () => {})
  render(createElement(ComposeOverlay, { publishing: false, maxSubposts: 3, onClose: vi.fn(), onPublish }))
  fireEvent.change(screen.getByLabelText('texto da parte 1 de 1'), { target: { value: 'Feira hoje.' } })
  const input = document.querySelector('input[type="file"]') as HTMLInputElement
  await act(async () => {
    fireEvent.change(input, { target: { files: [new File(['x'], 'f.jpg', { type: 'image/jpeg' })] } })
  })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Usar' }))
  })
  expect(await screen.findByText('A imagem não subiu')).toBeTruthy()
  return { onPublish }
}

describe('achado 4 · foto com erro de envio — contraprova', () => {
  it('"Publicar" fica bloqueado com aviso enquanto a foto não subiu', async () => {
    const { onPublish } = await setupFailed()
    expect(publishBtn().disabled).toBe(true)
    const aviso = document.querySelector('[data-publish-blocked-image="true"]')
    expect(aviso?.textContent).toContain('A foto da parte 1 não subiu')
    expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Tirar imagem' })).toBeTruthy()
    await act(async () => {
      fireEvent.click(publishBtn())
    })
    expect(onPublish).not.toHaveBeenCalled()
  })

  it('a prévia não mostra a foto que não subiu e também não publica', async () => {
    const { onPublish } = await setupFailed()
    fireEvent.click(screen.getByRole('button', { name: 'Prévia' }))
    const post = H.viewerProps.at(-1)!.post as { subposts: Array<{ imageUrl: string | null; type: string }> }
    expect(post.subposts[0]!.imageUrl).toBeNull()
    expect(post.subposts[0]!.type).toBe('text')
    const pub = screen.getByTestId('preview-publish') as HTMLButtonElement
    expect(pub.disabled).toBe(true)
    expect(document.querySelector('[data-compose-preview="true"] [data-publish-blocked-image="true"]')).toBeTruthy()
    fireEvent.click(pub)
    expect(onPublish).not.toHaveBeenCalled()
  })
})

describe('achado 4 · prova', () => {
  it('"Tirar imagem" libera: o texto é publicado sem foto', async () => {
    const { onPublish } = await setupFailed()
    fireEvent.click(screen.getByRole('button', { name: 'Tirar imagem' }))
    expect(document.querySelector('[data-publish-blocked-image="true"]')).toBeNull()
    expect(publishBtn().disabled).toBe(false)
    await act(async () => {
      fireEvent.click(publishBtn())
    })
    const arg = (onPublish.mock.calls[0] as unknown as [{ imetas: unknown[]; subposts: Array<{ type: string }> }])[0]
    expect(arg.imetas).toEqual([])
    expect(arg.subposts[0]!.type).toBe('text')
  })

  it('"Tentar de novo" com sucesso publica com a foto', async () => {
    const { onPublish } = await setupFailed()
    H.upload.mockResolvedValueOnce({ url: 'https://img/a.jpg', hash: 'h', dim: '4x5' })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }))
    })
    expect(publishBtn().disabled).toBe(false)
    await act(async () => {
      fireEvent.click(publishBtn())
    })
    const arg = (onPublish.mock.calls[0] as unknown as [{ subposts: Array<{ imageUrl: string | null }> }])[0]
    expect(arg.subposts[0]!.imageUrl).toBe('https://img/a.jpg')
  })
})
