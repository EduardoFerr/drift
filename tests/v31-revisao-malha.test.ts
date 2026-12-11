/**
 * Revisão independente do PR #16 (2026-12-10): prova e contra-prova da malha
 * de espalhamento contra SQLite real (node:sqlite + schema.sql).
 *
 *  A2  bloqueio local e Sink depois do Drift saem do Caminho, do alcance,
 *      do Mapa e da Atividade (Sink antes do Drift não tira ninguém);
 *  A3  Drift repetido da mesma pessoa não muda o lugar dela na cadeia
 *      (a malha usa a 1ª chegada; o ranking segue com a mais recente);
 *  B1  a Atividade segue a regra única (conta nova fica de fora);
 *  B4  Drift com hora antes do post não gera tempo negativo;
 *  B5  data de outro ano mostra o ano;  B6  180° L e 180° O são uma célula.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'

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

import { loadPostPath, loadAreaSpreads, loadAreaPosts, loadActivityEvents } from '../src/components/Map/loaders'
import { derivePostPath } from '../src/lib/post-path'
import { loadPostReach, __clearReachCache } from '../src/lib/post-reach'
import { onNostrEvent, setWriteSink } from '../src/lib/events'
import { ringRadius } from '../src/components/Path/PathRings'
import { dayTime } from '../src/lib/map-view'
import { resolvePlace } from '../src/lib/map-places'
import type { SignedEvent } from '../src/types/nostr'

const SCHEMA = readFileSync(new URL('../src/lib/schema.sql', import.meta.url), 'utf8')
const NOW = Math.floor(Date.now() / 1000)
const pk = (t: string) => t.padEnd(64, '0')
const ANA = pk('a0'), BIA = pk('b0'), CAU = pk('c0'), DUDA = pk('d0'), NOVA = pk('e0')
const POST = pk('1a')
const loc = (lat: number, lng: number) => JSON.stringify({ lat, lng })
const SP = loc(-23.55, -46.63), RJ = loc(-22.91, -43.17), DF = loc(-15.79, -47.88), BA = loc(-12.97, -38.5)

function user(npub: string, weight = 10) {
  H.conn.prepare(`INSERT INTO users (npub, created_at, weight, engagement) VALUES (?, 0, ?, 0)`).run(npub, weight)
}
function spread(who: string, at: number, l: string | null) {
  H.conn
    .prepare(`INSERT INTO spreads (post_id, spreader_pub, created_at, location, event_id) VALUES (?, ?, ?, ?, ?)`)
    .run(POST, who, at, l, `ev-${who.slice(0, 2)}`)
}
function bury(who: string, at: number) {
  H.conn.prepare(`INSERT INTO buries (post_id, burier_pub, created_at, event_id) VALUES (?, ?, ?, ?)`).run(POST, who, at, `b-${who.slice(0, 2)}`)
}
const pubsIn = async () => {
  const path = derivePostPath((await loadPostPath(POST))!.input)
  return path.people.filter((p) => p.pub !== ANA).map((p) => p.pub)
}

beforeEach(async () => {
  const { DatabaseSync } = await import('node:sqlite')
  H.conn = new DatabaseSync(':memory:')
  H.conn.exec(SCHEMA)
  __clearReachCache()
  for (const u of [ANA, BIA, CAU, DUDA]) user(u)
  H.conn
    .prepare(`INSERT INTO posts (id, author_pub, content, created_at, location, score, raw_event) VALUES (?, ?, ?, ?, ?, 1, '{}')`)
    .run(POST, ANA, JSON.stringify({ subposts: [{ id: 's0', order: 0, type: 'text', text: 'oi', imageUrl: null }] }), NOW - 3600, SP)
  spread(BIA, NOW - 3000, RJ)
  spread(CAU, NOW - 2400, DF)
  spread(DUDA, NOW - 1800, BA)
})

afterEach(() => setWriteSink(null))

describe('A2 · Sink depois do Drift', () => {
  it('prova: sem Sink, as 3 pessoas contam em todo lugar', async () => {
    expect(await pubsIn()).toEqual([BIA, CAU, DUDA])
    expect((await loadPostReach(POST)).people).toBe(3)
    expect((await loadAreaSpreads(NOW - 86400)).map((s) => s.spreaderPub).sort()).toEqual([BIA, CAU, DUDA].sort())
  })
  it('contra-prova: Sink depois do Drift tira a pessoa do Caminho, do alcance e do Mapa', async () => {
    bury(DUDA, NOW - 600)
    expect(await pubsIn()).toEqual([BIA, CAU])
    expect((await loadPostReach(POST)).people).toBe(2)
    expect((await loadAreaSpreads(NOW - 86400)).some((s) => s.spreaderPub === DUDA)).toBe(false)
  })
  it('empate de hora: Sink vence (como no ranking)', async () => {
    bury(DUDA, NOW - 1800)
    expect(await pubsIn()).not.toContain(DUDA)
  })
  it('contra-prova: Sink ANTES do Drift não tira ninguém (a última ação é o Drift)', async () => {
    bury(DUDA, NOW - 3500)
    expect(await pubsIn()).toContain(DUDA)
  })
  it('Sink em outro post não interfere', async () => {
    H.conn.prepare(`INSERT INTO buries (post_id, burier_pub, created_at, event_id) VALUES (?, ?, ?, 'bx')`).run(pk('2b'), DUDA, NOW)
    expect(await pubsIn()).toContain(DUDA)
  })
})

describe('A2 · bloqueio local', () => {
  it('pessoa bloqueada sai do Caminho, do alcance e do Mapa; as outras ficam', async () => {
    H.conn.prepare(`INSERT INTO blocked (npub, blocked_at) VALUES (?, ?)`).run(CAU, Date.now())
    expect(await pubsIn()).toEqual([BIA, DUDA])
    expect((await loadPostReach(POST)).people).toBe(2)
    expect((await loadAreaSpreads(NOW - 86400)).some((s) => s.spreaderPub === CAU)).toBe(false)
  })
  it('post de autor bloqueado sai do Mapa Global e da malha', async () => {
    expect((await loadAreaPosts(NOW - 86400)).some((p) => p.authorPub === ANA)).toBe(true)
    H.conn.prepare(`INSERT INTO blocked (npub, blocked_at) VALUES (?, ?)`).run(ANA, Date.now())
    expect((await loadAreaPosts(NOW - 86400)).some((p) => p.authorPub === ANA)).toBe(false)
    expect(await loadAreaSpreads(NOW - 86400)).toEqual([])
  })
})

describe('B1 · Atividade segue a regra única', () => {
  it('conta nova, bloqueada e Sink depois do Drift não entram; quem vale entra', async () => {
    user(NOVA, 1)
    spread(NOVA, NOW - 100, SP)
    H.conn.prepare(`INSERT INTO blocked (npub, blocked_at) VALUES (?, ?)`).run(CAU, Date.now())
    bury(DUDA, NOW - 600)
    const spreaders = (await loadActivityEvents(ANA)).filter((e) => e.kind === 9079).map((e) => e.pubkey)
    expect(spreaders).toEqual([BIA])
  })
})

describe('A3 · Drift repetido usa a 1ª chegada (pipeline real)', () => {
  function sinkToSqlite() {
    setWriteSink((sql, params) => {
      H.conn.prepare(sql).run(...params.map((v) => (v === undefined ? null : v)))
    })
  }
  function spreadEvent(id: string, at: number, l: { lat: number; lng: number }): SignedEvent {
    return {
      id: id.padEnd(64, '0'),
      pubkey: BIA,
      created_at: at,
      kind: 9079,
      tags: [['e', POST], ['p', ANA], ['location', String(l.lat), String(l.lng), '', '']],
      content: '',
      sig: '0'.repeat(128),
    } as SignedEvent
  }
  const row = () =>
    H.conn.prepare(`SELECT created_at, first_at, location, first_location FROM spreads WHERE spreader_pub = ?`).get(BIA) as {
      created_at: number
      first_at: number | null
      location: string
      first_location: string | null
    }

  beforeEach(() => {
    H.conn.prepare(`DELETE FROM spreads WHERE spreader_pub = ?`).run(BIA)
    sinkToSqlite()
  })

  it('prova: o 2º Drift atualiza a ação líquida, mas a malha guarda o 1º', async () => {
    await onNostrEvent(spreadEvent('f1', NOW - 3000, { lat: -22.9, lng: -43.2 }), { skipVerify: true, deferSideEffects: true })
    await onNostrEvent(spreadEvent('f2', NOW - 500, { lat: -23.5, lng: -46.6 }), { skipVerify: true, deferSideEffects: true })
    const r = row()
    expect(r.created_at).toBe(NOW - 500)
    expect(r.first_at).toBe(NOW - 3000)
    expect(JSON.parse(r.first_location!).lat).toBeCloseTo(-22.9)
    // Bia continua a 1ª na cadeia, antes de Cau e Duda.
    expect(await pubsIn()).toEqual([BIA, CAU, DUDA])
  })
  it('contra-prova: Drift mais antigo que chega depois (fora de ordem) vira a 1ª chegada', async () => {
    await onNostrEvent(spreadEvent('f2', NOW - 500, { lat: -23.5, lng: -46.6 }), { skipVerify: true, deferSideEffects: true })
    await onNostrEvent(spreadEvent('f1', NOW - 3000, { lat: -22.9, lng: -43.2 }), { skipVerify: true, deferSideEffects: true })
    const r = row()
    expect(r.created_at).toBe(NOW - 500)
    expect(r.first_at).toBe(NOW - 3000)
    expect(JSON.parse(r.first_location!).lat).toBeCloseTo(-22.9)
  })
  it('linha antiga (sem first_at) parte do valor da própria linha', async () => {
    setWriteSink(null)
    spread(BIA, NOW - 3000, RJ)
    sinkToSqlite()
    await onNostrEvent(spreadEvent('f3', NOW - 400, { lat: -12.9, lng: -38.5 }), { skipVerify: true, deferSideEffects: true })
    const r = row()
    expect(r.first_at).toBe(NOW - 3000)
    expect(r.first_location).toBe(RJ)
    expect(r.created_at).toBe(NOW - 400)
  })
})

describe('B4 · Drift antes do post', () => {
  it('não gera tempo negativo nem duração zero falsa', () => {
    const p = derivePostPath({
      post: { id: POST, authorPub: ANA, createdAt: 1000, location: { lat: -23.55, lng: -46.63 } },
      spreads: [
        { pub: BIA, createdAt: 400, location: { lat: -22.91, lng: -43.17 } },
        { pub: CAU, createdAt: 1600, location: null },
      ],
      comments: [],
      follows: [],
    })
    expect(p.edges.every((e) => e.at >= p.startAt)).toBe(true)
    expect(p.durationSec).toBe(600)
    expect(ringRadius(-3600, 600)).toBe(0)
  })
})

describe('B5/B6 · datas e linha de data', () => {
  it('outro ano mostra o ano; o mesmo ano não', () => {
    const now = Math.floor(new Date(2027, 0, 1, 12).getTime() / 1000)
    expect(dayTime(Math.floor(new Date(2025, 11, 10, 14, 30).getTime() / 1000), now)).toBe('10 dez 2025, 14:30')
    expect(dayTime(Math.floor(new Date(2026, 11, 31, 23, 50).getTime() / 1000), now)).toBe('ontem 23:50')
    const sameYear = Math.floor(new Date(2027, 5, 1, 12).getTime() / 1000)
    expect(dayTime(Math.floor(new Date(2027, 1, 10, 8, 5).getTime() / 1000), sameYear)).toBe('10 fev, 08:05')
  })
  it('180° L e 180° O caem na mesma célula', () => {
    const a = resolvePlace({ lat: -36.9, lng: 179.9 })
    const b = resolvePlace({ lat: -36.9, lng: -179.9 })
    expect(a.region?.key).toBe(b.region?.key)
  })
})
