/**
 * QA ALGORITMOS — aba Contágio (Docs/algoritmos.md §9, manifesto §24
 * emendado), com PROVA e CONTRAPROVA. Complementa tests/contagion.test.ts
 * com: (1) "só as entradas de quem lê" medido no pipeline com DOIS leitores
 * no mesmo banco e dados de terceiros; (2) cortados pesam como fracos em
 * escala; (3) fazenda/isca pelo caminho real; (4) moderação global vence a
 * aba; (5) volume.
 *
 * Pipeline: evento → onNostrEvent → SQLite real → contagion-data → SQL do
 * feed. Mockados: assinatura (eventos sintéticos) e a identidade atual.
 * Relatório: Docs/qa/qa-algoritmos.md
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const H = vi.hoisted(() => ({
  conn: null as null | {
    prepare: (sql: string) => {
      all: (...p: unknown[]) => unknown[]
      get: (...p: unknown[]) => unknown
      run: (...p: unknown[]) => unknown
    }
    exec: (sql: string) => void
  },
  viewer: '' as string,
}))

vi.mock('../src/lib/db', () => {
  const norm = (p?: unknown[]) =>
    (p ?? []).map((v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v))
  const c = () => H.conn!
  return {
    db: {
      exec: async (sql: string, params?: unknown[]) => c().prepare(sql).all(...norm(params)),
      get: async (sql: string, params?: unknown[]) => c().prepare(sql).get(...norm(params)) ?? undefined,
      run: async (sql: string, params?: unknown[]) => {
        c().prepare(sql).run(...norm(params))
      },
      batch: async (ops: Array<{ sql: string; params?: unknown[] }>) => {
        for (const o of ops) c().prepare(o.sql).run(...norm(o.params))
      },
    },
  }
})
vi.mock('../src/lib/verify', () => ({ verifyEventAsync: async () => true, verifyEvent: () => true }))
vi.mock('../src/lib/prefs', async (orig) => ({
  ...(await orig<object>()),
  getPrefs: () => ({ report_decay_enabled: false, auto_pin_enabled: false, network_mode: 'clearnet', ots_stamping_enabled: false }),
}))
vi.mock('../src/lib/transport/orchestrator', () => ({ orchestrator: { subscribe: () => () => {} } }))
vi.mock('../src/lib/transport/wss', () => ({ pool: { publish: async () => {} } }))
vi.mock('../src/lib/identity', async (orig) => ({
  ...(await orig<object>()),
  getCurrentNpub: async () => H.viewer,
}))

import { computeContagion, type ContagionAction, type ContagionInput } from '../src/lib/contagion'
import { recordReport, setNoBring } from '../src/lib/contagion-data'
import { onNostrEvent, recalcAllScores } from '../src/lib/events'
import { getContagionFeed, getGlobalFeed } from '../src/lib/feed'
import { useFollowsStore } from '../src/lib/follows'
import { __resetOrphansForTest } from '../src/lib/orphans'

const NOW = 1_790_000_000
const HOUR = 3600
const DAY = 86400

// ─── Núcleo puro ────────────────────────────────────────────────────
const base = (over: Partial<ContagionInput> = {}): ContagionInput => ({
  viewer: 'eu',
  nowSec: NOW,
  follows: new Set(),
  earned: new Map(),
  strikes: new Map(),
  actions: [],
  reports: [],
  posts: [],
  ...over,
})
const act = (actor: string, postId: string, kind: 'spread' | 'bury', createdAt = NOW - HOUR): ContagionAction => ({ postId, actor, kind, createdAt })

describe('QA-C (d) núcleo puro', () => {
  it('PROVA: fazenda de 10.000 contas que o leitor SEGUE (vínculo 0,5) — o post da fazenda soma no máximo 0,5 e não entra', () => {
    const farm = Array.from({ length: 10_000 }, (_, i) => `f${i}`)
    const v = computeContagion(
      base({
        follows: new Set(farm),
        posts: [{ id: 'isca', author: 'fazendeiro', createdAt: NOW - HOUR }],
        actions: farm.map((f) => act(f, 'isca', 'spread')),
      }),
    ).get('isca')!
    expect(v.score).toBe(5)
    expect(v.pass).toBe(false)
  })

  it('CONTRAPROVA: UM contato com vínculo conquistado (0,8) basta para o mesmo post entrar', () => {
    const v = computeContagion(
      base({
        follows: new Set(['ana']),
        earned: new Map([['ana', 1]]),
        posts: [{ id: 'p', author: 'x', createdAt: NOW - HOUR }],
        actions: [act('ana', 'p', 'spread')],
      }),
    ).get('p')!
    expect(v.pass).toBe(true)
    expect(v.viaAll).toEqual(['ana'])
  })

  it('PROVA: fazenda de 10.000 contas que o leitor NÃO segue pesa 0 (nem traz, nem vacina, nem põe em quarentena)', () => {
    const farm = Array.from({ length: 10_000 }, (_, i) => `f${i}`)
    const out = computeContagion(
      base({
        follows: new Set(['ana', 'bia']),
        earned: new Map([['ana', 1]]),
        posts: [
          { id: 'honesto', author: 'bia', createdAt: NOW - HOUR },
          { id: 'isca', author: 'fazendeiro', createdAt: NOW - HOUR },
        ],
        actions: [...farm.map((f) => act(f, 'isca', 'spread')), ...farm.map((f) => act(f, 'honesto', 'bury'))],
        reports: farm.map((f) => ({ postId: 'honesto', reporter: f, createdAt: NOW - HOUR })),
      }),
    )
    expect(out.get('isca')).toBeUndefined()
    expect(out.get('honesto')!.pass).toBe(true)
    expect(out.get('honesto')!.vaccine).toBe(0)
    expect(out.get('honesto')!.quarantine).toBe(0)
  })

  it('PROVA: 50 contatos FORTES (0,8) cortados com "não trazer mais" — SINK e denúncia deles somam no máximo 0,5; o post direto continua', () => {
    const cut = Array.from({ length: 50 }, (_, i) => `forte${i}`)
    const input = base({
      follows: new Set([...cut, 'autora']),
      earned: new Map(cut.map((c) => [c, 3])),
      posts: [{ id: 'p', author: 'autora', createdAt: NOW - HOUR }],
      actions: cut.map((c) => act(c, 'p', 'bury')),
      reports: cut.map((c) => ({ postId: 'p', reporter: c, createdAt: NOW - HOUR })),
      noBring: new Set(cut),
    })
    const v = computeContagion(input).get('p')!
    expect(v.vaccine).toBe(5)
    expect(v.quarantine).toBe(5)
    expect(v.pass).toBe(true)
    // CONTRAPROVA: sem o corte, os mesmos 50 escondem o post
    const sem = computeContagion({ ...input, noBring: new Set() }).get('p')!
    expect(sem.vaccine).toBe(400)
    expect(sem.pass).toBe(false)
  })

  it('PROVA: cortado nunca traz — 50 fortes cortados dando DRIFT num post de terceiro: score 0, sem "quem trouxe"', () => {
    const cut = Array.from({ length: 50 }, (_, i) => `forte${i}`)
    const v = computeContagion(
      base({
        follows: new Set(cut),
        earned: new Map(cut.map((c) => [c, 1])),
        posts: [{ id: 'p', author: 'x', createdAt: NOW - HOUR }],
        actions: cut.map((c) => act(c, 'p', 'spread')),
        noBring: new Set(cut),
      }),
    ).get('p')
    expect(v?.pass ?? false).toBe(false)
    expect(v?.viaAll ?? []).toEqual([])
  })

  it('PROVA (determinismo): ações duplicadas e embaralhadas dão o mesmo veredicto; CONTRAPROVA: trocar o follow do leitor muda', () => {
    const input = base({
      follows: new Set(['ana', 'bia', 'cris']),
      earned: new Map([['ana', 1]]),
      posts: [
        { id: 'p1', author: 'x', createdAt: NOW - HOUR },
        { id: 'p2', author: 'y', createdAt: NOW - HOUR },
      ],
      actions: [act('ana', 'p1', 'spread'), act('bia', 'p2', 'spread'), act('cris', 'p2', 'spread'), act('bia', 'p1', 'bury', NOW - 2 * HOUR)],
    })
    const ref = JSON.stringify([...computeContagion(input).values()])
    const dup = { ...input, actions: [...input.actions, ...input.actions].reverse() }
    expect(JSON.stringify([...computeContagion(dup).values()])).toBe(ref)
    const outro = computeContagion({ ...input, follows: new Set(['bia', 'cris']) })
    expect(outro.get('p1')?.pass ?? false).toBe(false)
  })

  it('PROVA (volume): 5.000 contatos, 2.000 posts, 60.000 ações — calcula em tempo de leitura', () => {
    let s = 9
    const r = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296)
    const people = Array.from({ length: 5000 }, (_, i) => `c${i}`)
    const posts = Array.from({ length: 2000 }, (_, i) => ({ id: `p${i}`, author: `a${i % 700}`, createdAt: NOW - Math.floor(r() * 4 * DAY) }))
    const actions = Array.from({ length: 60_000 }, () => act(people[Math.floor(r() * 5000)]!, posts[Math.floor(r() * 2000)]!.id, r() < 0.8 ? 'spread' : 'bury', NOW - Math.floor(r() * 4 * DAY)))
    const input = base({ follows: new Set(people), earned: new Map(people.filter(() => r() < 0.2).map((p) => [p, 1])), posts, actions })
    const t0 = performance.now()
    const out = computeContagion(input)
    const ms = performance.now() - t0
    console.info(`[qa-algoritmos] contágio volume: 5000 contatos / 2000 posts / 60000 ações → ${ms.toFixed(0)} ms, ${[...out.values()].filter((v) => v.pass).length} passam`)
    expect(ms).toBeLessThan(5000)
  })
})

// ─── Pipeline real ──────────────────────────────────────────────────
const SCHEMA = readFileSync(join(__dirname, '..', 'src/lib/schema.sql'), 'utf8')
let seq = 0
const hex = (n: number) => n.toString(16).padStart(64, '0')
const pk = (name: string) => {
  let h = 0
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return ('c' + h.toString(16)).padEnd(64, 'd')
}
type Ev = { id: string; pubkey: string; kind: number; created_at: number; tags: string[][]; content: string; sig: string }
const ev = (kind: number, who: string, t: number, tags: string[][], content = ''): Ev => ({ id: hex(++seq), pubkey: pk(who), kind, created_at: t, tags, content, sig: 'f'.repeat(128) })
const post = (who: string, t: number) => ev(9078, who, t, [['drift-version', '1']], JSON.stringify({ subposts: [{ text: `de ${who}` }] }))
const spread = (who: string, p: Ev, t = NOW - HOUR) => ev(9079, who, t, [['e', p.id], ['p', p.pubkey]])
const bury = (who: string, p: Ev, t = NOW - HOUR) => ev(9080, who, t, [['e', p.id]])
const report = (who: string, p: Ev, t = NOW - HOUR, reason = 'spam') => ev(9081, who, t, [['e', p.id], ['p', p.pubkey], ['reason', reason]])
const ingest = async (...es: Ev[]) => {
  for (const e of es) await onNostrEvent(e as never)
  await new Promise((r) => setTimeout(r, 130))
  await recalcAllScores()
}
const follow = (...names: string[]) => useFollowsStore.setState({ following: new Set(names.map(pk)) } as never)
/** Aba Contágio de um leitor (identidade atual + follows dele). */
const tabOf = async (viewer: string, follows: string[]) => {
  H.viewer = pk(viewer)
  follow(...follows)
  return (await getContagionFeed(50, NOW * 1000)).map((p) => p.id)
}
const anchor = (who: string, ageDays: number) =>
  H.conn!.prepare(`INSERT INTO ots_anchors VALUES (?, ?, 0, ?, 'qa')`).run(`anc-${who}`, pk(who), NOW - ageDays * DAY)

describe('QA-C (d) pipeline real', () => {
  beforeEach(async () => {
    const { DatabaseSync } = await import('node:sqlite')
    H.conn = new DatabaseSync(':memory:') as never
    H.conn!.exec(SCHEMA)
    __resetOrphansForTest()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW * 1000)
  })
  afterEach(() => {
    vi.useRealTimers()
    follow()
  })

  /** Ana é contato conquistado de "eu" (eu impulsionei um post antigo dela). */
  const mundo = async () => {
    const antigoAna = post('ana', NOW - 10 * DAY)
    const x = post('autorX', NOW - 5 * HOUR)
    await ingest(antigoAna, x, spread('eu', antigoAna, NOW - 9 * DAY), spread('ana', x))
    return { antigoAna, x }
  }

  it('PROVA (§24): dois leitores no MESMO banco veem abas diferentes conforme as entradas de cada um; o Global é o mesmo para os dois', async () => {
    const { x } = await mundo()
    const tabEu = await tabOf('eu', ['ana'])
    const tabOutro = await tabOf('outro', ['ana']) // segue Ana mas nunca a impulsionou → 0,5
    expect(tabEu).toContain(x.id)
    expect(tabOutro).not.toContain(x.id)
    H.viewer = pk('eu')
    const gEu = (await getGlobalFeed(50, NOW * 1000)).map((p) => p.id)
    H.viewer = pk('outro')
    expect((await getGlobalFeed(50, NOW * 1000)).map((p) => p.id)).toEqual(gEu)
  })

  it('CONTRAPROVA (§24): escolhas de OUTRO leitor (denúncia local com "chegou por", "não trazer mais", follows de terceiros) não mexem na aba de "eu"', async () => {
    const { x } = await mundo()
    const antes = await tabOf('eu', ['ana'])
    expect(antes).toContain(x.id)
    // "outro" age no mesmo aparelho/banco
    H.viewer = pk('outro')
    await recordReport(x.id, pk('autorX'), [pk('ana')], NOW * 1000)
    await setNoBring(pk('ana'), true, NOW * 1000)
    // follows de terceiros na tabela (o app só usa a lista do leitor)
    H.conn!.prepare(`INSERT INTO follows (follower_pub, following_pub, created_at) VALUES (?, ?, ?)`).run(pk('outro'), pk('ana'), NOW)
    expect(await tabOf('eu', ['ana'])).toEqual(antes)
    // e a mesma escolha feita POR "eu" muda a aba de "eu"
    await setNoBring(pk('ana'), true, NOW * 1000)
    expect(await tabOf('eu', ['ana'])).not.toContain(x.id)
  })

  it('PROVA (§24): o peso global (âncora OTS) do contato não entra na conta da aba — contato sem âncora traz; o veterano que não sigo não traz', async () => {
    const { x } = await mundo() // ana não tem âncora: peso 0 no global
    const y = post('autorY', NOW - 5 * HOUR)
    anchor('veterano', 300)
    await ingest(y, spread('veterano', y))
    const t = await tabOf('eu', ['ana'])
    expect(t).toContain(x.id)
    expect(t).not.toContain(y.id)
  })

  it('OBSERVAÇÃO: a tabela `blocked` é do APARELHO, não da identidade — o bloqueio feito por uma identidade vale para a aba de outra no mesmo aparelho', async () => {
    const { x } = await mundo()
    expect(await tabOf('eu', ['ana'])).toContain(x.id)
    // a identidade "outro" bloqueia Ana (a tabela não registra quem bloqueou)
    H.conn!.prepare(`INSERT INTO blocked (npub, blocked_at) VALUES (?, ?)`).run(pk('ana'), NOW)
    expect(await tabOf('eu', ['ana'])).not.toContain(x.id)
  })

  it('PROVA (fazenda): 300 contas só seguidas + 1.000 não seguidas dando DRIFT num post da fazenda — não entra; CONTRAPROVA: o DRIFT da Ana (0,8) faz entrar', async () => {
    await mundo()
    const isca = post('fazendeiro', NOW - 3 * HOUR)
    const seguidas = Array.from({ length: 300 }, (_, i) => `fs${i}`)
    const naoSeguidas = Array.from({ length: 1000 }, (_, i) => `fn${i}`)
    await ingest(isca, ...seguidas.map((f) => spread(f, isca)), ...naoSeguidas.map((f) => spread(f, isca)))
    expect(await tabOf('eu', ['ana', ...seguidas])).not.toContain(isca.id)
    await ingest(spread('ana', isca))
    expect(await tabOf('eu', ['ana', ...seguidas])).toContain(isca.id)
  }, 60_000)

  it('PROVA (isca direta): post de conta seguida entra direto; depois de UMA denúncia, o próximo post e os DRIFTs dela não entram mais', async () => {
    await mundo()
    const isca1 = post('isqueiro', NOW - 6 * HOUR)
    await ingest(isca1)
    expect(await tabOf('eu', ['ana', 'isqueiro'])).toContain(isca1.id) // documentado: direto entra
    H.viewer = pk('eu')
    await ingest(report('eu', isca1, NOW - 5 * HOUR))
    const isca2 = post('isqueiro', NOW - 2 * HOUR)
    const alheio = post('autorZ', NOW - 2 * HOUR)
    await ingest(isca2, alheio, spread('isqueiro', alheio), spread('ana', alheio, NOW - 3 * HOUR))
    const t = await tabOf('eu', ['ana', 'isqueiro'])
    expect(t).not.toContain(isca2.id)
    expect(t).toContain(alheio.id) // entra pela Ana…
    const v = (await getContagionFeed(50, NOW * 1000)).find((p) => p.id === alheio.id)!
    expect(v.arrivedVia).toEqual([pk('ana')]) // …e o isqueiro não aparece como quem trouxe
  })

  it('CONTRAPROVA (isca): SINK do leitor na isca NÃO corta a conta (§23) — o próximo post dela continua entrando direto', async () => {
    await mundo()
    const isca1 = post('isqueiro', NOW - 6 * HOUR)
    await ingest(isca1, bury('eu', isca1, NOW - 5 * HOUR))
    const isca2 = post('isqueiro', NOW - 2 * HOUR)
    await ingest(isca2)
    expect(await tabOf('eu', ['ana', 'isqueiro'])).toContain(isca2.id)
  })

  it('PROVA (§26): moderação global vence a aba — post que passa no contágio some se 7 veteranos o denunciam; CONTRAPROVA: sem as denúncias, aparece', async () => {
    const { x } = await mundo()
    expect(await tabOf('eu', ['ana'])).toContain(x.id)
    // Denunciantes com aval independente (QA RS-03b): 1 post de cada,
    // espalhado por 2 pessoas de fora também ancoradas.
    anchor('aval0', 300)
    anchor('aval1', 300)
    for (let i = 0; i < 7; i++) {
      anchor(`vet${i}`, 300)
      const own = post(`vet${i}`, NOW - DAY)
      await ingest(own, spread('aval0', own, NOW - DAY), spread('aval1', own, NOW - DAY))
    }
    await ingest(...Array.from({ length: 7 }, (_, i) => report(`vet${i}`, x)))
    expect(await tabOf('eu', ['ana'])).not.toContain(x.id)
  })

  it('PROVA (determinismo): dois bancos com chegada invertida dão a mesma aba e o mesmo "quem trouxe"', async () => {
    const antigoAna = post('ana', NOW - 10 * DAY)
    const antigoBia = post('bia', NOW - 10 * DAY)
    const p = Array.from({ length: 6 }, (_, i) => post(`autor${i}`, NOW - (i + 1) * HOUR))
    const evs = [
      antigoAna, antigoBia, ...p,
      spread('eu', antigoAna, NOW - 9 * DAY), spread('eu', antigoBia, NOW - 9 * DAY),
      ...p.map((q, i) => spread(i % 2 ? 'ana' : 'bia', q)), spread('cris', p[0]!), bury('ana', p[2]!, NOW - 30 * 60),
    ]
    await ingest(...evs)
    const read = async () => (await (async () => { H.viewer = pk('eu'); follow('ana', 'bia', 'cris'); return getContagionFeed(50, NOW * 1000) })()).map((x) => [x.id, x.arrivedVia ?? []])
    const r1 = await read()
    const { DatabaseSync } = await import('node:sqlite')
    H.conn = new DatabaseSync(':memory:') as never
    H.conn!.exec(SCHEMA)
    await ingest(...[...evs].reverse())
    expect(await read()).toEqual(r1)
    expect(r1.length).toBeGreaterThan(0)
  })
})
