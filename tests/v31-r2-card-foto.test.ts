// @vitest-environment jsdom
/**
 * Rodada 2 · F1 · D1 — foto no card.
 *
 * Prova: retrato cobre o card inteiro (object-fit cover); foto larga
 * (paisagem, quadrada, panorama) encosta no topo, inteira (contain), e o
 * texto vem depois dela no DOM. A forma vem do `dim` do NIP-94 antes do
 * `subpost.layout`; sem `dim`, do tamanho natural da imagem carregada.
 *
 * Contraprova: nenhum `filter:`/`blur(` nos arquivos do card e do anel;
 * foto larga nunca em cover; a proporção da caixa da foto larga é a do
 * arquivo (sem esticar).
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createElement } from 'react'
import { readFileSync } from 'node:fs'
import { render, cleanup, fireEvent, act } from '@testing-library/react'

vi.mock('../src/lib/db', () => ({
  db: { get: vi.fn(async () => null), exec: vi.fn(async () => []), run: vi.fn(async () => {}) },
}))
vi.mock('../src/lib/post-reach', () => ({
  loadPostReach: vi.fn(async () => ({ people: 0, cities: 0 })),
  reachPeopleLabel: (n: number) => (n === 1 ? 'espalhou' : 'espalharam'),
  reachCitiesLabel: (n: number) => (n === 1 ? 'cidade' : 'cidades'),
}))
vi.mock('../src/lib/profiles', () => ({
  useUserMetadata: () => null,
}))

import { imageShapeFromDim, inferLayout } from '../src/lib/layout-inference'
import { SubpostLayout } from '../src/components/Post/SubpostLayout'
import type { Post, Subpost, LayoutKind } from '../src/types/drift'

afterEach(() => cleanup())

const IMG = 'data:image/gif;base64,R0lGODlhAQABAAAAACw='

function makePost(dim: string | undefined, layout: LayoutKind, text = 'Barney no quintal'): { post: Post; sp: Subpost } {
  const sp: Subpost = {
    id: 's1',
    type: 'text+image',
    text,
    imageUrl: IMG,
    order: 0,
    layout,
    ...(dim ? { meta: { url: IMG, dim } } : {}),
  }
  const post: Post = {
    id: 'p'.repeat(64),
    authorPub: 'a'.repeat(64),
    content: '{}',
    subposts: [sp],
    createdAt: Math.floor(Date.now() / 1000) - 120,
    category: null,
    location: null,
    client: null,
    contentWarning: null,
    score: 0,
    spreads: 3,
    buries: 0,
  }
  return { post, sp }
}

function renderCard(dim: string | undefined, layout: LayoutKind, text?: string) {
  const { post, sp } = makePost(dim, layout, text)
  return render(createElement(SubpostLayout, { subpost: sp, post, subpostIdx: 0, subpostsTotal: 1 }))
}

/** A foto do post (o fundo em miniatura é aria-hidden). */
function photoOf(container: HTMLElement): HTMLImageElement {
  const imgs = [...container.querySelectorAll('img')].filter(
    (i) => i.getAttribute('aria-hidden') !== 'true' && !i.closest('[aria-hidden="true"]'),
  )
  expect(imgs.length, 'foto do post').toBeGreaterThan(0)
  return imgs[0] as HTMLImageElement
}

describe('D1 · forma da foto — prova', () => {
  it('imageShapeFromDim: menor que 1 é retrato; quadrada e panorama são largas', () => {
    expect(imageShapeFromDim('900x1200')).toBe('portrait') // 3:4
    expect(imageShapeFromDim('1080x1920')).toBe('portrait') // 9:16
    expect(imageShapeFromDim('1536x1920')).toBe('portrait') // 4:5
    expect(imageShapeFromDim('1600x1200')).toBe('wide') // 4:3
    expect(imageShapeFromDim('1000x1000')).toBe('wide') // 1:1
    expect(imageShapeFromDim('3000x1000')).toBe('wide') // 3:1
    expect(imageShapeFromDim(undefined)).toBeNull()
    expect(imageShapeFromDim('abc')).toBeNull()
    expect(imageShapeFromDim('0x100')).toBeNull()
  })

  it('inferLayout usa o mesmo limiar (4:5 retrato, 1:1 paisagem)', () => {
    expect(inferLayout('', IMG, { dim: '1536x1920' })).toBe('portrait')
    expect(inferLayout('', IMG, { dim: '1000x1000' })).toBe('landscape')
  })

  it('retrato 3:4: a foto cobre o card (object-fit cover)', () => {
    const { container } = renderCard('900x1200', 'portrait')
    const img = photoOf(container)
    expect(img.style.objectFit).toBe('cover')
    expect(container.querySelector('[data-shape="portrait"]')).not.toBeNull()
  })

  it('retrato 9:16 também cobre', () => {
    const { container } = renderCard('1080x1920', 'portrait')
    expect(photoOf(container).style.objectFit).toBe('cover')
  })

  it('paisagem 4:3: foto inteira (contain) no topo e o título depois dela no DOM', () => {
    const { container, getByText } = renderCard('1600x1200', 'landscape')
    const img = photoOf(container)
    expect(img.style.objectFit).toBe('contain')
    const title = getByText('Barney no quintal')
    expect(img.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // a caixa da foto tem a proporção do arquivo
    const box = container.querySelector('[data-testid="wide-photo"]') as HTMLElement
    expect(box).not.toBeNull()
    expect(box.style.aspectRatio.replace(/\s/g, '')).toBe('1600/1200')
  })

  it('quadrada publicada como "portrait" (limiar antigo) vira larga pelo dim', () => {
    const { container } = renderCard('1000x1000', 'portrait')
    expect(photoOf(container).style.objectFit).toBe('contain')
    expect(container.querySelector('[data-shape="wide"]')).not.toBeNull()
  })

  it('sem dim: o tamanho natural da imagem carregada decide', () => {
    const { container } = renderCard(undefined, 'portrait')
    expect(container.querySelector('[data-shape="portrait"]')).not.toBeNull()
    const img = photoOf(container)
    Object.defineProperty(img, 'naturalWidth', { value: 1600, configurable: true })
    Object.defineProperty(img, 'naturalHeight', { value: 900, configurable: true })
    act(() => {
      fireEvent.load(img)
    })
    expect(container.querySelector('[data-shape="wide"]')).not.toBeNull()
    expect(photoOf(container).style.objectFit).toBe('contain')
  })

  it('foto larga tem atrás a própria foto em miniatura e véu escuro', () => {
    const { container } = renderCard('3000x1000', 'landscape')
    const back = container.querySelector('[data-testid="photo-backdrop"]') as HTMLElement
    expect(back).not.toBeNull()
    expect(back.getAttribute('aria-hidden')).toBe('true')
    const veil = container.querySelector('[data-testid="photo-veil"]') as HTMLElement
    expect(veil.style.background.replace(/\s/g, '')).toContain('rgba(0,0,0,0.55)')
  })
})

describe('D1 · fotos do dev-seed (?dev-seed=photos)', () => {
  it('cinco proporções com dim no imeta; forma confere; URL data: sem espaço', async () => {
    const { buildPhotoEvents, PHOTO_FIXTURES } = await import('../src/lib/dev-seed/fixtures-photos')
    const { parseImetaTags } = await import('../src/lib/nip94')
    const { isPhotosSeed } = await import('../src/lib/dev-seed/seed')
    const evs = buildPhotoEvents()
    expect(evs).toHaveLength(5)
    expect(PHOTO_FIXTURES.map((f) => `${f.w}:${f.h}`)).toEqual(['900:1200', '720:1280', '1200:900', '1000:1000', '1500:500'])
    evs.forEach((ev, i) => {
      const [meta] = parseImetaTags(ev)
      expect(meta?.dim).toBe(`${PHOTO_FIXTURES[i]!.w}x${PHOTO_FIXTURES[i]!.h}`)
      expect(imageShapeFromDim(meta?.dim)).toBe(PHOTO_FIXTURES[i]!.shape)
      expect(meta?.url).toMatch(/^data:image\/svg\+xml/)
      expect(meta?.url).not.toMatch(/\s/)
    })
    expect(isPhotosSeed('?dev-seed=photos')).toBe(true)
    expect(isPhotosSeed('?dev-seed=1')).toBe(false)
    expect(isPhotosSeed('?dev-seed=lite')).toBe(false)
  })
})

describe('D1 · contraprova', () => {
  it('sem filter:/blur( no card, na imagem e no anel', () => {
    const files = [
      'src/components/Post/SubpostLayout.tsx',
      'src/components/Post/HoldRing.tsx',
      'src/lib/hold-gesture.ts',
    ]
    for (const f of files) {
      const src = readFileSync(f, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '')
      expect(src, f).not.toMatch(/filter\s*:|blur\(|filter=/i)
    }
    // Image.tsx: o fundo em miniatura não usa filtro (só a miniatura esticada)
    const image = readFileSync('src/components/UI/Image.tsx', 'utf8')
    const backdrop = image.slice(image.indexOf('function BackdropImage'))
    expect(backdrop.length).toBeGreaterThan(100)
    expect(backdrop.slice(0, backdrop.indexOf('\n}\n'))).not.toMatch(/filter|blur/i)
  })

  it('foto larga nunca em cover (paisagem, quadrada, panorama)', () => {
    for (const dim of ['1600x1200', '1000x1000', '3000x1000', '1920x1080']) {
      const { container } = renderCard(dim, 'landscape')
      expect(photoOf(container).style.objectFit, dim).toBe('contain')
      cleanup()
    }
  })

  it('retrato nunca em contain', () => {
    for (const dim of ['900x1200', '1080x1920', '1536x1920']) {
      const { container } = renderCard(dim, 'landscape')
      expect(photoOf(container).style.objectFit, dim).toBe('cover')
      cleanup()
    }
  })
})
