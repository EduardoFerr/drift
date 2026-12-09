// @vitest-environment jsdom
/**
 * Rodada 2 · F2 · D4 — a prévia é o card do feed.
 *
 * Prova: "Prévia" monta o PostViewer em modo `preview` dentro da moldura do
 * card, com a chave real de quem publica, a foto local (blob:) e o `dim`
 * do recorte; banner "Prévia · assim chega no feed"; "Publicar" da prévia
 * publica; "Editar" volta ao Novo drift. O componente antigo
 * (PreviewOverlay + SubpostLayout solto) saiu do código.
 * Contraprova: Drift, Sink e Conversa (onSpread/onBury/onClose) na prévia
 * não publicam nem fecham nada.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { readFileSync } from 'node:fs'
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
  useUserMetadata: () => ({ name: 'ana', displayName: 'Ana Tereza' }),
}))
// Dublê do PostViewer: guarda as props (o componente real é da F1).
vi.mock('../src/components/Post/PostViewer', async () => {
  const { createElement: h } = await import('react')
  return {
    PostViewer: (p: Record<string, unknown>) => {
      H.viewerProps.push(p)
      return h('article', { 'data-post-viewer': 'true' }, [
        h('button', { key: 's', type: 'button', onClick: p.onSpread as () => void }, 'Drift'),
        h('button', { key: 'b', type: 'button', onClick: p.onBury as () => void }, 'Sink'),
        h('button', { key: 'c', type: 'button', onClick: p.onClose as () => void }, 'Conversa'),
      ])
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
          onClick: () => p.onDone({ blob: new Blob(['x'], { type: 'image/jpeg' }), width: 1536, height: 1920, format: 'retrato' }),
        },
        'Usar',
      ),
  }
})

import { ComposeOverlay } from '../src/components/Create/ComposeOverlay'
import { usePrefsStore } from '../src/lib/prefs'
import { useIdentitiesStore } from '../src/lib/identities'

const A = 'a'.repeat(64)

beforeEach(() => {
  H.viewerProps.length = 0
  H.upload.mockReset()
  URL.createObjectURL = vi.fn(() => 'blob:local-1')
  URL.revokeObjectURL = vi.fn()
  usePrefsStore.setState({ location_granularity: 'off', upload_endpoint: undefined } as never)
  useIdentitiesStore.setState({ list: [], activeNpub: A } as never)
})
afterEach(() => cleanup())

function setup() {
  const onPublish = vi.fn(async () => {})
  const onClose = vi.fn()
  render(createElement(ComposeOverlay, { publishing: false, maxSubposts: 3, onClose, onPublish }))
  return { onPublish, onClose }
}

async function withPhoto(text: string) {
  fireEvent.change(screen.getByLabelText('texto da parte 1 de 1'), { target: { value: text } })
  const input = document.querySelector('input[type="file"]') as HTMLInputElement
  await act(async () => {
    fireEvent.change(input, { target: { files: [new File(['x'], 'f.jpg', { type: 'image/jpeg' })] } })
  })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Usar' }))
  })
}

function lastViewer() {
  return H.viewerProps.at(-1)!
}

describe('F2 · prévia — prova', () => {
  it('monta o PostViewer em modo preview na moldura do card, com foto local e dim', async () => {
    H.upload.mockImplementation(() => new Promise(() => {})) // upload ainda correndo
    setup()
    await withPhoto('Barney no quintal')
    fireEvent.click(screen.getByRole('button', { name: 'Prévia' }))
    expect(screen.getByText('Prévia · assim chega no feed')).toBeTruthy()
    const frame = document.querySelector('[data-feed-card-frame="true"]')!
    expect(frame.querySelector('[data-post-viewer="true"]')).toBeTruthy()
    const p = lastViewer()
    expect(p.preview).toBe(true)
    expect(p.isMine).toBe(true)
    expect(p.pendingAction).toBeNull()
    const post = p.post as { authorPub: string; authorAlias: string; subposts: Array<Record<string, unknown>> }
    expect(post.authorPub).toBe(A)
    expect(post.authorAlias).toBe('Ana Tereza')
    expect(post.subposts[0]).toMatchObject({
      imageUrl: 'blob:local-1',
      text: 'Barney no quintal',
      type: 'text+image',
      layout: 'portrait',
      meta: { dim: '1536x1920' },
    })
  })

  it('miniatura blob: aparece logo após "Usar", antes do upload terminar', async () => {
    H.upload.mockImplementation(() => new Promise(() => {}))
    setup()
    await withPhoto('oi')
    const thumb = document.querySelector('[data-thumb-local="true"]') as HTMLImageElement
    expect(thumb.getAttribute('src')).toBe('blob:local-1')
  })

  it('"Editar" volta ao Novo drift; "Publicar" da prévia publica', async () => {
    H.upload.mockResolvedValue({ url: 'https://img/a.jpg', hash: 'h', dim: '1536x1920' })
    const { onPublish } = setup()
    await withPhoto('Barney no quintal')
    fireEvent.click(screen.getByRole('button', { name: 'Prévia' }))
    fireEvent.click(screen.getByRole('button', { name: 'Editar' }))
    expect(document.querySelector('[data-compose-preview="true"]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Prévia' }))
    await act(async () => {
      fireEvent.click(document.querySelector('[data-testid="preview-publish"]')!)
    })
    expect(onPublish).toHaveBeenCalledTimes(1)
    const arg = (onPublish.mock.calls[0] as unknown as [{ imetas: Array<{ dim?: string }>; subposts: Array<{ layout: string }> }])[0]
    expect(arg.imetas[0]!.dim).toBe('1536x1920')
    expect(arg.subposts[0]!.layout).toBe('portrait')
  })

  it('o componente antigo saiu: sem PreviewOverlay nem SubpostLayout solto no compositor', () => {
    const src = readFileSync('src/components/Create/ComposeOverlay.tsx', 'utf8')
    expect(src).not.toMatch(/PreviewOverlay/)
    expect(src).not.toMatch(/SubpostLayout/)
    expect(src).toMatch(/<PreviewPostViewer\s+preview/)
  })
})

describe('F2 · prévia — contraprova', () => {
  it('Drift, Sink e Conversa na prévia não publicam nem fecham', async () => {
    H.upload.mockResolvedValue({ url: 'https://img/a.jpg', hash: 'h', dim: '1536x1920' })
    const { onPublish, onClose } = setup()
    await withPhoto('Barney no quintal')
    fireEvent.click(screen.getByRole('button', { name: 'Prévia' }))
    for (const name of ['Drift', 'Sink', 'Conversa']) {
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name }))
      })
    }
    expect(onPublish).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    expect(document.querySelector('[data-compose-preview="true"]')).toBeTruthy()
  })
})
