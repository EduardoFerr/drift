// @vitest-environment jsdom
/**
 * Exercício em produção (2026-12-11), contas reais — Perfil e Caminho.
 *
 *  B1  Perfil (cabeçalho, Estatísticas, perfil de outra pessoa) segue a
 *      regra única do alcance: conta nova, bloqueio e Sink depois do Drift
 *      ficam de fora; "cidades" só existe quando alguém (que conta) espalhou.
 *  B2  Drift seguido de Sink da mesma pessoa não conta no Perfil.
 *  B6  Anéis e Mapa › Este post: post de 29 h sem ninguém não vira
 *      "1 minuto" / "0 min — 1 min" / "1 hora".
 *  B7  (a) Anéis desenham o ponto vazado de quem só conversou;
 *      (b) linha do tempo mostra o dia quando não é hoje.
 *
 * SQL contra SQLite real (node:sqlite + schema.sql).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { cleanup, render } from '@testing-library/react'

const H = vi.hoisted(() => ({ conn: null as any }))
vi.mock('../src/lib/db', () => {
  const norm = (p?: unknown[]) => (p ?? []).map((v) => (v === undefined ? null : v))
  return {
    db: {
      exec: async (sql: string, params?: unknown[]) => H.conn.prepare(sql).all(...norm(params)),
      get: async (sql: string, params?: unknown[]) => H.conn.prepare(sql).get(...norm(params)) ?? undefined,
      run: async (sql: string, params?: unknown[]) => {
        H.conn.prepare(sql).run(...norm(params))
      },
      batch: async (ops: Array<{ sql: string; params?: unknown[] }>) => {
        for (const o of ops) H.conn.prepare(o.sql).run(...norm(o.params))
      },
    },
  }
})

import { loadOtherStats, loadOwnStats, loadStats16e } from '../src/components/Profile/profile-data'
import { loadPostReach, __clearReachCache } from '../src/lib/post-reach'
import { derivePostPath, pathSpanSec, ringsAriaLabel, type PostPath } from '../src/lib/post-path'
import { axisLabels, PathRings, ringsScaleSec } from '../src/components/Path/PathRings'
import { PathBody, PathTimeline } from '../src/components/Path/PostPathScreen'
import { dayParts, dayTime, postMapModel } from '../src/lib/map-view'
import { MapList } from '../src/components/Map/MapScreen'

const SCHEMA = readFileSync(join(__dirname, '..', 'src/lib/schema.sql'), 'utf8')
const NOW = Math.floor(Date.now() / 1000)
const HR = 3600
const pk = (t: string) => t.padEnd(64, '0')
const ANA = pk('a0'), BIA = pk('b0'), CAU = pk('c0'), DUDA = pk('d0')
const POST = pk('1a'), POST2 = pk('2a')
const loc = (lat: number, lng: number) => JSON.stringify({ lat, lng, city: '', country: '' })
const SP = loc(-23.55, -46.63), RJ = loc(-22.91, -43.17), DF = loc(-15.79, -47.88), BA = loc(-12.97, -38.5), PE = loc(-8.1, -34.9)

function user(npub: string, weight = 10) {
  H.conn.prepare(`INSERT OR IGNORE INTO users (npub, created_at, weight, engagement) VALUES (?, 0, ?, 0)`).run(npub, weight)
}
function post(id: string, author: string, at: number, l: string | null) {
  H.conn
    .prepare(`INSERT INTO posts (id, author_pub, content, created_at, location, score, raw_event) VALUES (?, ?, ?, ?, ?, 1, '{}')`)
    .run(id, author, JSON.stringify({ subposts: [{ id: 's0', order: 0, type: 'text', text: 'oi', imageUrl: null }] }), at, l)
}
let seq = 0
function spread(postId: string, who: string, at: number, l: string | null) {
  H.conn
    .prepare(`INSERT INTO spreads (post_id, spreader_pub, created_at, location, event_id) VALUES (?, ?, ?, ?, ?)`)
    .run(postId, who, at, l, `ev${++seq}`)
}
function bury(postId: string, who: string, at: number) {
  H.conn.prepare(`INSERT INTO buries (post_id, burier_pub, created_at, event_id) VALUES (?, ?, ?, ?)`).run(postId, who, at, `b${++seq}`)
}
function comment(postId: string, who: string, at: number) {
  H.conn
    .prepare(`INSERT INTO comments (id, post_id, reply_to, author_pub, content, created_at, raw_event) VALUES (?, ?, ?, ?, 'oi', ?, '{}')`)
    .run(pk(`c${++seq}`), postId, postId, who, at)
}

beforeEach(async () => {
  // jsdom: o Vite não empacota `node:sqlite` (falha no Node 22 do CI);
  // o módulo embutido vem direto do Node.
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite')
  H.conn = new DatabaseSync(':memory:')
  H.conn.exec(SCHEMA)
  __clearReachCache()
  user(ANA)
})
afterEach(cleanup)

// ─── B1 ──────────────────────────────────────────────────────────────

describe('B1 · Perfil segue a regra única do alcance', () => {
  it('prova (produção): 4 contas novas espalharam — card 0, Perfil também 0 pessoas e 0 cidades', async () => {
    post(POST, ANA, NOW - 29 * HR, SP)
    post(POST2, ANA, NOW - 20 * HR, RJ)
    const novas = [pk('n1'), pk('n2'), pk('n3'), pk('n4')]
    novas.forEach((n) => user(n, 0))
    spread(POST, novas[0]!, NOW - 28 * HR, DF)
    spread(POST, novas[1]!, NOW - 27 * HR, BA)
    spread(POST2, novas[2]!, NOW - 19 * HR, PE)
    spread(POST2, novas[3]!, NOW - 18 * HR, DF)

    expect((await loadPostReach(POST)).people).toBe(0)
    expect((await loadPostReach(POST2)).people).toBe(0)
    expect(await loadOwnStats(ANA)).toEqual({ posts: 2, spreaders: 0, cities: 0 })
    const s16 = await loadStats16e(ANA, NOW)
    expect(s16.spreaders).toBe(0)
    expect(s16.cities).toBe(0)
    expect(s16.weekly.reduce((a, b) => a + b, 0)).toBe(0)
    expect((await loadOtherStats(ANA, BIA)).reached).toBe(0)
  })

  it('contraprova: quem tem Drift que vale conta igual no card e no Perfil', async () => {
    post(POST, ANA, NOW - 29 * HR, SP)
    for (const u of [BIA, CAU, DUDA]) user(u)
    spread(POST, BIA, NOW - 28 * HR, DF)
    spread(POST, CAU, NOW - 27 * HR, BA)
    spread(POST, DUDA, NOW - 26 * HR, PE)
    const reach = await loadPostReach(POST)
    const own = await loadOwnStats(ANA)
    expect(reach.people).toBe(3)
    expect(own.spreaders).toBe(3)
    expect(own.cities).toBe(reach.cities)
    const s16 = await loadStats16e(ANA, NOW)
    expect(s16.weekly.at(-1)).toBe(3)
    expect((await loadOtherStats(ANA, BIA)).reached).toBe(1)
  })

  it('cidades nunca aparecem sem alguém que conte; post sem ninguém não traz a origem', async () => {
    post(POST, ANA, NOW - 29 * HR, SP)
    post(POST2, ANA, NOW - 20 * HR, PE) // ninguém espalhou: a origem dele não soma
    user(BIA)
    spread(POST, BIA, NOW - 28 * HR, DF)
    const own = await loadOwnStats(ANA)
    expect(own.spreaders).toBe(1)
    // São Paulo (origem) + Distrito Federal — Pernambuco não entra.
    expect(own.cities).toBe((await loadPostReach(POST)).cities)
    expect(own.cities).toBe(2)
  })

  it('bloqueada sai do Perfil (e de "posts seus que ela espalhou")', async () => {
    post(POST, ANA, NOW - 29 * HR, SP)
    user(BIA)
    spread(POST, BIA, NOW - 28 * HR, DF)
    H.conn.prepare(`INSERT INTO blocked (npub, blocked_at) VALUES (?, ?)`).run(BIA, Date.now())
    expect((await loadOwnStats(ANA)).spreaders).toBe(0)
    expect((await loadOtherStats(BIA, ANA)).spreadMine).toBe(0)
  })

  it('Estatísticas usam a 1ª chegada (hora): Drift repetido não volta a contar nesta semana', async () => {
    post(POST, ANA, NOW - 200 * 24 * HR, SP)
    user(BIA)
    spread(POST, BIA, NOW - HR, DF)
    // 1ª chegada há 150 dias (fora das 12 semanas); a linha guarda o Drift mais recente.
    H.conn.prepare(`UPDATE spreads SET first_at = ?, first_location = ? WHERE spreader_pub = ?`).run(NOW - 150 * 24 * HR, BA, BIA)
    const s16 = await loadStats16e(ANA, NOW)
    expect(s16.weekly.reduce((a, b) => a + b, 0)).toBe(0)
    expect(s16.spreaders).toBe(1)
  })
})

// ─── B2 ──────────────────────────────────────────────────────────────

describe('B2 · Drift seguido de Sink da mesma pessoa', () => {
  beforeEach(() => {
    post(POST, ANA, NOW - 29 * HR, SP)
    user(BIA)
    spread(POST, BIA, NOW - 28 * HR, DF)
  })

  it('prova: só o Drift — conta no cabeçalho, nas Estatísticas e em "posts seus que ela espalhou"', async () => {
    expect((await loadOwnStats(ANA)).spreaders).toBe(1)
    expect((await loadStats16e(ANA, NOW)).weekly.at(-1)).toBe(1)
    expect((await loadOtherStats(BIA, ANA)).spreadMine).toBe(1)
  })

  it('Sink depois do Drift: some do Perfil inteiro, como do card', async () => {
    bury(POST, BIA, NOW - HR)
    expect((await loadPostReach(POST)).people).toBe(0)
    expect(await loadOwnStats(ANA)).toEqual({ posts: 1, spreaders: 0, cities: 0 })
    const s16 = await loadStats16e(ANA, NOW)
    expect(s16.spreaders).toBe(0)
    expect(s16.weekly.reduce((a, b) => a + b, 0)).toBe(0)
    expect((await loadOtherStats(ANA, BIA)).reached).toBe(0)
    expect((await loadOtherStats(BIA, ANA)).spreadMine).toBe(0)
  })

  it('contraprova: Sink ANTES do Drift não tira ninguém', async () => {
    bury(POST, BIA, NOW - 28.5 * HR)
    expect((await loadOwnStats(ANA)).spreaders).toBe(1)
    expect((await loadOtherStats(BIA, ANA)).spreadMine).toBe(1)
  })
})

// ─── B6 ──────────────────────────────────────────────────────────────

function lonelyPath(ageH: number, talkAfterH?: number): PostPath {
  return derivePostPath({
    post: { id: POST, authorPub: ANA, createdAt: NOW - ageH * HR, location: { lat: -23.55, lng: -46.63 } },
    spreads: [],
    comments: talkAfterH === undefined ? [] : [{ pub: BIA, createdAt: NOW - ageH * HR + talkAfterH * HR }],
  })
}

describe('B6 · escala de tempo sem ninguém espalhando', () => {
  it('post de 29 h sem ninguém: escala de 29 h, não 1 minuto', () => {
    const path = lonelyPath(29)
    expect(path.durationSec).toBe(0)
    expect(pathSpanSec(path, NOW)).toBe(29 * HR)
    expect(ringsScaleSec(path, NOW)).toBe(29 * HR)
    expect(axisLabels(ringsScaleSec(path, NOW))).toEqual(['0 h', '29 h'])
    expect(ringsAriaLabel(path, NOW)).toBe('Anéis do caminho: ninguém espalhou ainda; publicado há 29 horas.')
    expect(ringsAriaLabel(path, NOW)).not.toMatch(/1 minuto/)
  })

  it('Anéis: barra "Tempo desde a publicação" vai de 0 h a 29 h', () => {
    const { container } = render(createElement(PathBody, { path: lonelyPath(29), text: 'oi', nameOf: (p: string) => p, tab: 'rings', onTab: () => {} }))
    const spans = [...container.querySelectorAll('span.font-mono')].map((s) => s.textContent)
    expect(spans).toContain('0 h')
    expect(spans).toContain('29 h')
    expect(container.textContent).not.toMatch(/1 min/)
    expect(container.querySelector('[data-testid="path-rings"]')!.getAttribute('aria-label')).not.toMatch(/0 pessoas espalharam/)
  })

  it('Mapa › Este post: linha do tempo e lista dizem 29 horas, não "1 hora"', () => {
    const path = lonelyPath(29)
    const model = postMapModel(path, NOW)
    expect(model.endAt - model.startAt).toBe(29 * HR)
    expect(dayTime(model.endAt, NOW)).toMatch(/^hoje /)
    const { container } = render(createElement(MapList, { mode: 'post', model, path }))
    expect(container.textContent).toMatch(/29 horas/)
    expect(container.textContent).not.toMatch(/\b1 hora\b/)
  })

  it('contraprova: com gente espalhando, a escala continua até o último acontecimento (não até agora)', () => {
    const path = derivePostPath({
      post: { id: POST, authorPub: ANA, createdAt: NOW - 29 * HR, location: null },
      spreads: [{ pub: BIA, createdAt: NOW - 20 * HR, location: null }],
    })
    expect(path.durationSec).toBe(9 * HR)
    expect(pathSpanSec(path, NOW)).toBe(9 * HR)
    expect(postMapModel(path, NOW).endAt).toBe(NOW - 20 * HR)
    expect(ringsAriaLabel(path, NOW)).toBe('Anéis do caminho: 1 pessoa espalhou em 9 horas.')
  })
})

// ─── B7a ─────────────────────────────────────────────────────────────

describe('B7a · Anéis desenham quem só conversou (ponto vazado)', () => {
  it('sem ninguém espalhando, quem comentou 5 h depois aparece vazado', () => {
    const path = lonelyPath(29, 5)
    expect(path.people.map((p) => p.role)).toEqual(['origin', 'talk'])
    const T = ringsScaleSec(path, NOW)
    const { container } = render(createElement(PathRings, { path, cursorSec: T, nowSec: NOW }))
    const talk = container.querySelectorAll('circle[data-role="talk"]')
    expect(talk.length).toBe(1)
    expect(talk[0]!.getAttribute('fill')).toBe('var(--drift-surface)')
  })

  it('quem comentou depois do último Drift também entra na escala e é desenhado', () => {
    const path = derivePostPath({
      post: { id: POST, authorPub: ANA, createdAt: NOW - 29 * HR, location: null },
      spreads: [{ pub: BIA, createdAt: NOW - 28 * HR, location: null }],
      comments: [{ pub: CAU, createdAt: NOW - 2 * HR }],
    })
    const T = ringsScaleSec(path, NOW)
    expect(T).toBe(27 * HR)
    const { container } = render(createElement(PathRings, { path, cursorSec: T, nowSec: NOW }))
    expect(container.querySelectorAll('circle[data-role="talk"]').length).toBe(1)
    expect(container.querySelectorAll('[data-role="spread"]').length).toBe(1)
  })

  it('contraprova: com a barra no começo, quem conversou depois ainda não aparece', () => {
    const path = lonelyPath(29, 5)
    const { container } = render(createElement(PathRings, { path, cursorSec: 0, nowSec: NOW }))
    expect(container.querySelectorAll('circle[data-role="talk"]').length).toBe(0)
  })
})

// ─── B7b ─────────────────────────────────────────────────────────────

describe('B7b · linha do tempo com dia quando não é hoje', () => {
  const at = (y: number, mo: number, d: number, h: number, mi: number) => Math.floor(new Date(y, mo, d, h, mi).getTime() / 1000)
  const now = at(2026, 11, 11, 10, 0)

  it('dayParts: hoje sem dia; ontem, dia da semana, data e ano', () => {
    expect(dayParts(at(2026, 11, 11, 2, 7), now)).toEqual({ day: null, time: '02:07' })
    expect(dayParts(at(2026, 11, 10, 21, 24), now)).toEqual({ day: 'ontem', time: '21:24' })
    expect(dayParts(at(2026, 11, 8, 9, 0), now)).toEqual({ day: 'ter', time: '09:00' })
    expect(dayParts(at(2026, 11, 1, 9, 0), now)).toEqual({ day: '1 dez', time: '09:00' })
    expect(dayParts(at(2025, 11, 10, 9, 0), now)).toEqual({ day: '10 dez 2025', time: '09:00' })
    // dayTime continua igual (extremos do Mapa).
    expect(dayTime(at(2026, 11, 10, 21, 24), now)).toBe('ontem 21:24')
    expect(dayTime(at(2026, 11, 1, 9, 0), now)).toBe('1 dez, 09:00')
  })

  it('"21:24 publicou" de ontem mostra "ontem"; "02:07" de hoje fica só com a hora', () => {
    const path = derivePostPath({
      post: { id: POST, authorPub: ANA, createdAt: at(2026, 11, 10, 21, 24), location: null },
      spreads: [{ pub: BIA, createdAt: at(2026, 11, 11, 2, 7), location: null }],
    })
    const { container } = render(createElement(PathTimeline, { path, nameOf: (p: string) => (p === ANA ? 'Ana' : 'Bia'), nowSec: now }))
    const stamps = [...container.querySelectorAll('[data-testid="path-time"]')].map((s) => s.textContent)
    expect(stamps).toEqual(['ontem21:24', '02:07'])
  })

  it('contraprova: tudo de hoje — coluna estreita, sem dia', () => {
    const path = derivePostPath({
      post: { id: POST, authorPub: ANA, createdAt: at(2026, 11, 11, 1, 0), location: null },
      spreads: [{ pub: BIA, createdAt: at(2026, 11, 11, 2, 7), location: null }],
    })
    const { container } = render(createElement(PathTimeline, { path, nameOf: (p: string) => p, nowSec: now }))
    const stamps = [...container.querySelectorAll('[data-testid="path-time"]')].map((s) => s.textContent)
    expect(stamps).toEqual(['01:00', '02:07'])
    expect(container.querySelector('li')!.className).toContain('grid-cols-[44px_22px_1fr]')
  })
})
