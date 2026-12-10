/**
 * QA ALGORITMOS — score DERIVA com PROVA e CONTRAPROVA (Docs/qa/qa-algoritmos.md).
 *
 * Porta de entrada real: evento Nostr ASSINADO DE VERDADE (nostr-tools,
 * Schnorr/secp256k1) → onNostrEvent → SQLite real (node:sqlite + schema.sql)
 * → ranking.ts → SQL do feed (getGlobalFeed).
 *
 * Diferença para tests/algorithm-invariants.test.ts: lá a assinatura é
 * mockada (`verifyEventAsync: async () => true`). Aqui o mock de
 * `verifyEventAsync` chama a MESMA função que o `verify.worker.ts` chama
 * (`verifyEvent` de `nostr-tools/pure`), só que na thread do teste — então
 * eventos forjados são rejeitados de verdade.
 *
 * Cada `it` diz a afirmação; PROVA = caso esperado acontece; CONTRAPROVA =
 * caso oposto não acontece (ou falha do jeito certo).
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
  verifyCalls: 0,
  verifyRejects: 0,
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
// Verificação REAL: mesma função do verify.worker.ts, sem o Worker.
vi.mock('../src/lib/verify', async () => {
  const { verifyEvent } = await import('nostr-tools/pure')
  const check = (e: unknown) => {
    H.verifyCalls++
    let ok = false
    try {
      ok = verifyEvent(e as never)
    } catch {
      ok = false
    }
    if (!ok) H.verifyRejects++
    return ok
  }
  return { verifyEventAsync: async (e: unknown) => check(e), verifyEvent: check }
})
vi.mock('../src/lib/prefs', async (orig) => ({
  ...(await orig<object>()),
  getPrefs: () => ({
    report_decay_enabled: false,
    auto_pin_enabled: false,
    network_mode: 'clearnet',
    ots_stamping_enabled: false,
  }),
}))
vi.mock('../src/lib/transport/orchestrator', () => ({
  orchestrator: { subscribe: () => () => {} },
}))
vi.mock('../src/lib/transport/wss', () => ({ pool: { publish: async () => {} } }))

import { finalizeEvent, getPublicKey } from 'nostr-tools/pure'
import { createHash } from 'node:crypto'
import { onNostrEvent, recalcAllScores } from '../src/lib/events'
import { getGlobalFeed } from '../src/lib/feed'
import { calculateScore } from '../src/lib/scoring'
import { __resetOrphansForTest } from '../src/lib/orphans'

const SCHEMA = readFileSync(join(__dirname, '..', 'src/lib/schema.sql'), 'utf8')

// ─── Relógio e identidades ──────────────────────────────────────────
const NOW = 1_790_000_000 // unix s (2026-09-21)
const HOUR = 3600
const DAY = 86400

/** Chave secreta determinística por nome (sha256 do nome) — reprodutível. */
const sk = (name: string) => new Uint8Array(createHash('sha256').update(`qa-algoritmos:${name}`).digest())
const pk = (name: string) => getPublicKey(sk(name))

type Ev = { id: string; pubkey: string; kind: number; created_at: number; tags: string[][]; content: string; sig: string }
/**
 * JSON round-trip = o evento como chega do relay (ou do postMessage do
 * worker). Sem isso, o objeto de `finalizeEvent` carrega o símbolo
 * `verifiedSymbol` do nostr-tools, que `verifyEvent` usa como cache — e uma
 * cópia adulterada com `{...ev}` herdaria o "já verificado".
 */
const sign = (kind: number, who: string, created_at: number, tags: string[][], content = ''): Ev =>
  JSON.parse(JSON.stringify(finalizeEvent({ kind, created_at, tags, content }, sk(who)))) as Ev

const post = (who: string, t: number, text = 'oi') =>
  sign(9078, who, t, [['drift-version', '1']], JSON.stringify({ subposts: [{ text }] }))
const spread = (who: string, postId: string, t: number) => sign(9079, who, t, [['e', postId]])
const bury = (who: string, postId: string, t: number) => sign(9080, who, t, [['e', postId]])
const report = (who: string, postId: string, t: number, reason = 'spam') =>
  sign(9081, who, t, [['e', postId], ['reason', reason]])
const comment = (who: string, root: Ev, t: number, parent?: Ev, text = 'comentário') =>
  sign(
    1111,
    who,
    t,
    [
      ['E', root.id, '', root.pubkey],
      ['K', '9078'],
      ['e', (parent ?? root).id, '', (parent ?? root).pubkey],
      ['k', parent ? '1111' : '9078'],
      ['P', root.pubkey],
      ['p', (parent ?? root).pubkey],
      ['drift-version', '1'],
    ],
    text,
  )

const ingest = async (...es: Ev[]) => {
  for (const e of es) await onNostrEvent(e as never)
}
const settle = async () => {
  await new Promise((r) => setTimeout(r, 130))
  await recalcAllScores()
}
const row = (id: string) =>
  H.conn!.prepare('SELECT score, score_base, spreads, buries FROM posts WHERE id = ?').get(id) as
    | { score: number; score_base: number; spreads: number; buries: number }
    | undefined
const weightOf = (who: string) =>
  (H.conn!.prepare('SELECT weight FROM users WHERE npub = ?').get(pk(who)) as { weight: number } | undefined)?.weight ?? 0
const feedIds = async (now = NOW) => (await getGlobalFeed(200, now * 1000)).map((p) => p.id)

/** Âncora OTS já verificada (equivalente a prova conferida no Bitcoin). */
const anchor = (who: string, ageDays: number, targetId?: string) =>
  H.conn!
    .prepare(
      `INSERT OR IGNORE INTO ots_anchors (target_event_id, author_pub, block_height, block_time, proof_event_id)
       VALUES (?, ?, 0, ?, 'qa')`,
    )
    .run(targetId ?? `anchor-${who}-${ageDays}`, pk(who), NOW - ageDays * DAY)

/** Identidade com idade provada + 1 post de ontem (existe e está ativa). */
const veteran = async (who: string, ageDays = 300) => {
  const p = post(who, NOW - DAY, `sou ${who}`)
  await ingest(p)
  anchor(who, ageDays, p.id)
  return p
}

const freshDb = async () => {
  const { DatabaseSync } = await import('node:sqlite')
  H.conn = new DatabaseSync(':memory:') as never
  H.conn!.exec(SCHEMA)
}
const snapshot = () => ({
  posts: H.conn!.prepare('SELECT id, score_base, spreads, buries, score = -999 AS mod FROM posts ORDER BY id').all(),
  users: H.conn!.prepare('SELECT npub, weight FROM users ORDER BY npub').all(),
})

/** PRNG determinístico (LCG) — reprodutível em qualquer máquina. */
const rng = (seed: number) => {
  let s = seed >>> 0
  return () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296)
}
const shuffle = <T>(xs: readonly T[], rand: () => number): T[] => {
  const a = [...xs]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[a[i], a[j]] = [a[j]!, a[i]!]
  }
  return a
}

beforeEach(async () => {
  await freshDb()
  __resetOrphansForTest()
  H.verifyCalls = 0
  H.verifyRejects = 0
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW * 1000)
})
afterEach(() => {
  vi.useRealTimers()
})

// ════════════════════════════════════════════════════════════════════
// (a) DETERMINISMO
// ════════════════════════════════════════════════════════════════════
describe('QA-A (a) determinismo do score DERIVA', () => {
  /** Rede pequena com tudo: votos, mudança de opinião, comentários, reports. */
  const buildNetwork = async () => {
    const people = Array.from({ length: 10 }, (_, i) => `pessoa${i}`)
    const posts = people.map((who, i) => post(who, NOW - (i + 1) * HOUR, `post de ${who}`))
    const rand = rng(42)
    const events: Ev[] = [...posts]
    for (let k = 0; k < 90; k++) {
      const who = people[Math.floor(rand() * people.length)]!
      const target = posts[Math.floor(rand() * posts.length)]!
      const t = NOW - Math.floor(rand() * 3 * HOUR)
      const r = rand()
      if (r < 0.45) events.push(spread(who, target.id, t))
      else if (r < 0.7) events.push(bury(who, target.id, t))
      else if (r < 0.9) events.push(comment(who, target, t))
      else events.push(report(who, target.id, t, rand() < 0.5 ? 'spam' : 'illegal'))
    }
    const anchors = () => people.slice(0, 6).forEach((who, i) => anchor(who, 30 + i * 45, posts[i]!.id))
    return { events, anchors, posts }
  }

  it('PROVA: dois clientes — um recebe em ordem, outro ao contrário, embaralhado e com cada evento entregue 3× — chegam ao MESMO score, peso e ordem do feed', async () => {
    const { events, anchors } = await buildNetwork()

    // Cliente 1: ordem de criação, âncoras antes.
    anchors()
    await ingest(...events)
    await settle()
    const c1 = { snap: snapshot(), feed: await feedIds() }

    // Cliente 2: âncoras no meio, eventos invertidos+embaralhados, cada um 3×
    // (relays redundantes), recálculos intermediários em pontos aleatórios.
    await freshDb()
    const rand = rng(7)
    const delivery = shuffle([...events, ...events, ...events].reverse(), rand)
    for (const [i, e] of delivery.entries()) {
      if (i === Math.floor(delivery.length / 2)) anchors()
      await ingest(e)
      if (rand() < 0.02) await recalcAllScores()
    }
    await settle()
    const c2 = { snap: snapshot(), feed: await feedIds() }

    expect(c2.snap).toEqual(c1.snap)
    expect(c2.feed).toEqual(c1.feed)
    // sanidade: a rede não é trivial (há scores ≠ 0 e pesos ≠ 0)
    expect((c1.snap.posts as { score_base: number }[]).some((p) => p.score_base !== 0)).toBe(true)
    expect((c1.snap.users as { weight: number }[]).some((u) => u.weight > 0)).toBe(true)
  }, 120_000)

  it('CONTRAPROVA: se um cliente NÃO recebeu um único DRIFT de quem tem peso, o resultado difere (a comparação acima é sensível)', async () => {
    await veteran('v', 300)
    const a = post('autorA', NOW - HOUR)
    const s = spread('v', a.id, NOW)
    await ingest(a, s)
    await settle()
    const completo = snapshot()

    await freshDb()
    await veteran('v', 300)
    await ingest(a) // faltou o spread
    await settle()
    expect(snapshot()).not.toEqual(completo)
  })

  it('PROVA: duas leituras no mesmo dia UTC usam o mesmo peso (epoch diário); CONTRAPROVA: na virada do dia o peso é re-derivado', async () => {
    await veteran('v', 20) // 20 dias ≈ 2,86 semanas de âncora
    await settle()
    const manha = weightOf('v')
    vi.setSystemTime((Math.floor(NOW / DAY) * DAY + 23 * HOUR) * 1000) // mesmo dia, 23h
    await recalcAllScores()
    expect(weightOf('v')).toBe(manha)
    vi.setSystemTime((Math.floor(NOW / DAY) * DAY + DAY + 60) * 1000) // dia seguinte
    await recalcAllScores()
    expect(weightOf('v')).toBeGreaterThan(manha)
    expect(weightOf('v') - manha).toBeCloseTo(1 / 7, 9) // +1 dia de âncora = +1/7 ponto
  })
})

// ════════════════════════════════════════════════════════════════════
// (b) DRIFT sobe, SINK desce; duplicados/forjados/chave inválida não mexem
// ════════════════════════════════════════════════════════════════════
describe('QA-A (b) DRIFT/SINK e integridade dos eventos', () => {
  it('PROVA: DRIFT de quem tem peso 40 soma +40 ao score_base; SINK do mesmo peso subtrai 0,3×40 = 12', async () => {
    await veteran('v', 300)
    await veteran('w', 300)
    const sobe = post('autorA', NOW - HOUR)
    const desce = post('autorB', NOW - HOUR)
    const neutro = post('autorC', NOW - HOUR)
    await ingest(sobe, desce, neutro, spread('v', sobe.id, NOW), bury('w', desce.id, NOW))
    await settle()
    expect(weightOf('v')).toBe(40)
    expect(row(sobe.id)!.score_base).toBe(40)
    expect(row(desce.id)!.score_base).toBe(-12)
    expect(row(neutro.id)!.score_base).toBe(0)
    const ids = await feedIds()
    expect(ids.indexOf(sobe.id)).toBeLessThan(ids.indexOf(neutro.id))
    expect(ids.indexOf(neutro.id)).toBeLessThan(ids.indexOf(desce.id))
    // O número do feed bate com a fórmula pura.
    const f = (await getGlobalFeed(200, NOW * 1000)).find((p) => p.id === sobe.id)!
    expect(f.score).toBeCloseTo(calculateScore({ spreadWeight: 40, buryWeight: 0, createdAt: NOW - HOUR, now: NOW }), 9)
  })

  it('CONTRAPROVA: SINK não pune o AUTOR (§23) — o peso do autor não muda; e a brigada de SINK não vira moderação (score ≠ −999)', async () => {
    await veteran('autor', 300)
    const alvo = post('autor', NOW - HOUR)
    await ingest(alvo)
    await settle()
    const antes = weightOf('autor')
    for (let i = 0; i < 30; i++) await veteran(`b${i}`, 300)
    for (let i = 0; i < 30; i++) await ingest(bury(`b${i}`, alvo.id, NOW))
    await settle()
    expect(weightOf('autor')).toBe(antes)
    expect(row(alvo.id)!.score_base).toBeCloseTo(-30 * 40 * 0.3, 9)
    expect(row(alvo.id)!.score).toBeGreaterThan(-999)
    expect(await feedIds()).toContain(alvo.id)
  })

  it('PROVA: o MESMO evento DRIFT entregue 5× (relays redundantes) conta uma vez', async () => {
    await veteran('v', 300)
    const a = post('autorA', NOW - HOUR)
    const s = spread('v', a.id, NOW)
    await ingest(a, s, s, s, s, s)
    await settle()
    expect(row(a.id)!.score_base).toBe(40)
    expect(row(a.id)!.spreads).toBe(1)
  })

  it('PROVA: a mesma pessoa assinando VÁRIOS DRIFTs distintos no mesmo post conta uma vez; CONTRAPROVA: duas pessoas distintas contam duas', async () => {
    await veteran('v', 300)
    await veteran('w', 300)
    const a = post('autorA', NOW - HOUR)
    const b = post('autorB', NOW - HOUR)
    await ingest(a, b)
    for (let i = 0; i < 6; i++) await ingest(spread('v', a.id, NOW - i * 60))
    await ingest(spread('v', b.id, NOW), spread('w', b.id, NOW))
    await settle()
    expect(row(a.id)!.score_base).toBe(40)
    expect(row(b.id)!.score_base).toBe(80)
  })

  it('PROVA: DRIFT do próprio autor no próprio post não conta (auto-promoção)', async () => {
    await veteran('v', 300)
    const meu = post('v', NOW - HOUR)
    await ingest(meu, spread('v', meu.id, NOW))
    await settle()
    expect(row(meu.id)!.score_base).toBe(0)
  })

  describe('eventos forjados — rejeitados pela verificação Schnorr real', () => {
    it('CONTRAPROVA-base: o evento legítimo é aceito (o bloqueio abaixo é da assinatura, não do harness)', async () => {
      await veteran('v', 300)
      const a = post('autorA', NOW - HOUR)
      await ingest(a, spread('v', a.id, NOW))
      await settle()
      expect(row(a.id)!.score_base).toBe(40)
      expect(H.verifyRejects).toBe(0)
    })

    it('DRIFT com pubkey trocada para a do veterano (assinado pelo atacante) é rejeitado: score não muda', async () => {
      await veteran('v', 300)
      const a = post('autorA', NOW - HOUR)
      await ingest(a)
      const forjado = { ...spread('atacante', a.id, NOW), pubkey: pk('v') }
      await ingest(forjado)
      await settle()
      expect(H.verifyRejects).toBe(1)
      expect(row(a.id)!.score_base).toBe(0)
      expect(H.conn!.prepare('SELECT COUNT(*) AS n FROM spreads').get()).toEqual({ n: 0 })
    })

    it('DRIFT legítimo com o alvo `e` adulterado depois de assinar (id/assinatura não batem) é rejeitado', async () => {
      await veteran('v', 300)
      const a = post('autorA', NOW - HOUR)
      const b = post('autorB', NOW - HOUR)
      await ingest(a, b)
      const original = spread('v', a.id, NOW)
      const desviado = { ...original, tags: [['e', b.id]] }
      await ingest(desviado)
      await settle()
      expect(H.verifyRejects).toBe(1)
      expect(row(a.id)!.score_base).toBe(0)
      expect(row(b.id)!.score_base).toBe(0)
    })

    it('id recalculado mas assinatura de outro evento (replay de sig) é rejeitado', async () => {
      await veteran('v', 300)
      const a = post('autorA', NOW - HOUR)
      await ingest(a)
      const outro = spread('v', a.id, NOW - 10)
      const novo = spread('v', a.id, NOW)
      await ingest({ ...novo, sig: outro.sig })
      await settle()
      expect(H.verifyRejects).toBe(1)
      expect(row(a.id)!.score_base).toBe(0)
    })

    it('post com conteúdo alterado depois de assinado não entra no banco', async () => {
      const p = post('autorA', NOW - HOUR, 'original')
      await ingest({ ...p, content: JSON.stringify({ subposts: [{ text: 'adulterado' }] }) })
      await settle()
      expect(row(p.id)).toBeUndefined()
    })

    it('chave inválida (pubkey não-hex / curta / ponto fora da curva) é rejeitada sem quebrar o pipeline', async () => {
      await veteran('v', 300)
      const a = post('autorA', NOW - HOUR)
      await ingest(a)
      const base = spread('v', a.id, NOW)
      await ingest(
        { ...base, pubkey: 'zz'.repeat(32) },
        { ...base, pubkey: base.pubkey.slice(0, 62) },
        { ...base, pubkey: 'f'.repeat(64) }, // > ordem do campo: não é ponto válido
        { ...base, sig: 'nao-e-assinatura' },
      )
      await settle()
      expect(row(a.id)!.score_base).toBe(0)
      expect(H.conn!.prepare('SELECT COUNT(*) AS n FROM spreads').get()).toEqual({ n: 0 })
    })

    it('tag `e` malformada é descartada já no schema check (antes da criptografia)', async () => {
      const a = post('autorA', NOW - HOUR)
      await ingest(a)
      const before = H.verifyCalls
      await ingest(sign(9079, 'v', NOW, [['e', 'nao-hex']]), sign(9079, 'v', NOW, []))
      expect(H.verifyCalls).toBe(before) // nem chegou a verificar
    })
  })

  describe('chave válida mas sem peso: assinatura ok, voto vale 0', () => {
    it('PROVA: 200 chaves novas (sem âncora OTS) espalhando somam 0', async () => {
      const a = post('autorA', NOW - HOUR)
      await ingest(a)
      for (let i = 0; i < 200; i++) await ingest(spread(`sybil${i}`, a.id, NOW))
      await settle()
      expect(row(a.id)!.score_base).toBe(0) // não contam no score…
      expect(row(a.id)!.spreads).toBe(0) // …nem no "N espalharam" do card (QA RS-02)
    }, 60_000)

    it('PROVA/CONTRAPROVA na fronteira VOTE_MIN: âncora de 27 dias (peso 3,86) vale 0; 29 dias (peso 4,14) vale o peso', async () => {
      const a = post('autorA', NOW - HOUR)
      const b = post('autorB', NOW - HOUR)
      await veteran('quase', 27)
      await veteran('ja', 29)
      await ingest(a, b, spread('quase', a.id, NOW), spread('ja', b.id, NOW))
      await settle()
      expect(weightOf('quase')).toBeLessThan(4)
      expect(row(a.id)!.score_base).toBe(0)
      expect(weightOf('ja')).toBeGreaterThanOrEqual(4)
      expect(row(b.id)!.score_base).toBeCloseTo(weightOf('ja'), 9)
    })

    it('backdating: chave nova assinando DRIFT com created_at de 1 ano atrás não ganha antiguidade', async () => {
      const a = post('autorA', NOW - HOUR)
      await ingest(a, post('velho', NOW - 365 * DAY), spread('velho', a.id, NOW - 10))
      await settle()
      expect(weightOf('velho')).toBe(0)
      expect(row(a.id)!.score_base).toBe(0)
    })
  })
})

// ════════════════════════════════════════════════════════════════════
// (c) COMENTÁRIOS NIP-22 NO SCORE
// ════════════════════════════════════════════════════════════════════
describe('QA-A (c) comentários NIP-22 entram no score (Docs/algoritmos.md §1)', () => {
  it('PROVA: comentário de quem tem peso 20 soma +20; dois de peso 20 somam 30 (cap COMMENTS_SCORE_CAP)', async () => {
    await veteran('c1', 140) // 20 semanas → peso 20
    await veteran('c2', 140)
    const um = post('autorA', NOW - HOUR)
    const dois = post('autorB', NOW - HOUR)
    await ingest(um, dois, comment('c1', um, NOW), comment('c1', dois, NOW), comment('c2', dois, NOW))
    await settle()
    const w = weightOf('c1')
    expect(w).toBeGreaterThan(19.9) // ~20 semanas de âncora medidas no início do dia UTC
    expect(row(um.id)!.score_base).toBeCloseTo(w, 9)
    expect(row(dois.id)!.score_base).toBe(30)
  })

  it('PROVA: o mesmo comentarista com 5 comentários conta uma vez (distintos por autor)', async () => {
    await veteran('c1', 140)
    const a = post('autorA', NOW - HOUR)
    await ingest(a)
    for (let i = 0; i < 5; i++) await ingest(comment('c1', a, NOW - i, undefined, `c${i}`))
    await settle()
    expect(row(a.id)!.score_base).toBeCloseTo(weightOf('c1'), 9)
  })

  it('PROVA: resposta aninhada (k=1111) conta para o post raiz', async () => {
    await veteran('c1', 140)
    await veteran('c2', 140)
    const a = post('autorA', NOW - HOUR)
    const top = comment('c1', a, NOW - 60)
    await ingest(a, top, comment('c2', a, NOW, top))
    await settle()
    expect(row(a.id)!.score_base).toBe(30) // 20 + 20 → cap 30
  })

  it('CONTRAPROVA: auto-comentário, comentário de chave sem âncora e de chave abaixo do mínimo não contam', async () => {
    await veteran('autor', 300)
    await veteran('novinho', 10) // 1,4 semana → abaixo de VOTE_MIN
    const a = post('autor', NOW - HOUR)
    await ingest(a, comment('autor', a, NOW), comment('semancora', a, NOW), comment('novinho', a, NOW))
    await settle()
    expect(row(a.id)!.score_base).toBe(0)
  })

  it('CONTRAPROVA: comentário top-level forjado para outro post (e ≠ E) é descartado', async () => {
    await veteran('c1', 140)
    const a = post('autorA', NOW - HOUR)
    const b = post('autorB', NOW - HOUR)
    await ingest(a, b)
    const cruzado = sign(
      1111,
      'c1',
      NOW,
      [
        ['E', a.id, '', a.pubkey],
        ['K', '9078'],
        ['e', b.id, '', b.pubkey],
        ['k', '9078'],
        ['P', a.pubkey],
        ['p', b.pubkey],
        ['drift-version', '1'],
      ],
      'pegando carona',
    )
    await ingest(cruzado)
    await settle()
    expect(H.conn!.prepare('SELECT COUNT(*) AS n FROM comments').get()).toEqual({ n: 0 })
    expect(row(a.id)!.score_base).toBe(0)
  })

  it('CONTRAPROVA: comentário NIP-22 em raiz que não é post Drift (K≠9078) é ignorado', async () => {
    await veteran('c1', 140)
    const a = post('autorA', NOW - HOUR)
    await ingest(a)
    const outro = sign(
      1111,
      'c1',
      NOW,
      [
        ['E', a.id, '', a.pubkey],
        ['K', '1'],
        ['e', a.id, '', a.pubkey],
        ['k', '1'],
        ['P', a.pubkey],
        ['p', a.pubkey],
        ['drift-version', '1'],
      ],
      'oi',
    )
    await ingest(outro)
    await settle()
    expect(row(a.id)!.score_base).toBe(0)
  })

  it('OBSERVAÇÃO (doc × intuição): quem dá SINK e também comenta soma −0,3w + w = +0,7w — o SINK com comentário SOBE o post', async () => {
    await veteran('critico', 140) // peso 20
    const a = post('autorA', NOW - HOUR)
    await ingest(a, bury('critico', a.id, NOW), comment('critico', a, NOW, undefined, 'isto é ruim'))
    await settle()
    const w = weightOf('critico')
    expect(row(a.id)!.score_base).toBeCloseTo(-0.3 * w + w, 9) // ≈ +14
    expect(row(a.id)!.score_base).toBeGreaterThan(0)
    expect(row(a.id)!.buries).toBe(1)
  })

  it('OBSERVAÇÃO: quem dá DRIFT e comenta conta duas vezes (spreadWeight + commentWeight)', async () => {
    await veteran('fa', 140)
    const a = post('autorA', NOW - HOUR)
    await ingest(a, spread('fa', a.id, NOW), comment('fa', a, NOW))
    await settle()
    expect(row(a.id)!.score_base).toBeCloseTo(2 * weightOf('fa'), 9) // w + w
  })
})

// ════════════════════════════════════════════════════════════════════
// (e) BORDAS: empates, futuro
// ════════════════════════════════════════════════════════════════════
describe('QA-A (e) bordas', () => {
  it('PROVA: empate total de score e created_at → ordem por id ASC, igual em dois clientes com chegada invertida', async () => {
    const ps = Array.from({ length: 8 }, (_, i) => post(`empate${i}`, NOW - HOUR))
    await ingest(...ps)
    await settle()
    const c1 = await feedIds()
    expect(c1).toEqual([...ps.map((p) => p.id)].sort())
    await freshDb()
    await ingest(...[...ps].reverse())
    await settle()
    expect(await feedIds()).toEqual(c1)
  })

  it('PROVA: DRIFT e SINK da mesma pessoa no MESMO segundo → SINK vence, em qualquer ordem de chegada', async () => {
    await veteran('v', 300)
    const a = post('autorA', NOW - HOUR)
    const s = spread('v', a.id, NOW)
    const b = bury('v', a.id, NOW)
    await ingest(a, s, b)
    await settle()
    const r1 = row(a.id)!.score_base
    await freshDb()
    await veteran('v', 300)
    await ingest(a, b, s)
    await settle()
    expect(row(a.id)!.score_base).toBe(r1)
    expect(r1).toBe(-12)
  })

  it('PROVA/CONTRAPROVA: votos do futuro — DRIFT/SINK/comentário/denúncia com +10 min entram; com +16 min são descartados', async () => {
    await veteran('v', 300)
    const a = post('autorA', NOW - HOUR)
    const b = post('autorB', NOW - HOUR)
    await ingest(a, b)
    await ingest(spread('v', a.id, NOW + 10 * 60), spread('v', b.id, NOW + 16 * 60))
    await ingest(bury('v', a.id, NOW + 16 * 60)) // SINK do futuro tentando vencer o DRIFT
    await ingest(comment('v', b, NOW + 16 * 60), report('v', b.id, NOW + 16 * 60))
    await settle()
    expect(row(a.id)!.score_base).toBe(40)
    expect(row(b.id)!.score_base).toBe(0)
    expect(H.conn!.prepare('SELECT COUNT(*) AS n FROM buries').get()).toEqual({ n: 0 })
    expect(H.conn!.prepare('SELECT COUNT(*) AS n FROM comments').get()).toEqual({ n: 0 })
    expect(H.conn!.prepare('SELECT COUNT(*) AS n FROM reports').get()).toEqual({ n: 0 })
  })

  it('OBSERVAÇÃO: DRIFT do futuro aceito (+15 min) e depois SINK "agora" — o DRIFT adiantado continua sendo a ação mais recente por 15 min', async () => {
    await veteran('v', 300)
    const a = post('autorA', NOW - HOUR)
    await ingest(a, spread('v', a.id, NOW + 15 * 60), bury('v', a.id, NOW))
    await settle()
    expect(row(a.id)!.score_base).toBe(40) // o SINK honesto de agora perde para o DRIFT adiantado
  })

  it('PROVA: post retrodatado (1 ano) não ganha nada — decay o põe abaixo de um post de agora com o mesmo apoio', async () => {
    await veteran('v', 300)
    const velho = post('autorA', NOW - 365 * DAY)
    const novo = post('autorB', NOW - HOUR)
    await ingest(velho, novo, spread('v', velho.id, NOW), spread('v', novo.id, NOW))
    await settle()
    const ids = await feedIds()
    expect(ids.indexOf(novo.id)).toBeLessThan(ids.indexOf(velho.id))
  })
})
