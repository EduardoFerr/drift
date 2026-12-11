/**
 * Rodada 2 · F4 · item 6 — "quem passou para quem" usa quem segue quem.
 *
 * Regra do pai de cada pessoa que espalhou:
 *   1º quem espalhou ANTES dela e que ela segue (o mais recente);
 *   2º a origem, se ela segue o autor;
 *   3º a regra antiga (lugar e hora).
 * Nunca alguém que espalhou depois.
 *
 * Prova: Ana publica; Caio (segue Ana) espalha; Duda (segue Caio) espalha
 * depois → pai de Duda = Caio, e Caio mostra "1 pessoa a partir de Caio"
 * no Caminho e na Atividade. Os laços vêm da tabela `follows` (loaders).
 * Contraprova: Duda espalhou antes de Caio → o pai não é Caio; sem laços,
 * o resultado é idêntico à regra antiga.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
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
      batch: async () => {},
    },
  }
})

import { derivePostPath, fromPersonText, pathTimelineRows, type PathInput } from '../src/lib/post-path'
import { activityDetail, deriveActivity } from '../src/lib/activity'
import { loadActivityEvents, loadFollowLinks, loadPostPath } from '../src/components/Map/loaders'
import { COMMENTS, ELISA, PLACES as P5, POST_ID as P5_ID, SPREADS, T0 as T5 } from './v31-leva-5-fixture'

const T0 = 1_700_000_000
const HR = 3600
const pk = (t: string) => t.padEnd(64, '0')
const ANA = pk('a0')
const CAIO = pk('ca')
const DUDA = pk('dd')
const POST = pk('9a')
const P = {
  belem: { lat: -1.4, lng: -48.5 },
  saoPaulo: { lat: -23.5, lng: -46.6 },
}
const NAMES: Record<string, string> = { [ANA]: 'Ana Lima', [CAIO]: 'Caio Prado', [DUDA]: 'Duda Melo' }
const nameOf = (p: string) => NAMES[p] ?? p

/**
 * Duda está em Belém, como Ana: pela regra antiga (lugar), o pai dela
 * seria a origem. Caio está em São Paulo.
 */
function input(dudaAt: number, follows?: PathInput['follows']): PathInput {
  return {
    post: { id: POST, authorPub: ANA, createdAt: T0, location: P.belem },
    spreads: [
      { pub: CAIO, createdAt: T0 + HR, location: P.saoPaulo },
      { pub: DUDA, createdAt: dudaAt, location: P.belem },
    ],
    follows,
  }
}
const LINKS: PathInput['follows'] = [[CAIO, ANA], [DUDA, CAIO]]

describe('r2 · atribuição — prova', () => {
  it('Duda segue Caio e espalhou depois dele → o pai de Duda é Caio', () => {
    const path = derivePostPath(input(T0 + 2 * HR, LINKS))
    const caio = path.people.findIndex((p) => p.pub === CAIO)
    const duda = path.people.find((p) => p.pub === DUDA)!
    expect(duda.parent).toBe(caio)
    expect(duda.generation).toBe(2)
    expect(path.people[caio]!.parent).toBe(0) // Caio segue Ana (origem)
    expect(path.people[caio]!.descendants).toBe(1)
    expect(fromPersonText(path.people[caio]!.descendants, 'Caio')).toBe('1 pessoa a partir de Caio')
    const row = pathTimelineRows(path, nameOf).find((r) => r.who === 'Caio Prado')!
    expect(row.detail).toBe('espalhou · 1 pessoa a partir de Caio')
  })

  it('entre vários que ela segue, vale o mais recente antes dela', () => {
    const BIA = pk('b1')
    const path = derivePostPath({
      post: { id: POST, authorPub: ANA, createdAt: T0, location: P.belem },
      spreads: [
        { pub: BIA, createdAt: T0 + HR, location: null },
        { pub: CAIO, createdAt: T0 + 2 * HR, location: null },
        { pub: DUDA, createdAt: T0 + 3 * HR, location: null },
      ],
      follows: [[DUDA, BIA], [DUDA, CAIO], [DUDA, ANA]],
    })
    const duda = path.people.find((p) => p.pub === DUDA)!
    expect(path.people[duda.parent!]!.pub).toBe(CAIO)
  })

  it('segue só o autor → vem direto da origem, mesmo com alguém mais perto no mapa', () => {
    const path = derivePostPath({
      post: { id: POST, authorPub: ANA, createdAt: T0, location: P.belem },
      spreads: [
        { pub: CAIO, createdAt: T0 + HR, location: P.saoPaulo },
        { pub: DUDA, createdAt: T0 + 2 * HR, location: { lat: -23.4, lng: -46.5 } },
      ],
      follows: [[DUDA, ANA]],
    })
    expect(path.people.find((p) => p.pub === DUDA)!.parent).toBe(0)
  })

  it('Atividade: "1 pessoa a partir de Caio" com os laços da tabela follows', async () => {
    const { DatabaseSync } = await import('node:sqlite')
    H.conn = new DatabaseSync(':memory:') as never
    H.conn!.exec(readFileSync(join(__dirname, '..', 'src/lib/schema.sql'), 'utf8'))
    const loc = (p: { lat: number; lng: number }) => JSON.stringify({ ...p, city: '', country: '' })
    H.conn!.prepare(`INSERT INTO posts (id, author_pub, content, created_at, location) VALUES (?, ?, '{}', ?, ?)`).run(POST, ANA, T0, loc(P.belem))
    H.conn!.prepare(`INSERT INTO spreads (post_id, spreader_pub, created_at, location, event_id) VALUES (?, ?, ?, ?, 'e1')`).run(POST, CAIO, T0 + HR, loc(P.saoPaulo))
    H.conn!.prepare(`INSERT INTO spreads (post_id, spreader_pub, created_at, location, event_id) VALUES (?, ?, ?, ?, 'e2')`).run(POST, DUDA, T0 + 2 * HR, loc(P.belem))
    // RS-02: quem espalha tem Drift que conta (peso 40 = 40 semanas de âncora).
    for (const who of [CAIO, DUDA]) H.conn!.prepare(`INSERT INTO users (npub, created_at, weight, engagement) VALUES (?, 0, 40, 0)`).run(who)
    for (const [a, b] of LINKS!) H.conn!.prepare(`INSERT INTO follows VALUES (?, ?, ?)`).run(a, b, T0 - 10)
    // Laço que não importa (ninguém do post): não pode atrapalhar.
    H.conn!.prepare(`INSERT INTO follows VALUES (?, ?, ?)`).run(DUDA, pk('zz'), T0 - 10)

    const loaded = (await loadPostPath(POST))!
    expect(loaded.input.follows).toEqual(expect.arrayContaining([[CAIO, ANA], [DUDA, CAIO]]))
    expect(loaded.input.follows).toHaveLength(2)
    const path = derivePostPath(loaded.input)
    expect(path.people.find((p) => p.pub === DUDA)!.parent).toBe(path.people.findIndex((p) => p.pub === CAIO))

    const events = await loadActivityEvents(ANA)
    const follows = await loadFollowLinks(events.filter((e) => e.kind === 9079).map((e) => e.pubkey).concat(ANA))
    const feed = deriveActivity(ANA, events, { follows })
    const caioItem = feed.items.find((i) => i.type === 'spread' && i.actor === CAIO)!
    expect(activityDetail(caioItem, nameOf)).toBe('1 pessoa a partir de Caio Prado') // nome inteiro (revisão do PR #17)
  })
})

describe('r2 · atribuição — contraprova', () => {
  it('Duda espalhou ANTES de Caio → o pai de Duda não é Caio', () => {
    const path = derivePostPath(input(T0 + 0.5 * HR, LINKS))
    const caio = path.people.findIndex((p) => p.pub === CAIO)
    const duda = path.people.find((p) => p.pub === DUDA)!
    expect(duda.parent).not.toBe(caio)
    expect(path.people[caio]!.descendants).toBe(0)
  })

  it('ninguém espalhou depois de virar pai: pai sempre chegou antes', () => {
    const path = derivePostPath(input(T0 + 2 * HR, [[CAIO, DUDA], [DUDA, CAIO]]))
    for (const p of path.people) {
      if (p.parent === null || p.role !== 'spread') continue
      expect(path.people[p.parent]!.at).toBeLessThanOrEqual(p.at)
    }
  })

  it('sem laços: idêntico à regra antiga (lugar e hora)', () => {
    const scenario = (follows?: PathInput['follows']) => derivePostPath({
      post: { id: P5_ID, authorPub: ELISA, createdAt: T5, location: P5.belem },
      spreads: SPREADS,
      comments: COMMENTS,
      follows,
    })
    const old = scenario(undefined)
    expect(scenario([])).toEqual(old)
    // Laços que não ligam ninguém do post também não mudam nada.
    expect(scenario([[pk('x1'), pk('x2')]])).toEqual(old)
    // Duda/Caio sem laço: pai pela regra antiga (Duda em Belém → origem).
    const path = derivePostPath(input(T0 + 2 * HR))
    expect(path.people.find((p) => p.pub === DUDA)!.parent).toBe(0)
  })
})
