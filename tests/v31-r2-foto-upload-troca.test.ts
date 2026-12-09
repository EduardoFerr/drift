// @vitest-environment jsdom
/**
 * Revisão do PR #13 · achado 2 — remover ou trocar a foto durante o envio.
 *
 * Contraprova (falhava antes): com o envio da foto A em curso, "Tirar
 * imagem" (ou trocar por B) e depois A terminar fazia A voltar ao rascunho
 * e ser publicada.
 * Prova: cada envio tem o próprio AbortController; tirar, trocar e fechar
 * abortam o signal passado a uploadBlob; resultado de envio antigo é
 * descartado.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

const H = vi.hoisted(() => ({
  upload: vi.fn(),
  size: { width: 4, height: 5 },
}))

vi.mock('../src/lib/db', () => ({
  db: { exec: async () => [], get: async () => undefined, run: async () => {} },
}))
vi.mock('../src/lib/blobs', () => ({
  uploadBlob: (...a: unknown[]) => H.upload(...a),
  BlobError: class BlobError extends Error {},
}))
vi.mock('../src/components/Create/CropScreen', async () => {
  const { createElement: h } = await import('react')
  return {
    CropScreen: (p: { onDone: (r: unknown) => void }) =>
      h('div', { 'data-crop-screen': 'true' }, [
        h(
          'button',
          {
            key: 'u',
            type: 'button',
            onClick: () =>
              p.onDone({ blob: new Blob(['x'], { type: 'image/jpeg' }), ...H.size, format: 'retrato' }),
          },
          'Usar',
        ),
      ]),
  }
})

import { ComposeOverlay } from '../src/components/Create/ComposeOverlay'
import { usePrefsStore } from '../src/lib/prefs'
import { useIdentitiesStore } from '../src/lib/identities'

interface Pending {
  resolve: (v: unknown) => void
  signal: AbortSignal | undefined
}
let pending: Pending[] = []

let urlSeq = 0
beforeEach(() => {
  urlSeq = 0
  pending = []
  URL.createObjectURL = vi.fn(() => `blob:local-${++urlSeq}`)
  URL.revokeObjectURL = vi.fn()
  H.upload.mockReset()
  H.upload.mockImplementation(
    (_b: Blob, opts: { signal?: AbortSignal }) =>
      new Promise((resolve) => pending.push({ resolve, signal: opts?.signal })),
  )
  usePrefsStore.setState({ location_granularity: 'off', upload_endpoint: undefined } as never)
  useIdentitiesStore.setState({ list: [], activeNpub: 'a'.repeat(64) } as never)
})
afterEach(() => cleanup())

function setup() {
  const onPublish = vi.fn(async () => {})
  const r = render(createElement(ComposeOverlay, { publishing: false, maxSubposts: 3, onClose: vi.fn(), onPublish }))
  fireEvent.change(screen.getByLabelText('texto da parte 1 de 1'), { target: { value: 'Feira hoje.' } })
  return { onPublish, unmount: r.unmount }
}

async function attachAndUse() {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement
  await act(async () => {
    fireEvent.change(input, { target: { files: [new File(['x'], 'f.jpg', { type: 'image/jpeg' })] } })
  })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Usar' }))
  })
}

async function publish(onPublish: ReturnType<typeof vi.fn>) {
  const btn = document.querySelector('[data-publish="true"]') as HTMLButtonElement
  expect(btn.disabled).toBe(false)
  await act(async () => {
    fireEvent.click(btn)
  })
  return (onPublish.mock.calls[0] as unknown as [
    { imetas: Array<{ url?: string }>; subposts: Array<{ type: string; imageUrl: string | null }> },
  ])[0]
}

describe('achado 2 · remover/trocar durante o envio — contraprova', () => {
  it('"Tirar imagem" durante o envio: a foto que termina depois não volta nem é publicada', async () => {
    const { onPublish } = setup()
    await attachAndUse()
    expect(pending).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'tirar imagem da parte 1' }))
    expect(pending[0]!.signal?.aborted).toBe(true)
    await act(async () => pending[0]!.resolve({ url: 'https://img/A.jpg', hash: 'a', dim: '4x5' }))
    expect(screen.queryByText('Enviando imagem…')).toBeNull()
    const arg = await publish(onPublish)
    expect(arg.imetas).toEqual([])
    expect(arg.subposts[0]!.type).toBe('text')
    expect(arg.subposts[0]!.imageUrl).toBeNull()
  })

  it('trocar a foto durante o envio: A terminando depois de B não toma o lugar de B', async () => {
    const { onPublish } = setup()
    await attachAndUse()
    // "Ajustar de novo" → "Usar": nova foto B para a mesma parte.
    fireEvent.click(screen.getByRole('button', { name: 'ajustar de novo a foto da parte 1' }))
    H.size = { width: 8, height: 10 }
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Usar' }))
    })
    expect(pending).toHaveLength(2)
    expect(pending[0]!.signal?.aborted).toBe(true)
    expect(pending[1]!.signal?.aborted).toBe(false)
    await act(async () => pending[1]!.resolve({ url: 'https://img/B.jpg', hash: 'b', dim: '8x10' }))
    await act(async () => pending[0]!.resolve({ url: 'https://img/A.jpg', hash: 'a', dim: '4x5' }))
    const arg = await publish(onPublish)
    expect(arg.subposts[0]!.imageUrl).toBe('https://img/B.jpg')
    expect(arg.imetas.map((m) => m.url)).toEqual(['https://img/B.jpg'])
    H.size = { width: 4, height: 5 }
  })

  it('fechar o Novo drift durante o envio aborta o envio', async () => {
    const { unmount } = setup()
    await attachAndUse()
    unmount()
    expect(pending[0]!.signal?.aborted).toBe(true)
  })

  it('remover a parte durante o envio aborta o envio dela', async () => {
    setup()
    fireEvent.click(screen.getByRole('button', { name: /Adicionar parte/ }))
    fireEvent.focus(screen.getByLabelText('texto da parte 2 de 2'))
    await attachAndUse()
    fireEvent.click(screen.getByRole('button', { name: 'remover parte 2' }))
    expect(pending[0]!.signal?.aborted).toBe(true)
  })
})

describe('achado 2 · prova', () => {
  it('sem mexer, a foto enviada é publicada', async () => {
    const { onPublish } = setup()
    await attachAndUse()
    expect(pending[0]!.signal).toBeInstanceOf(AbortSignal)
    await act(async () => pending[0]!.resolve({ url: 'https://img/A.jpg', hash: 'a', dim: '4x5' }))
    const arg = await publish(onPublish)
    expect(arg.subposts[0]!.imageUrl).toBe('https://img/A.jpg')
  })
})
