/**
 * Dev-seed · fotos (rodada 2 · D1). Só com `?dev-seed=photos` (DEV).
 *
 * Cinco posts com foto sintética nas proporções do desenho — retrato 3:4,
 * retrato 9:16, paisagem 4:3, quadrada 1:1 e panorama 3:1 — cada um com
 * tag `imeta` trazendo `dim`. As fotos são SVG em `data:` (sem rede, sem
 * dado real): céu, sol, morro e uma pessoa com um cachorro, com borda
 * colorida de 4 px para o e2e ver as quatro bordas.
 *
 * Determinístico (§7): mesmas chaves (identidades nomeadas do seed) e
 * mesmos timestamps relativos à âncora.
 */
import { finalizeEvent } from 'nostr-tools/pure'
import type { Event as SignedEvent } from 'nostr-tools'
import { DRIFT_KIND, DRIFT_VERSION, CLIENT_ID } from '../../config/constants'
import { buildImetaTag } from '../nip94'
import { NAMED_BY_NAME } from './fixtures'

export interface PhotoFixture {
  /** Rótulo legível (também é o título do post). */
  label: string
  w: number
  h: number
  shape: 'portrait' | 'wide'
}

export const PHOTO_FIXTURES: readonly PhotoFixture[] = Object.freeze([
  { label: 'Retrato 3:4', w: 900, h: 1200, shape: 'portrait' },
  { label: 'Retrato 9:16', w: 720, h: 1280, shape: 'portrait' },
  { label: 'Paisagem 4:3', w: 1200, h: 900, shape: 'wide' },
  { label: 'Quadrada 1:1', w: 1000, h: 1000, shape: 'wide' },
  { label: 'Panorama 3:1', w: 1500, h: 500, shape: 'wide' },
])

/** SVG sintético com tamanho natural w×h, como data URL (sem espaços). */
export function photoDataUrl(w: number, h: number): string {
  const sun = Math.round(Math.min(w, h) * 0.09)
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
    `<defs><linearGradient id="c" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0" stop-color="#8fb7d6"/><stop offset="1" stop-color="#dfe9ee"/></linearGradient></defs>` +
    `<rect width="${w}" height="${h}" fill="url(#c)"/>` +
    `<circle cx="${Math.round(w * 0.74)}" cy="${Math.round(h * 0.26)}" r="${sun}" fill="#ffd28a"/>` +
    `<path d="M0 ${Math.round(h * 0.66)} Q ${Math.round(w * 0.3)} ${Math.round(h * 0.5)} ${Math.round(w * 0.62)} ${Math.round(h * 0.64)} T ${w} ${Math.round(h * 0.6)} V ${h} H 0 Z" fill="#3f6b4a"/>` +
    `<path d="M0 ${Math.round(h * 0.78)} Q ${Math.round(w * 0.45)} ${Math.round(h * 0.68)} ${w} ${Math.round(h * 0.8)} V ${h} H 0 Z" fill="#2c5137"/>` +
    `<g transform="translate(${Math.round(w * 0.42)} ${Math.round(h * 0.6)}) scale(${(Math.min(w, h) / 300).toFixed(2)})">` +
    `<circle cx="0" cy="-58" r="14" fill="#f1c7a3"/><rect x="-14" y="-44" width="28" height="46" rx="10" fill="#e05a3a"/>` +
    `<rect x="-12" y="0" width="9" height="34" rx="4" fill="#24303a"/><rect x="3" y="0" width="9" height="34" rx="4" fill="#24303a"/>` +
    `<g transform="translate(44 18)"><ellipse cx="0" cy="0" rx="22" ry="13" fill="#d9b06a"/><circle cx="20" cy="-10" r="10" fill="#d9b06a"/></g></g>` +
    `<rect x="2" y="2" width="${w - 4}" height="${h - 4}" fill="none" stroke="#ff00aa" stroke-width="4"/>` +
    `</svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

/**
 * Eventos POST assinados, um por proporção. `nowAnchorSec` posiciona o
 * mais novo ~1 min antes de agora (feed vivo); sem âncora, usa um tempo
 * fixo (determinístico para testes).
 */
export function buildPhotoEvents(nowAnchorSec?: number): SignedEvent[] {
  const base = (nowAnchorSec ?? 1_716_000_000) - 60
  const authors = ['alice', 'carol', 'dave', 'bob', 'erin']
  return PHOTO_FIXTURES.map((f, i) => {
    const author = NAMED_BY_NAME[authors[i % authors.length]!]!
    const url = photoDataUrl(f.w, f.h)
    const createdAt = base - i * 120
    const content = JSON.stringify({
      subposts: [
        {
          id: `photo-${i}`,
          type: 'text+image',
          text: f.label,
          imageUrl: url,
          order: 0,
          layout: f.shape === 'portrait' ? 'portrait' : 'landscape',
        },
      ],
    })
    const tags: string[][] = [
      ['drift-version', DRIFT_VERSION],
      ['client', CLIENT_ID],
      buildImetaTag({ url, mime: 'image/svg+xml', dim: `${f.w}x${f.h}`, alt: f.label.replace(/\s/g, '-') }),
    ]
    return finalizeEvent({ kind: DRIFT_KIND.POST, created_at: createdAt, tags, content }, author.sk)
  })
}
