/**
 * Rodada 2 · F4 · item 5 — o alcance tem UMA regra só.
 *
 * Regra (decisão da sessão principal): cidades = lugares distintos exibidos
 * (k-anonimato K = 3) entre a ORIGEM e quem espalhou, mostrado só quando há
 * ao menos 1 pessoa que espalhou. Pessoas = quem espalhou (sem o autor).
 *
 * Prova: o card (loadPostReach), a frase do Caminho (pathHeadline), a
 * Atividade (cartão "Seu post pegou") e o Perfil (miniatura e total) dão o
 * MESMO número para o mesmo post.
 * Contraprova: 0 espalhadores → 0 cidades em todas; com menos de 3 pessoas
 * numa cidade, todas as telas mostram o mesmo estado; nenhuma consulta lê
 * `json_extract(location, '$.city')` (o app grava city vazia).
 *
 * Banco: SQLite real em memória (node:sqlite) com o schema do app.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const H = vi.hoisted(() => ({
  conn: null as null | {
    prepare: (sql: string) => { all: (...p: unknown[]) => unknown[]; get: (...p: unknown[]) => unknown; run: (...p: unknown[]) => unknown }
    exec: (sql: string) => void
  },
}))

vi.mock('../src/lib/db', () => {
  const norm = (p?: unknown[]) => (p ?? []).map((v) => (v === undefined ? null : v))
  const c = () => H.conn!
  return {
    db: {
      exec: async (sql: string, params?: unknown[]) => c().prepare(sql).all(...norm(params)),
      get: async (sql: string, params?: unknown[]) => c().prepare(sql).get(...norm(params)) ?? undefined,
      run: async (sql: string, params?: unknown[]) => { c().prepare(sql).run(...norm(params)) },
      batch: async (ops: Array<{ sql: string; params?: unknown[] }>) => { for (const o of ops) c().prepare(o.sql).run(...norm(o.params)) },
    },
  }
})

import * as reachMod from '../src/lib/post-reach'
import { loadPostReach } from '../src/lib/post-reach'
import { derivePostPath, pathHeadline } from '../src/lib/post-path'
import { deriveActivity } from '../src/lib/activity'
import { loadActivityEvents, loadAreaSpreads, loadPostPath } from '../src/components/Map/loaders'
import { loadAuthorPosts, loadOwnStats } from '../src/components/Profile/profile-data'

const SCHEMA = readFileSync(join(__dirname, '..', 'src/lib/schema.sql'), 'utf8')
const T0 = 1_700_000_000
const HR = 3600
const pk = (t: string) => t.padEnd(64, '0')
const ANA = pk('a0')
const POST = pk('9a')
const P = {
  belem: { lat: -1.4, lng: -48.5 },
  salvador: { lat: -12.9, lng: -38.5 },
  recife: { lat: -8.1, lng: -34.9 },
}
// Como o app grava (geolocation.ts): city e country vazios.
const loc = (p: { lat: number; lng: number }) => JSON.stringify({ lat: p.lat, lng: p.lng, city: '', country: '' })

async function openDb() {
  const { DatabaseSync } = await import('node:sqlite')
  H.conn = new DatabaseSync(':memory:') as never
  H.conn!.exec(SCHEMA)
}
function insertPost(id: string, author: string, at: number, where: { lat: number; lng: number } | null) {
  H.conn!.prepare(`INSERT INTO posts (id, author_pub, content, created_at, location, spreads) VALUES (?, ?, ?, ?, ?, 0)`)
    .run(id, author, JSON.stringify({ subposts: [{ id: 's0', order: 0, type: 'text', text: 'oi', imageUrl: null }] }), at, where ? loc(where) : null)
}
let seq = 0
/** Quem espalha aqui tem DRIFT que conta (peso 40 = 40 semanas de âncora): QA RS-02. */
function insertSpread(postId: string, who: string, at: number, where: { lat: number; lng: number } | null, weight = 40) {
  H.conn!.prepare(`INSERT OR IGNORE INTO users (npub, created_at, weight, engagement) VALUES (?, 0, ?, 0)`).run(who, weight)
  H.conn!.prepare(`INSERT INTO spreads (post_id, spreader_pub, created_at, location, event_id) VALUES (?, ?, ?, ?, ?)`)
    .run(postId, who, at, where ? loc(where) : null, `ev${++seq}`)
  H.conn!.prepare(`UPDATE posts SET spreads = spreads + 1 WHERE id = ?`).run(postId)
}

/** Número de cidades como cada tela mostra. */
async function citiesEverywhere() {
  const loaded = (await loadPostPath(POST))!
  const path = derivePostPath(loaded.input)
  const headline = pathHeadline(path)
  const m = /em (\d+) cidades?/.exec(headline)
  const feed = deriveActivity(ANA, await loadActivityEvents(ANA))
  const heroPath = feed.hero?.path ?? null
  const tiles = await loadAuthorPosts(ANA)
  const own = await loadOwnStats(ANA)
  return {
    card: (await loadPostReach(POST)).cities,
    path: m ? Number(m[1]) : 0,
    activity: heroPath ? reachMod.reachFromPath(heroPath).cities : null,
    profileTile: tiles.find((t) => t.id === POST)!.cities,
    profileTotal: own.cities,
  }
}

describe('r2 · alcance — prova (uma regra só)', () => {
  beforeEach(async () => {
    await openDb()
    insertPost(POST, ANA, T0, P.belem)
    // 2 em Salvador (sobe para Bahia), 1 em Recife (sobe para Pernambuco).
    insertSpread(POST, pk('s1'), T0 + HR, P.salvador)
    insertSpread(POST, pk('s2'), T0 + 2 * HR, P.salvador)
    insertSpread(POST, pk('r1'), T0 + 3 * HR, P.recife)
  })

  it('reachFromPath existe e segue a regra (origem + quem espalhou, k-anônimo)', async () => {
    expect(typeof reachMod.reachFromPath).toBe('function')
    const path = derivePostPath((await loadPostPath(POST))!.input)
    // Pará (origem) + Bahia + Pernambuco
    expect(reachMod.reachFromPath(path)).toEqual({ people: 3, cities: 3 })
  })

  it('card, Caminho, Atividade e Perfil mostram o mesmo número de cidades', async () => {
    const n = await citiesEverywhere()
    expect(n).toEqual({ card: 3, path: 3, activity: 3, profileTile: 3, profileTotal: 3 })
  })

  it('e o mesmo número de pessoas', async () => {
    const reach = await loadPostReach(POST)
    const path = derivePostPath((await loadPostPath(POST))!.input)
    const tiles = await loadAuthorPosts(ANA)
    const own = await loadOwnStats(ANA)
    expect(reach.people).toBe(3)
    expect(path.spreaderCount).toBe(3)
    expect(pathHeadline(path)).toMatch(/^3 pessoas espalharam/)
    expect(tiles[0]!.spreads).toBe(3)
    expect(own.spreaders).toBe(3)
  })
})

describe('r2 · alcance — contraprova', () => {
  beforeEach(openDb)

  it('QA RS-02: quem espalha sem peso (conta nova, fazenda) não entra no "N espalharam" do card nem do Perfil', async () => {
    insertPost(POST, ANA, T0, P.belem)
    insertSpread(POST, pk('s1'), T0 + HR, P.salvador)
    for (let i = 0; i < 50; i++) insertSpread(POST, pk(`f${i}x`), T0 + 2 * HR, P.recife, 0)
    // conta de 3 semanas (peso 3): ainda abaixo do mínimo de voto (4)
    insertSpread(POST, pk('quase'), T0 + 3 * HR, P.recife, 3)
    expect(await loadPostReach(POST)).toEqual({ people: 1, cities: 2 })
    expect((await loadAuthorPosts(ANA))[0]!.spreads).toBe(1)
  })

  it('0 espalhadores → 0 cidades em todas as telas (a origem sozinha não conta)', async () => {
    insertPost(POST, ANA, T0, P.belem)
    const reach = await loadPostReach(POST)
    expect(reach).toEqual({ people: 0, cities: 0 })
    const path = derivePostPath((await loadPostPath(POST))!.input)
    expect(reachMod.reachFromPath(path)).toEqual({ people: 0, cities: 0 })
    expect(pathHeadline(path)).toBe('Ninguém espalhou ainda.')
    expect((await loadAuthorPosts(ANA))[0]!.cities).toBe(0)
    expect((await loadOwnStats(ANA)).cities).toBe(0)
  })

  it('o autor espalhando o próprio post não conta como pessoa nem cria cidade', async () => {
    insertPost(POST, ANA, T0, P.belem)
    insertSpread(POST, ANA, T0 + HR, P.recife)
    expect(await loadPostReach(POST)).toEqual({ people: 0, cities: 0 })
    expect((await loadOwnStats(ANA)).cities).toBe(0)
  })

  it('com menos de 3 pessoas na cidade, todas as telas mostram o mesmo estado', async () => {
    insertPost(POST, ANA, T0, P.belem)
    insertSpread(POST, pk('s1'), T0 + HR, P.salvador)
    const path = derivePostPath((await loadPostPath(POST))!.input)
    const pathLabel = path.people.find((p) => p.pub === pk('s1'))!.place!.label
    const feed = deriveActivity(ANA, await loadActivityEvents(ANA))
    const item = feed.items.find((i) => i.type === 'spread')
    expect(pathLabel).toBe('Bahia')
    expect(item && item.type === 'spread' ? item.place?.label : null).toBe('Bahia')
    expect(path.places.map((p) => p.place.label)).toEqual(['Pará', 'Bahia'])
    const reach = await loadPostReach(POST)
    expect(reach.cities).toBe(2)
    expect((await loadAuthorPosts(ANA))[0]!.cities).toBe(2)
    expect((await loadOwnStats(ANA)).cities).toBe(2)
  })

  it('nenhuma consulta lê json_extract(location, \'$.city\') (o app grava city vazia)', () => {
    const files: string[] = []
    const walk = (d: string) => {
      for (const f of readdirSync(d)) {
        const p = join(d, f)
        if (statSync(p).isDirectory()) walk(p)
        else if (/\.(ts|tsx)$/.test(f)) files.push(p)
      }
    }
    walk(join(__dirname, '..', 'src'))
    const hits = files.filter((f) => /json_extract\([^)]*'\$\.city'\)/.test(readFileSync(f, 'utf8')))
    expect(hits.map((f) => f.slice(f.indexOf('src')))).toEqual([])
  })
})

describe('r3 · RS-02 também no Caminho e no Mapa', () => {
  beforeEach(async () => {
    await openDb()
    insertPost(POST, ANA, T0, P.belem)
    // 1 pessoa com Drift que vale + 5 contas de fazenda (peso 0).
    insertSpread(POST, pk('s1'), T0 + HR, P.salvador)
    for (let i = 0; i < 5; i++) insertSpread(POST, pk(`f${i}`), T0 + 2 * HR + i, P.recife, 0)
  })

  it('prova: a fazenda não entra no card nem no Caminho; no Mapa só em linha clara', async () => {
    expect((await loadPostReach(POST)).people).toBe(1)
    const path = derivePostPath((await loadPostPath(POST))!.input)
    expect(path.spreaderCount).toBe(1)
    // Exercício 2026-12-11 (de-para aprovado): o Mapa desenha a fazenda,
    // marcada como conta nova (linha clara), sem entrar em número nenhum.
    const mesh = await loadAreaSpreads(T0 - 1)
    expect(mesh.filter((m) => m.counts).map((m) => m.spreaderPub)).toEqual([pk('s1')])
    expect(mesh.filter((m) => !m.counts)).toHaveLength(5)
  })

  it('contraprova: com peso real, as mesmas contas entram nos três', async () => {
    H.conn!.prepare(`UPDATE users SET weight = 40 WHERE npub LIKE ?`).run('f%')
    expect((await loadPostReach(POST)).people).toBe(6)
    expect(derivePostPath((await loadPostPath(POST))!.input).spreaderCount).toBe(6)
    expect((await loadAreaSpreads(T0 - 1)).length).toBe(6)
  })
})
