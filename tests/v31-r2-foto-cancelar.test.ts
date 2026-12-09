// @vitest-environment jsdom
/**
 * Revisão do PR #13 · achado 1 — Cancelar/Esc durante "Preparando…".
 *
 * Contraprova (falhava antes): tocar "Usar", e enquanto a foto é regravada
 * tocar "Cancelar" (ou Esc, ou fechar a tela) ainda anexava a foto e subia.
 * Prova: o resultado que chega depois é descartado: nada anexado, nada
 * enviado, e nenhum blob: fica vivo.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

const H = vi.hoisted(() => ({
  upload: vi.fn(),
  render: vi.fn(),
}))

vi.mock('../src/lib/db', () => ({
  db: { exec: async () => [], get: async () => undefined, run: async () => {} },
}))
vi.mock('../src/lib/blobs', () => ({
  uploadBlob: (...a: unknown[]) => H.upload(...a),
  BlobError: class BlobError extends Error {},
}))
vi.mock('../src/lib/image-crop', async (orig) => ({
  ...(await orig<typeof import('../src/lib/image-crop')>()),
  renderImage: (...a: unknown[]) => H.render(...a),
}))

import { ComposeOverlay } from '../src/components/Create/ComposeOverlay'
import { CropScreen } from '../src/components/Create/CropScreen'
import { usePrefsStore } from '../src/lib/prefs'
import { useIdentitiesStore } from '../src/lib/identities'

let urlSeq = 0
beforeEach(() => {
  urlSeq = 0
  URL.createObjectURL = vi.fn(() => `blob:local-${++urlSeq}`)
  URL.revokeObjectURL = vi.fn()
  H.upload.mockReset()
  H.render.mockReset()
  usePrefsStore.setState({ location_granularity: 'off', upload_endpoint: undefined } as never)
  useIdentitiesStore.setState({ list: [], activeNpub: 'a'.repeat(64) } as never)
})
afterEach(() => cleanup())

function loadStageImage(w: number, h: number) {
  const img = document.querySelector('[data-crop-stage="true"] img') as HTMLImageElement
  Object.defineProperty(img, 'naturalWidth', { configurable: true, value: w })
  Object.defineProperty(img, 'naturalHeight', { configurable: true, value: h })
  fireEvent.load(img)
}

function attach(file: File) {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement
  fireEvent.change(input, { target: { files: [file] } })
}

const JPG = (name = 'f.jpg') => new File([new Uint8Array([0xff, 0xd8, 0xff])], name, { type: 'image/jpeg' })

/** renderImage pendente: devolve a função que o resolve. */
function pendingRender() {
  let resolve: (v: unknown) => void = () => {}
  H.render.mockImplementationOnce(() => new Promise((r) => (resolve = r)))
  return (v: unknown) => resolve(v)
}

const OUT = () => ({ blob: new Blob(['jpeg'], { type: 'image/jpeg' }), width: 1536, height: 1920 })

function renderCompose() {
  render(createElement(ComposeOverlay, { publishing: false, maxSubposts: 3, onClose: vi.fn(), onPublish: vi.fn() }))
}

async function startPreparing() {
  act(() => attach(JPG()))
  loadStageImage(3000, 4000)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Usar' }))
  })
  expect(screen.getByRole('button', { name: 'Preparando…' })).toBeTruthy()
}

describe('achado 1 · Cancelar durante "Preparando…" — contraprova', () => {
  it('Cancelar enquanto prepara: o resultado que chega depois não anexa nem sobe', async () => {
    const finish = pendingRender()
    renderCompose()
    await startPreparing()
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancelar' }).at(-1)!)
    expect(document.querySelector('[data-crop-screen="true"]')).toBeNull()
    await act(async () => finish(OUT()))
    expect(H.upload).not.toHaveBeenCalled()
    expect(document.querySelector('[data-thumb-local="true"]')).toBeNull()
    // nenhum blob: de miniatura nasceu para a foto descartada (o do palco foi revogado).
    const created = (URL.createObjectURL as ReturnType<typeof vi.fn>).mock.results.map((r) => r.value as string)
    for (const u of created) expect(URL.revokeObjectURL).toHaveBeenCalledWith(u)
  })

  it('Esc enquanto prepara: idem', async () => {
    const finish = pendingRender()
    renderCompose()
    await startPreparing()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(document.querySelector('[data-crop-screen="true"]')).toBeNull()
    await act(async () => finish(OUT()))
    expect(H.upload).not.toHaveBeenCalled()
    expect(document.querySelector('[data-thumb-local="true"]')).toBeNull()
  })

  it('Cancelar e abrir outra foto: o recorte antigo que termina depois não toma o lugar do novo', async () => {
    const finishOld = pendingRender()
    renderCompose()
    await startPreparing()
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancelar' }).at(-1)!)
    // nova foto, recorte aberto (ainda sem "Usar")
    act(() => attach(JPG('g.jpg')))
    expect(screen.getByRole('heading', { name: 'Ajustar foto' })).toBeTruthy()
    await act(async () => finishOld(OUT()))
    expect(H.upload).not.toHaveBeenCalled()
    expect(screen.getByRole('heading', { name: 'Ajustar foto' })).toBeTruthy()
  })

  it('CropScreen: desmontar durante "Preparando…" descarta o resultado (onDone não é chamado)', async () => {
    const finish = pendingRender()
    const onDone = vi.fn()
    const { unmount } = render(createElement(CropScreen, { file: JPG(), onCancel: vi.fn(), onDone }))
    loadStageImage(3000, 4000)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Usar' }))
    })
    unmount()
    await act(async () => finish(OUT()))
    expect(onDone).not.toHaveBeenCalled()
  })

  it('CropScreen: Cancelar durante "Preparando…" descarta o resultado (onDone não é chamado)', async () => {
    const finish = pendingRender()
    const onDone = vi.fn()
    const onCancel = vi.fn()
    render(createElement(CropScreen, { file: JPG(), onCancel, onDone }))
    loadStageImage(3000, 4000)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Usar' }))
    })
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(onCancel).toHaveBeenCalledTimes(1)
    await act(async () => finish(OUT()))
    expect(onDone).not.toHaveBeenCalled()
  })
})

describe('achado 1 · prova', () => {
  it('sem cancelar, "Usar" continua anexando e subindo', async () => {
    const finish = pendingRender()
    H.upload.mockResolvedValue({ url: 'https://img/a.jpg', hash: 'h', dim: '1536x1920' })
    renderCompose()
    await startPreparing()
    await act(async () => finish(OUT()))
    expect(H.upload).toHaveBeenCalledTimes(1)
    expect(document.querySelector('[data-thumb-local="true"]')).toBeTruthy()
  })
})
