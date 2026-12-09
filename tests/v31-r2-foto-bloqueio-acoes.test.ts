// @vitest-environment jsdom
/**
 * Rodada 2 · pendência 2 — "Publicar" bloqueado quando a foto não subiu.
 *
 * Decisão: o bloqueio fica (muda o 17g). Um post no Nostr não se edita e
 * apagar não é garantido em todos os relays: sair sem a foto sem a pessoa
 * perceber é pior do que um toque a mais. Em troca, o aviso ao lado de
 * "Publicar" traz as duas saídas à mão, no Novo drift e na prévia:
 * "Tentar de novo" e "Tirar foto", com alvos de 44 px, região de anúncio
 * que já existe antes do erro (o leitor de tela anuncia a mudança) e
 * "Publicar" descrito pelo aviso. Quando a foto não pôde ser preparada
 * (nada saiu), tentar de novo não resolve: só "Tirar foto".
 *
 * Contraprova (falhava antes): o aviso perto de "Publicar" era só texto (as
 * ações ficavam no cartão da parte, que pode estar fora da tela, e não
 * existiam na prévia); um texto escondido para leitor de tela dizia "O texto
 * pode ser publicado sem ela", o contrário do bloqueio; com falha de
 * preparo o aviso mandava "tentar de novo", que não existe nesse caso.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'

const H = vi.hoisted(() => ({
  upload: vi.fn(),
  viewerProps: [] as Array<Record<string, unknown>>,
}))

vi.mock('../src/lib/db', () => ({
  db: { exec: async () => [], get: async () => undefined, run: async () => {} },
}))
vi.mock('../src/lib/blobs', () => ({
  uploadBlob: (...a: unknown[]) => H.upload(...a),
  BlobError: class BlobError extends Error {
    constructor(
      message: string,
      public readonly cause: string,
    ) {
      super(message)
    }
  },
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
import { BlobError } from '../src/lib/blobs'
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

const publishBtn = () => document.querySelector('[data-publish="true"]') as HTMLButtonElement
const live = (root: ParentNode = document) =>
  root.querySelector('[data-publish-blocked-live="true"]') as HTMLElement | null
/** Painel de ações ao lado de "Publicar" (fora do cartão da parte). */
const actions = (root: ParentNode = document) =>
  root.querySelector('[data-publish-blocked-actions="true"]') as HTMLElement | null

/** Alvo de 44 px nos dois eixos (classes Tailwind). */
function is44(el: HTMLElement) {
  const c = el.className
  expect(/\bmin-h-(11|12)\b/.test(c), `altura ≥ 44 px: ${c}`).toBe(true)
  expect(/\bmin-w-(11|12|\[4[4-9]px\])\b/.test(c), `largura ≥ 44 px: ${c}`).toBe(true)
}

async function setupFailed(err: unknown = new Error('Failed to fetch')) {
  H.upload.mockRejectedValueOnce(err)
  const onPublish = vi.fn(async () => {})
  render(createElement(ComposeOverlay, { publishing: false, maxSubposts: 3, onClose: vi.fn(), onPublish }))
  // A região de anúncio já existe antes do erro (vazia).
  const before = live()
  fireEvent.change(screen.getByLabelText('texto da parte 1 de 1'), { target: { value: 'Feira hoje.' } })
  const input = document.querySelector('input[type="file"]') as HTMLInputElement
  await act(async () => {
    fireEvent.change(input, { target: { files: [new File(['x'], 'f.jpg', { type: 'image/jpeg' })] } })
  })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Usar' }))
  })
  expect((await screen.findAllByText(/não subiu|não pôde ser preparada/)).length).toBeGreaterThan(0)
  return { onPublish, before }
}

describe('pendência 2 · aviso com as duas ações à mão — Novo drift', () => {
  it('a região de anúncio existe antes do erro e anuncia o aviso; Publicar é descrito por ele', async () => {
    const { before } = await setupFailed()
    expect(before, 'região já montada antes do erro').not.toBeNull()
    expect(live()).toBe(before)
    expect(live()!.getAttribute('aria-live')).toBe('assertive')
    expect(live()!.textContent).toContain('A foto da parte 1 não subiu')
    const desc = publishBtn().getAttribute('aria-describedby')
    expect(desc).toBeTruthy()
    expect(document.getElementById(desc!)?.textContent).toContain('A foto da parte 1 não subiu')
  })

  it('"Tentar de novo" e "Tirar foto" ficam ao lado de Publicar, fora do cartão, com 44 px', async () => {
    await setupFailed()
    const panel = actions()
    expect(panel).not.toBeNull()
    expect(panel!.closest('li')).toBeNull()
    const retry = within(panel!).getByRole('button', { name: /^Tentar de novo/ })
    const remove = within(panel!).getByRole('button', { name: /^Tirar foto/ })
    is44(retry)
    is44(remove)
    // os botões não ficam dentro da região de anúncio
    expect(live()!.contains(retry)).toBe(false)
  })

  it('nada diz que o texto pode sair sem a foto enquanto Publicar está bloqueado', async () => {
    await setupFailed()
    expect(publishBtn().disabled).toBe(true)
    expect(document.body.textContent).not.toMatch(/publicado sem ela/)
  })

  it('"Tirar foto" do painel libera Publicar e o texto sai sem foto', async () => {
    const { onPublish } = await setupFailed()
    fireEvent.click(within(actions()!).getByRole('button', { name: /^Tirar foto/ }))
    expect(actions()).toBeNull()
    expect(live()!.textContent).toBe('')
    expect(publishBtn().disabled).toBe(false)
    await act(async () => {
      fireEvent.click(publishBtn())
    })
    const arg = (onPublish.mock.calls[0] as unknown as [{ imetas: unknown[] }])[0]
    expect(arg.imetas).toEqual([])
  })

  it('foto que não pôde ser preparada: aviso próprio e só "Tirar foto"', async () => {
    await setupFailed(new (BlobError as unknown as new (m: string, c: string) => Error)('Não deu para preparar a foto.', 'process-failed'))
    expect(live()!.textContent).toContain('A foto da parte 1 não pôde ser preparada')
    expect(live()!.textContent).not.toMatch(/Tente de novo/)
    const panel = actions()!
    expect(within(panel).queryByRole('button', { name: /^Tentar de novo/ })).toBeNull()
    is44(within(panel).getByRole('button', { name: /^Tirar foto/ }))
  })
})

describe('pendência 2 · aviso com as duas ações à mão — prévia', () => {
  async function openPreview() {
    fireEvent.click(screen.getByRole('button', { name: 'Prévia' }))
    return document.querySelector('[data-compose-preview="true"]') as HTMLElement
  }

  it('a prévia traz as duas ações com 44 px e anúncio próprio (fundo inerte)', async () => {
    await setupFailed()
    const prev = await openPreview()
    expect(live(prev)?.textContent).toContain('A foto da parte 1 não subiu')
    const panel = actions(prev)!
    is44(within(panel).getByRole('button', { name: /^Tentar de novo/ }))
    is44(within(panel).getByRole('button', { name: /^Tirar foto/ }))
    const pub = screen.getByTestId('preview-publish') as HTMLButtonElement
    expect(pub.disabled).toBe(true)
    expect(document.getElementById(pub.getAttribute('aria-describedby') ?? '')?.textContent).toContain('não subiu')
  })

  it('"Tirar foto" na prévia: a prévia continua sem foto (o que vai sair) e Publicar libera', async () => {
    const { onPublish } = await setupFailed()
    const prev = await openPreview()
    fireEvent.click(within(actions(prev)!).getByRole('button', { name: /^Tirar foto/ }))
    const post = H.viewerProps.at(-1)!.post as { subposts: Array<{ imageUrl: string | null }> }
    expect(post.subposts[0]!.imageUrl).toBeNull()
    const pub = screen.getByTestId('preview-publish') as HTMLButtonElement
    expect(pub.disabled).toBe(false)
    await act(async () => {
      fireEvent.click(pub)
    })
    expect(onPublish).toHaveBeenCalledTimes(1)
  })

  it('"Tentar de novo" na prévia com sucesso: a prévia passa a mostrar a foto e publica com ela', async () => {
    const { onPublish } = await setupFailed()
    const prev = await openPreview()
    H.upload.mockResolvedValueOnce({ url: 'https://img/a.jpg', hash: 'h', dim: '4x5' })
    await act(async () => {
      fireEvent.click(within(actions(prev)!).getByRole('button', { name: /^Tentar de novo/ }))
    })
    const post = H.viewerProps.at(-1)!.post as { subposts: Array<{ imageUrl: string | null }> }
    expect(post.subposts[0]!.imageUrl).toBe('blob:local-1')
    const pub = screen.getByTestId('preview-publish') as HTMLButtonElement
    expect(pub.disabled).toBe(false)
    await act(async () => {
      fireEvent.click(pub)
    })
    const arg = (onPublish.mock.calls[0] as unknown as [{ subposts: Array<{ imageUrl: string | null }> }])[0]
    expect(arg.subposts[0]!.imageUrl).toBe('https://img/a.jpg')
  })
})
