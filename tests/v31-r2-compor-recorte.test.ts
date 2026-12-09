// @vitest-environment jsdom
/**
 * Rodada 2 · F2 · D2 — recorte ao anexar ("Ajustar foto").
 *
 * Prova: cada formato sai com a proporção pedida (largura ÷ altura dentro de
 * 0,5%); o `dim` do imeta é o tamanho regravado; 1536x1920 é inferido como
 * retrato; anexar abre "Ajustar foto" e "Usar" devolve a foto regravada,
 * que sobe como `processed` (sem recomprimir); teclado move e aproxima.
 * Contraprova: "Original" é a imagem inteira, sem quadro; "Cancelar" não
 * muda a miniatura nem chama uploadBlob; alt "minha foto" não derruba a
 * imeta nem o dim; regravação falhando mostra o aviso e nada sobe.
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

import {
  CROP_ASPECT,
  CROP_FORMATS,
  clampView,
  cropRect,
  initialView,
  outputSize,
  type CropFormat,
} from '../src/lib/image-crop'
import { buildImetaTag, parseImetaTag } from '../src/lib/nip94'
import { inferLayout } from '../src/lib/layout-inference'
import { ComposeOverlay } from '../src/components/Create/ComposeOverlay'
import { CropScreen, suggestFormat } from '../src/components/Create/CropScreen'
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

const SIZES: Array<[number, number]> = [
  [3000, 4000],
  [4000, 3000],
  [1080, 1920],
  [5000, 1000],
  [800, 800],
]

describe('F2 · recorte — prova (geometria)', () => {
  for (const [w, h] of SIZES) {
    for (const f of ['retrato', 'quadrada', 'paisagem'] as CropFormat[]) {
      it(`${f} em ${w}x${h}: saída na proporção pedida (±0,5%) e dentro da imagem`, () => {
        for (const view of [initialView(), { zoom: 2.3, cx: 0.9, cy: 0.1 }, { zoom: 9, cx: -3, cy: 7 }]) {
          const r = cropRect(w, h, f, view)
          expect(r.sx).toBeGreaterThanOrEqual(0)
          expect(r.sy).toBeGreaterThanOrEqual(0)
          expect(r.sx + r.sw).toBeLessThanOrEqual(w)
          expect(r.sy + r.sh).toBeLessThanOrEqual(h)
          const out = outputSize(r.sw, r.sh)
          expect(Math.max(out.width, out.height)).toBeLessThanOrEqual(1920)
          const ratio = out.width / out.height
          expect(Math.abs(ratio / CROP_ASPECT[f]! - 1)).toBeLessThan(0.005)
          const tag = buildImetaTag({ url: 'https://x/y.jpg', dim: `${out.width}x${out.height}` })
          expect(parseImetaTag(tag)!.dim).toBe(`${out.width}x${out.height}`)
        }
      })
    }
  }

  it('clampView mantém o quadro sempre coberto pela imagem e zoom em [1, 4]', () => {
    const v = clampView({ zoom: 50, cx: 2, cy: -1 }, 3000, 4000, 'quadrada')
    expect(v.zoom).toBe(4)
    const r = cropRect(3000, 4000, 'quadrada', v)
    expect(r.sx + r.sw).toBeLessThanOrEqual(3000)
    expect(r.sy).toBe(0)
    expect(clampView({ zoom: 0.2, cx: 0.5, cy: 0.5 }, 3000, 4000, 'retrato').zoom).toBe(1)
  })

  it('retrato 4:5 de 3000x4000 → 1536x1920 → imeta dim e layout retrato', () => {
    const r = cropRect(3000, 4000, 'retrato', initialView())
    const out = outputSize(r.sw, r.sh)
    expect(out).toEqual({ width: 1536, height: 1920 })
    const tag = buildImetaTag({ url: 'https://x/y.jpg', dim: '1536x1920' })
    expect(tag).toContain('dim 1536x1920')
    expect(inferLayout('', 'https://x/y.jpg', { dim: '1536x1920' })).toBe('portrait')
  })

  it('sugere retrato/quadrada/paisagem pela proporção da foto', () => {
    expect(suggestFormat(3000, 4000)).toBe('retrato')
    expect(suggestFormat(1000, 1000)).toBe('quadrada')
    expect(suggestFormat(4000, 3000)).toBe('paisagem')
    expect(CROP_FORMATS).toEqual(['retrato', 'quadrada', 'paisagem', 'original'])
  })
})

describe('F2 · recorte — contraprova (geometria)', () => {
  it('Original é a imagem inteira, qualquer que seja a vista', () => {
    for (const [w, h] of SIZES) {
      expect(cropRect(w, h, 'original', { zoom: 3, cx: 0.1, cy: 0.9 })).toEqual({ sx: 0, sy: 0, sw: w, sh: h })
      const out = outputSize(w, h)
      expect(Math.abs(out.width / out.height / (w / h) - 1)).toBeLessThan(0.005)
    }
  })
})

describe('F2 · imeta com alt com espaço — contraprova', () => {
  it('alt "minha foto" não derruba a imeta nem o dim', () => {
    const tag = buildImetaTag({
      url: 'https://example.test/a.jpg',
      hash: 'a'.repeat(64),
      dim: '1536x1920',
      alt: 'minha foto',
    })
    expect(tag).toContain('dim 1536x1920')
    expect(tag).toContain('alt minha foto')
    expect(parseImetaTag(tag)).toMatchObject({ dim: '1536x1920', alt: 'minha foto' })
  })
})

// ─── Tela ────────────────────────────────────────────────────────────

/** jsdom não decodifica imagem: simula o `load` com o tamanho natural. */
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

const JPG = () => new File([new Uint8Array([0xff, 0xd8, 0xff])], 'f.jpg', { type: 'image/jpeg' })

function renderCompose() {
  const onPublish = vi.fn(async () => {})
  render(createElement(ComposeOverlay, { publishing: false, maxSubposts: 3, onClose: vi.fn(), onPublish }))
  return { onPublish }
}

describe('F2 · Ajustar foto — prova', () => {
  it('anexar abre "Ajustar foto" com as quatro pílulas de 44 px e sugere retrato', () => {
    renderCompose()
    act(() => attach(JPG()))
    expect(screen.getByRole('heading', { name: 'Ajustar foto' })).toBeTruthy()
    loadStageImage(3000, 4000)
    for (const l of ['Retrato 4:5', 'Quadrada', 'Paisagem 16:9', 'Original']) {
      const b = screen.getByRole('radio', { name: l })
      expect(b.className).toContain('min-h-11')
    }
    expect(screen.getByRole('radio', { name: 'Retrato 4:5' }).getAttribute('aria-checked')).toBe('true')
    expect(document.querySelector('[data-crop-frame="retrato"]')).toBeTruthy()
    expect(H.upload).not.toHaveBeenCalled()
  })

  it('"Usar" regrava e sobe como processed com o tamanho do recorte; miniatura blob: na hora', async () => {
    H.render.mockResolvedValue({ blob: new Blob(['jpeg'], { type: 'image/jpeg' }), width: 1536, height: 1920 })
    let resolveUpload: (v: unknown) => void = () => {}
    H.upload.mockImplementation(() => new Promise((r) => (resolveUpload = r)))
    renderCompose()
    act(() => attach(JPG()))
    loadStageImage(3000, 4000)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Usar' }))
    })
    expect(H.render).toHaveBeenCalledTimes(1)
    expect(H.render.mock.calls[0]![1]).toBe('retrato')
    expect(H.upload).toHaveBeenCalledTimes(1)
    expect(H.upload.mock.calls[0]![1]).toEqual({ processed: { width: 1536, height: 1920 }, signal: expect.any(AbortSignal) })
    // item 15: a miniatura já está lá enquanto o upload ainda corre.
    const thumb = document.querySelector('[data-thumb-local="true"]') as HTMLImageElement
    expect(thumb.getAttribute('src')).toMatch(/^blob:/)
    expect(screen.getByText('Retrato 4:5 · ajustada')).toBeTruthy()
    await act(async () => resolveUpload({ url: 'https://img/a.jpg', hash: 'h', dim: '1536x1920' }))
  })

  it('teclado: + aproxima e setas movem (aria-label anuncia a aproximação)', () => {
    render(createElement(CropScreen, { file: JPG(), onCancel: vi.fn(), onDone: vi.fn() }))
    loadStageImage(3000, 4000)
    const stage = document.querySelector('[data-crop-stage="true"]') as HTMLElement
    expect(stage.getAttribute('aria-label')).toContain('aproximação 0%')
    fireEvent.keyDown(stage, { key: '+' })
    fireEvent.keyDown(stage, { key: '+' })
    expect(stage.getAttribute('aria-label')).not.toContain('aproximação 0%')
    const img = stage.querySelector('img') as HTMLImageElement
    const before = img.style.left
    fireEvent.keyDown(stage, { key: 'ArrowRight' })
    expect(img.style.left).not.toBe(before)
  })

  it('GIF não abre o recorte e sobe como está (sem processed)', async () => {
    H.upload.mockResolvedValue({ url: 'https://img/a.gif', hash: 'h' })
    renderCompose()
    const gif = new File([new Uint8Array([0x47, 0x49, 0x46, 0x38])], 'a.gif', { type: 'image/gif' })
    await act(async () => attach(gif))
    expect(document.querySelector('[data-crop-screen="true"]')).toBeNull()
    expect(H.upload).toHaveBeenCalledTimes(1)
    expect(H.upload.mock.calls[0]![0]).toBe(gif)
    expect(H.upload.mock.calls[0]![1]).toEqual({ signal: expect.any(AbortSignal) })
    expect(screen.getByText('GIF · vai como está')).toBeTruthy()
  })
})

describe('F2 · Ajustar foto — contraprova', () => {
  it('Original: sem quadro, sem arrasto, palco fora do Tab', () => {
    render(createElement(CropScreen, { file: JPG(), onCancel: vi.fn(), onDone: vi.fn() }))
    loadStageImage(3000, 4000)
    fireEvent.click(screen.getByRole('radio', { name: 'Original' }))
    expect(document.querySelector('[data-crop-frame]')).toBeNull()
    const stage = document.querySelector('[data-crop-stage="true"]') as HTMLElement
    expect(stage.tabIndex).toBe(-1)
    expect(screen.getByText('A foto vai inteira, sem corte.')).toBeTruthy()
  })

  it('Cancelar no primeiro anexo: nada anexado, nada enviado', () => {
    renderCompose()
    act(() => attach(JPG()))
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancelar' }).at(-1)!)
    expect(document.querySelector('[data-crop-screen="true"]')).toBeNull()
    expect(document.querySelector('[data-thumb-local="true"]')).toBeNull()
    expect(H.upload).not.toHaveBeenCalled()
  })

  it('"Ajustar de novo" + Cancelar não muda a miniatura nem chama uploadBlob de novo', async () => {
    H.render.mockResolvedValue({ blob: new Blob(['jpeg'], { type: 'image/jpeg' }), width: 1536, height: 1920 })
    H.upload.mockResolvedValue({ url: 'https://img/a.jpg', hash: 'h', dim: '1536x1920' })
    renderCompose()
    act(() => attach(JPG()))
    loadStageImage(3000, 4000)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Usar' }))
    })
    const thumb = () => (document.querySelector('[data-thumb-local="true"]') as HTMLImageElement).getAttribute('src')
    const src = thumb()
    fireEvent.click(screen.getByRole('button', { name: 'ajustar de novo a foto da parte 1' }))
    expect(screen.getByRole('heading', { name: 'Ajustar foto' })).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancelar' }).at(-1)!)
    expect(thumb()).toBe(src)
    expect(H.upload).toHaveBeenCalledTimes(1)
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith(src)
  })

  it('Esc na tela de recorte fecha só o recorte, não o Novo drift', () => {
    const onClose = vi.fn()
    render(createElement(ComposeOverlay, { publishing: false, maxSubposts: 3, onClose, onPublish: vi.fn() }))
    act(() => attach(JPG()))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(document.querySelector('[data-crop-screen="true"]')).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('regravação falhando: aviso "Não deu para preparar a foto. Nada foi enviado." e nada sobe', async () => {
    const { ImageProcessError } = await import('../src/lib/image-crop')
    H.render.mockRejectedValue(new ImageProcessError('toBlob vazio'))
    renderCompose()
    act(() => attach(JPG()))
    loadStageImage(3000, 4000)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Usar' }))
    })
    expect(screen.getByRole('alert').textContent).toBe('Não deu para preparar a foto. Nada foi enviado.')
    expect(H.upload).not.toHaveBeenCalled()
    expect(document.querySelector('[data-thumb-local="true"]')).toBeNull()
  })
})
