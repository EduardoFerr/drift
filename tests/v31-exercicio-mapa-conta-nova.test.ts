// @vitest-environment jsdom
/**
 * Exercício em produção (2026-12-11), de-para aprovado: o Mapa desenha TODO
 * Drift mantido — conta nova em linha clara (fina, sem brilho, 35%) — e os
 * números continuam só com quem conta (peso 4 e 2 semanas). Bloqueio e Sink
 * depois do Drift seguem fora. Conta nova não entra no K do k-anonimato.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { render } from '@testing-library/react'
import { createElement } from 'react'

const H = vi.hoisted(() => ({ conn: null as any }))
vi.mock('../src/lib/db', () => {
  const norm = (p?: unknown[]) => (p ?? []).map((v) => (v === undefined ? null : v))
  return {
    db: {
      exec: async (sql: string, params?: unknown[]) => H.conn.prepare(sql).all(...norm(params)),
      get: async (sql: string, params?: unknown[]) => H.conn.prepare(sql).get(...norm(params)) ?? undefined,
      run: async (sql: string, params?: unknown[]) => { H.conn.prepare(sql).run(...norm(params)) },
      batch: async (ops: Array<{ sql: string; params?: unknown[] }>) => {
        for (const o of ops) H.conn.prepare(o.sql).run(...norm(o.params))
      },
    },
  }
})

import { loadAreaSpreads, loadPostPath } from '../src/components/Map/loaders'
import { derivePostPath } from '../src/lib/post-path'
import { deriveAreaMap, postMapModel, type AreaPostInput, type AreaSpreadInput } from '../src/lib/map-view'
import { loadPostReach, __clearReachCache } from '../src/lib/post-reach'
import { arcColor, FAINT_ALPHA, mapPalette } from '../src/lib/map-color'
import { CityMap } from '../src/components/Map/CityMap'
import { FAINT_NOTE } from '../src/components/Map/MapScreen'

const SCHEMA = readFileSync('src/lib/schema.sql', 'utf8')
const NOW = Math.floor(Date.now() / 1000)
const pk = (t: string) => t.padEnd(64, '0')
const ANA = pk('a0'), VELHA = pk('b0'), NOVA1 = pk('c0'), NOVA2 = pk('d0'), NOVA3 = pk('e0')
const POST = pk('1a')
const loc = (lat: number, lng: number) => JSON.stringify({ lat, lng })
const SP = loc(-23.55, -46.63), RJ = loc(-22.91, -43.17), DF = loc(-15.79, -47.88)

function user(npub: string, weight: number) {
  H.conn.prepare(`INSERT INTO users (npub, created_at, weight, engagement) VALUES (?, 0, ?, 0)`).run(npub, weight)
}
function spread(who: string, at: number, l: string | null) {
  H.conn.prepare(`INSERT INTO spreads (post_id, spreader_pub, created_at, location, event_id) VALUES (?, ?, ?, ?, ?)`)
    .run(POST, who, at, l, `ev-${who.slice(0, 2)}`)
}

beforeEach(async () => {
  // jsdom: o Vite não empacota `node:sqlite` (falha no Node 22 do CI);
  // o módulo embutido vem direto do Node.
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite')
  H.conn = new DatabaseSync(':memory:')
  H.conn.exec(SCHEMA)
  __clearReachCache()
  user(ANA, 10); user(VELHA, 10); user(NOVA1, 0); user(NOVA2, 0); user(NOVA3, 0)
  H.conn
    .prepare(`INSERT INTO posts (id, author_pub, content, created_at, location, score, raw_event) VALUES (?, ?, ?, ?, ?, 1, '{}')`)
    .run(POST, ANA, JSON.stringify({ subposts: [{ id: 's0', order: 0, type: 'text', text: 'oi', imageUrl: null }] }), NOW - 3600, SP)
  spread(VELHA, NOW - 3000, RJ)
  spread(NOVA1, NOW - 2400, DF)
})

describe('Mapa › Global: conta nova entra no desenho, marcada', () => {
  it('prova: o Drift de conta nova vem com counts=false; o de conta antiga com true', async () => {
    const rows = await loadAreaSpreads(NOW - 86400)
    const by = new Map(rows.map((r) => [r.spreaderPub, r.counts]))
    expect(by.get(VELHA)).toBe(true)
    expect(by.get(NOVA1)).toBe(false)
  })
  it('contra-prova: bloqueada e Sink depois do Drift continuam fora, mesmo de conta nova', async () => {
    H.conn.prepare(`INSERT INTO blocked (npub, blocked_at) VALUES (?, 0)`).run(NOVA1)
    spread(NOVA2, NOW - 2000, DF)
    H.conn.prepare(`INSERT INTO buries (post_id, burier_pub, created_at, event_id) VALUES (?, ?, ?, ?)`).run(POST, NOVA2, NOW - 100, 'b')
    const pubs = (await loadAreaSpreads(NOW - 86400)).map((r) => r.spreaderPub)
    expect(pubs).toEqual([VELHA])
  })
  it('números não mudam: o alcance segue só com quem conta', async () => {
    expect((await loadPostReach(POST)).people).toBe(1)
  })
  it('a linha só de conta nova sai clara; a de conta antiga, normal', async () => {
    const posts: AreaPostInput[] = [{ id: POST, authorPub: ANA, createdAt: NOW - 3600, location: { lat: -23.55, lng: -46.63 } }]
    const model = deriveAreaMap(posts, NOW, 86400, await loadAreaSpreads(NOW - 86400))
    expect(model.arcs).toHaveLength(2)
    expect(model.arcs.find((a) => a.to.label.includes('Rio'))?.faint).toBeUndefined()
    expect(model.arcs.find((a) => a.to.label.includes('Distrito'))?.faint).toBe(true)
  })
  it('trecho com Drift de conta antiga e nova sai normal (não clareia quem conta)', () => {
    const posts: AreaPostInput[] = [{ id: 'p', authorPub: ANA, createdAt: NOW - 3600, location: { lat: -23.55, lng: -46.63 } }]
    const mk = (pub: string, counts: boolean): AreaSpreadInput => ({
      postId: 'p', authorPub: ANA, from: { lat: -23.55, lng: -46.63 }, spreaderPub: pub, to: { lat: -22.91, lng: -43.17 }, createdAt: NOW - 1000, counts,
    })
    const model = deriveAreaMap(posts, NOW, 86400, [mk(NOVA1, false), mk(VELHA, true)])
    const toRio = model.arcs.filter((a) => a.to.label.includes('Rio'))
    expect(toRio.every((a) => !a.faint)).toBe(true)
  })
  it('k-anonimato: 3 contas novas na cidade não destravam o nome da cidade', () => {
    const rio = { lat: -22.91, lng: -43.17 }
    const posts: AreaPostInput[] = [{ id: 'p', authorPub: ANA, createdAt: NOW - 3600, location: { lat: -23.55, lng: -46.63 } }]
    const spreads: AreaSpreadInput[] = [NOVA1, NOVA2, NOVA3].map((pub, i) => ({
      postId: 'p', authorPub: ANA, from: { lat: -23.55, lng: -46.63 }, spreaderPub: pub, to: rio, createdAt: NOW - 1000 + i, counts: false,
    }))
    const fakes = deriveAreaMap(posts, NOW, 86400, spreads)
    expect(fakes.arcs[0]!.to.level).toBe('region')
    const real = deriveAreaMap(posts, NOW, 86400, spreads.map((s) => ({ ...s, counts: true })))
    expect(real.arcs[0]!.to.level).toBe('city')
  })
})

describe('Mapa › Este post: conta nova só no desenho', () => {
  it('loadPostPath separa quem conta (números) de conta nova (só desenho)', async () => {
    const loaded = (await loadPostPath(POST))!
    expect(loaded.input.spreads.map((s) => s.pub)).toEqual([VELHA])
    expect(loaded.newSpreads.map((s) => s.pub)).toEqual([NOVA1])
  })
  it('postMapModel: arcos do desenho incluem a linha clara; pontos e números seguem quem conta', async () => {
    const loaded = (await loadPostPath(POST))!
    const path = derivePostPath(loaded.input)
    const draw = derivePostPath({ ...loaded.input, spreads: [...loaded.input.spreads, ...loaded.newSpreads.map((s) => ({ ...s, faint: true }))] })
    const model = postMapModel(path, NOW, draw)
    expect(path.spreaderCount).toBe(1)
    expect(model.points.map((p) => p.place.label).join()).not.toContain('Distrito')
    expect(model.arcs.filter((a) => a.faint)).toHaveLength(1)
    expect(model.arcs.filter((a) => !a.faint)).toHaveLength(1)
  })
  it('contra-prova: sem conta nova, o modelo é o de sempre', async () => {
    H.conn.prepare(`DELETE FROM spreads WHERE spreader_pub = ?`).run(NOVA1)
    const loaded = (await loadPostPath(POST))!
    expect(loaded.newSpreads).toEqual([])
    const model = postMapModel(derivePostPath(loaded.input), NOW)
    expect(model.arcs.some((a) => a.faint)).toBe(false)
  })
})

describe('Desenho', () => {
  it('cor: linha clara a 35% da normal', () => {
    const pal = mapPalette(false)
    const d = { draw: 1, recency: 1 }
    expect(arcColor(pal, { ...d, faint: true }, 'source')[3]).toBe(Math.round(arcColor(pal, d, 'source')[3] * FAINT_ALPHA))
  })
  it('desenho reserva: Global também desenha linhas, a clara com opacidade 0,35 e 1,5 px', () => {
    const posts: AreaPostInput[] = [{ id: 'p', authorPub: ANA, createdAt: NOW - 3600, location: { lat: -23.55, lng: -46.63 } }]
    const s = (pub: string, to: { lat: number; lng: number }, counts: boolean): AreaSpreadInput => ({
      postId: 'p', authorPub: ANA, from: { lat: -23.55, lng: -46.63 }, spreaderPub: pub, to, createdAt: NOW - 1000, counts,
    })
    const model = deriveAreaMap(posts, NOW, 86400, [s(VELHA, { lat: -22.91, lng: -43.17 }, true), s(NOVA1, { lat: -15.79, lng: -47.88 }, false)])
    const { container } = render(createElement(CityMap, { model, mode: 'global', cursor: 1, label: 'mapa' }))
    const arcs = container.querySelectorAll('path[data-arc]')
    expect(arcs).toHaveLength(2)
    const faint = container.querySelector('path[data-faint="true"]')!
    expect(faint.getAttribute('stroke-opacity')).toBe(String(FAINT_ALPHA))
    expect(faint.getAttribute('stroke-width')).toBe('1.5')
  })
  it('legenda da linha clara', () => {
    expect(FAINT_NOTE).toBe('Linha clara: conta nova, ainda não entra em “espalharam”.')
  })
})
