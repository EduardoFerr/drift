/**
 * QA ALGORITMOS — propriedades do motor puro `computeRanking` (ranking.ts),
 * com PROVA e CONTRAPROVA. Sem SQLite: grafos aleatórios reprodutíveis
 * (PRNG com semente) e cenários de ataque do BACKLOG/known-limitations em
 * escala que o pipeline com SQLite não alcança em tempo de teste.
 *
 * Relatório: Docs/qa/qa-algoritmos.md
 */

import { describe, it, expect } from 'vitest'
import {
  computeRanking,
  ENDORSE_BUDGET,
  VOTE_MIN_WEIGHT,
  type RankingAction,
  type RankingInput,
  type RankingOutput,
  type RankingReport,
} from '../src/lib/ranking'

const NOW = 1_790_000_000
const NOW_MS = NOW * 1000
const DAY = 86400
const HOUR = 3600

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
const npub = (i: number | string) => `npub_${String(i).padStart(6, '0')}`
let evSeq = 0
const evId = () => (++evSeq).toString(16).padStart(64, '0')

/** Rede aleatória: n pessoas (parte ancorada), posts, DRIFT/SINK/comentário/denúncia. */
function randomNet(seed: number, n = 24, actions = 160): RankingInput {
  const rand = rng(seed)
  const people = Array.from({ length: n }, (_, i) => npub(`${seed}_${i}`))
  const anchors = new Map<string, number>()
  for (const p of people) if (rand() < 0.6) anchors.set(p, NOW - Math.floor(rand() * 400) * DAY)
  const posts = people.flatMap((p, i) =>
    Array.from({ length: 1 + (i % 3) }, (_, k) => ({ id: `post_${seed}_${i}_${k}`, author_pub: p, created_at: NOW - Math.floor(rand() * 72) * HOUR })),
  )
  const spreads: RankingAction[] = []
  const buries: RankingAction[] = []
  const comments: RankingInput['comments'][number][] = []
  const reports: RankingReport[] = []
  for (let k = 0; k < actions; k++) {
    const who = people[Math.floor(rand() * people.length)]!
    const p = posts[Math.floor(rand() * posts.length)]!
    const t = NOW - Math.floor(rand() * 48 * HOUR)
    const r = rand()
    const a = { post_id: p.id, user_pub: who, created_at: t, event_id: evId() }
    if (r < 0.45) spreads.push(a)
    else if (r < 0.7) buries.push(a)
    else if (r < 0.9) comments.push({ post_id: p.id, author_pub: who, hidden: false })
    else reports.push({ post_id: p.id, reporter_pub: who, reason: rand() < 0.5 ? 'spam' : 'illegal', created_at: t })
  }
  // reports: o SQLite garante 1 por (post, reporter) — replica aqui.
  const seen = new Set<string>()
  const uniqReports = reports.filter((r) => {
    const k = `${r.post_id}|${r.reporter_pub}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
  return {
    nowMs: NOW_MS,
    posts,
    spreads,
    buries,
    comments,
    reports: uniqReports,
    users: people.map((p) => ({ npub: p, last_active: NOW - Math.floor(rand() * 10) * DAY })),
    anchors,
  }
}

const canon = (o: RankingOutput) => ({
  weights: [...o.weights.entries()].sort(([a], [b]) => (a < b ? -1 : 1)),
  posts: [...o.posts.entries()].sort(([a], [b]) => (a < b ? -1 : 1)),
  activeUsers: o.activeUsers,
})
/** Ordem do feed canônico (FEED_ORDER): score desc, created_at desc, id asc. */
const feedOrder = (input: RankingInput, out: RankingOutput) =>
  input.posts
    .filter((p) => !out.posts.get(p.id)!.moderated)
    .map((p) => ({ id: p.id, s: out.posts.get(p.id)!.score, c: p.created_at }))
    .sort((a, b) => b.s - a.s || b.c - a.c || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((x) => x.id)

const permuted = (input: RankingInput, rand: () => number): RankingInput => ({
  ...input,
  posts: shuffle(input.posts, rand),
  spreads: shuffle(input.spreads, rand),
  buries: shuffle(input.buries, rand),
  comments: shuffle(input.comments, rand),
  reports: shuffle(input.reports, rand),
  users: shuffle(input.users, rand),
  anchors: new Map(shuffle([...input.anchors.entries()], rand)),
})

// ════════════════════════════════════════════════════════════════════
// (a) DETERMINISMO
// ════════════════════════════════════════════════════════════════════
describe('QA-R (a) determinismo do motor', () => {
  it('PROVA: 60 redes aleatórias × 8 permutações de todas as listas (+ ações duplicadas) → saída bit-idêntica e mesma ordem de feed', () => {
    let checked = 0
    for (let seed = 1; seed <= 60; seed++) {
      const input = randomNet(seed)
      const ref = computeRanking(input)
      const refCanon = canon(ref)
      const refFeed = feedOrder(input, ref)
      const rand = rng(seed * 31)
      for (let t = 0; t < 8; t++) {
        const p = permuted(input, rand)
        // entrega duplicada de DRIFT/SINK/comentário (relay redundante)
        const dup: RankingInput = { ...p, spreads: [...p.spreads, ...p.spreads.slice(0, 5)], buries: [...p.buries, ...p.buries.slice(0, 3)], comments: [...p.comments, ...p.comments.slice(0, 4)] }
        const out = computeRanking(dup)
        expect(canon(out)).toEqual(refCanon)
        expect(feedOrder(dup, out)).toEqual(refFeed)
        checked++
      }
    }
    expect(checked).toBe(480)
  })

  it('PROVA: dentro do mesmo dia UTC os PESOS são idênticos (epoch); CONTRAPROVA: o score decaído muda com a hora, a ordem relativa entre posts de mesma idade não', () => {
    const input = randomNet(99)
    const dayStart = Math.floor(NOW / DAY) * DAY
    const a = computeRanking({ ...input, nowMs: (dayStart + 60) * 1000 })
    const b = computeRanking({ ...input, nowMs: (dayStart + 23 * HOUR) * 1000 })
    expect([...a.weights.entries()]).toEqual([...b.weights.entries()])
    const id = input.posts.find((p) => a.posts.get(p.id)!.scoreBase !== 0)!.id
    expect(a.posts.get(id)!.scoreBase).toBe(b.posts.get(id)!.scoreBase)
    expect(a.posts.get(id)!.score).not.toBe(b.posts.get(id)!.score)
  })

  it('CONTRAPROVA: tirar UM voto de quem pode votar muda o scoreBase daquele post (a igualdade acima não é trivial)', () => {
    let mudou = 0
    for (let seed = 1; seed <= 30; seed++) {
      const input = randomNet(seed)
      const out = computeRanking(input)
      const voto = input.spreads.find((s) => {
        const w = out.weights.get(s.user_pub) ?? 0
        const others = input.spreads.filter((x) => x.post_id === s.post_id && x.user_pub === s.user_pub)
        const author = input.posts.find((p) => p.id === s.post_id)!.author_pub
        const hasBury = input.buries.some((b) => b.post_id === s.post_id && b.user_pub === s.user_pub)
        return w >= 10 && (out.antiquity.get(s.user_pub) ?? 0) >= 2 && others.length === 1 && !hasBury && author !== s.user_pub
      })
      if (!voto) continue
      const sem = computeRanking({ ...input, spreads: input.spreads.filter((s) => s !== voto) })
      expect(sem.posts.get(voto.post_id)!.scoreBase).not.toBeCloseTo(out.posts.get(voto.post_id)!.scoreBase, 6)
      mudou++
    }
    expect(mudou).toBeGreaterThan(10)
  })
})

// ════════════════════════════════════════════════════════════════════
// (b) DRIFT sobe / SINK desce — como PROPRIEDADE, não só como exemplo
// ════════════════════════════════════════════════════════════════════
describe('QA-R (b) monotonia de DRIFT e SINK', () => {
  /** Para cada rede, escolhe (post, votante apto sem ação nele) e acrescenta 1 voto. */
  const trials = (kind: 'spread' | 'bury') => {
    const deltas: { seed: number; delta: number; w: number }[] = []
    for (let seed = 1; seed <= 80; seed++) {
      const input = randomNet(seed)
      const out = computeRanking(input)
      const rand = rng(seed * 7)
      const voters = [...out.weights.entries()].filter(([u, w]) => w >= VOTE_MIN_WEIGHT && (out.antiquity.get(u) ?? 0) >= 2).map(([u]) => u)
      if (voters.length === 0) continue
      const u = voters[Math.floor(rand() * voters.length)]!
      const p = input.posts.find(
        (p) =>
          p.author_pub !== u &&
          !input.spreads.some((s) => s.post_id === p.id && s.user_pub === u) &&
          !input.buries.some((b) => b.post_id === p.id && b.user_pub === u),
      )
      if (!p) continue
      const act = { post_id: p.id, user_pub: u, created_at: NOW, event_id: evId() }
      const next = computeRanking(
        kind === 'spread' ? { ...input, spreads: [...input.spreads, act] } : { ...input, buries: [...input.buries, act] },
      )
      deltas.push({ seed, delta: next.posts.get(p.id)!.scoreBase - out.posts.get(p.id)!.scoreBase, w: out.weights.get(u)! })
    }
    return deltas
  }

  it('PROVA: acrescentar um DRIFT de quem pode votar SEMPRE sobe o scoreBase do post (80 redes)', () => {
    const d = trials('spread')
    expect(d.length).toBeGreaterThan(40)
    for (const x of d) expect(x.delta).toBeGreaterThan(0)
  })

  it('PROVA: acrescentar um SINK de quem pode votar SEMPRE desce o scoreBase do post (80 redes)', () => {
    const d = trials('bury')
    expect(d.length).toBeGreaterThan(40)
    for (const x of d) expect(x.delta).toBeLessThan(0)
  })

  it('CONTRAPROVA: DRIFT/SINK de quem NÃO pode votar (peso < 4 ou < 2 semanas de âncora) não mexe em nenhum score', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const input = randomNet(seed)
      const out = computeRanking(input)
      const novato = npub(`novato_${seed}`)
      const alvo = input.posts[0]!
      const next = computeRanking({
        ...input,
        anchors: new Map([...input.anchors, [novato, NOW - 10 * DAY]]), // 1,4 semana
        spreads: [...input.spreads, { post_id: alvo.id, user_pub: novato, created_at: NOW, event_id: evId() }],
        buries: [...input.buries, { post_id: input.posts[1]!.id, user_pub: novato, created_at: NOW, event_id: evId() }],
      })
      for (const [id, r] of out.posts) expect(next.posts.get(id)!.scoreBase).toBeCloseTo(r.scoreBase, 9)
    }
  })
})

// ════════════════════════════════════════════════════════════════════
// (e) VOLUME
// ════════════════════════════════════════════════════════════════════
describe('QA-R (e) volume alto', () => {
  it('PROVA: 3.000 pessoas, 6.000 posts, 40.000 ações — converge, é determinístico sob permutação e cabe no tempo', () => {
    const rand = rng(2026)
    const people = Array.from({ length: 3000 }, (_, i) => npub(`vol_${i}`))
    const anchors = new Map<string, number>()
    for (const p of people) if (rand() < 0.5) anchors.set(p, NOW - Math.floor(rand() * 500) * DAY)
    const posts = Array.from({ length: 6000 }, (_, i) => ({ id: `vpost_${i}`, author_pub: people[i % people.length]!, created_at: NOW - Math.floor(rand() * 96) * HOUR }))
    const spreads: RankingAction[] = []
    const buries: RankingAction[] = []
    const comments: RankingInput['comments'][number][] = []
    for (let k = 0; k < 40_000; k++) {
      const a = { post_id: posts[Math.floor(rand() * posts.length)]!.id, user_pub: people[Math.floor(rand() * people.length)]!, created_at: NOW - Math.floor(rand() * 96 * HOUR), event_id: evId() }
      const r = rand()
      if (r < 0.6) spreads.push(a)
      else if (r < 0.8) buries.push(a)
      else comments.push({ post_id: a.post_id, author_pub: a.user_pub, hidden: false })
    }
    const input: RankingInput = { nowMs: NOW_MS, posts, spreads, buries, comments, reports: [], users: people.map((p) => ({ npub: p, last_active: NOW - DAY })), anchors }
    const t0 = performance.now()
    const out = computeRanking(input)
    const ms = performance.now() - t0
    const out2 = computeRanking(permuted(input, rng(5)))
    expect(canon(out2)).toEqual(canon(out))
    // Evidência para o relatório: tempo da 1ª execução.
    console.info(`[qa-algoritmos] volume: 3000 pessoas / 6000 posts / 40000 ações → ${ms.toFixed(0)} ms`)
    expect(ms).toBeLessThan(20_000)
    for (const w of out.weights.values()) {
      expect(Number.isFinite(w)).toBe(true)
      expect(w).toBeGreaterThanOrEqual(0)
      expect(w).toBeLessThanOrEqual(100)
    }
    // contração: Σ pesos ≤ Σ antiguidade / (1 − ENDORSE_BUDGET)
    let sw = 0
    let sa = 0
    for (const [u, w] of out.weights) {
      sw += w
      sa += out.antiquity.get(u) ?? 0
    }
    expect(sw).toBeLessThanOrEqual(sa / (1 - ENDORSE_BUDGET) + 1e-6)
  }, 120_000)
})

// ════════════════════════════════════════════════════════════════════
// (e) SYBIL — ataques descritos no BACKLOG / known-limitations / auditoria
// ════════════════════════════════════════════════════════════════════
describe('QA-R (e) ataques Sybil em escala', () => {
  const base = (extra: Partial<RankingInput>): RankingInput => ({
    nowMs: NOW_MS,
    posts: [],
    spreads: [],
    buries: [],
    comments: [],
    reports: [],
    users: [],
    anchors: new Map(),
    ...extra,
  })

  it('PROVA: fazenda de 10.000 chaves sem âncora + 2.000 ancoradas há 1 semana espalhando um post → scoreBase 0', () => {
    const alvo = { id: 'alvo', author_pub: npub('dono'), created_at: NOW - HOUR }
    const farm = Array.from({ length: 12_000 }, (_, i) => npub(`farm_${i}`))
    const anchors = new Map(farm.slice(10_000).map((f) => [f, NOW - 7 * DAY] as [string, number]))
    const out = computeRanking(
      base({
        posts: [alvo],
        spreads: farm.map((f) => ({ post_id: 'alvo', user_pub: f, created_at: NOW, event_id: evId() })),
        users: farm.map((f) => ({ npub: f, last_active: NOW })),
        anchors,
      }),
    )
    // RS-02: o "N espalharam" do card conta só DRIFT que vale → 0
    expect(out.posts.get('alvo')!.spreads).toBe(0)
    expect(out.posts.get('alvo')!.scoreBase).toBe(0)
    expect(out.weights.get(npub('dono'))).toBe(0)
  })

  it('PROVA (A18, concentrador): 4.700 chaves ancoradas há 1 dia endossando um concentrador não lhe dão peso; CONTRAPROVA: 10 veteranos dão', () => {
    const conc = npub('concentrador')
    const keys = Array.from({ length: 4700 }, (_, i) => npub(`k1d_${i}`))
    const postsC = Array.from({ length: 5 }, (_, i) => ({ id: `c_${i}`, author_pub: conc, created_at: NOW - HOUR }))
    const anchors = new Map<string, number>([[conc, NOW - DAY], ...keys.map((k) => [k, NOW - DAY] as [string, number])])
    const spreads = keys.flatMap((k) => postsC.map((p) => ({ post_id: p.id, user_pub: k, created_at: NOW, event_id: evId() })))
    const out = computeRanking(base({ posts: postsC, spreads, anchors, users: [...keys, conc].map((n) => ({ npub: n, last_active: NOW })) }))
    expect(out.weights.get(conc)!).toBeLessThan(0.2) // só a antiguidade própria (≤ 1/7)

    const vets = Array.from({ length: 10 }, (_, i) => npub(`vet_${i}`))
    const anchors2 = new Map([...anchors, ...vets.map((v) => [v, NOW - 300 * DAY] as [string, number])])
    const spreads2 = [...spreads, ...vets.map((v) => ({ post_id: 'c_0', user_pub: v, created_at: NOW, event_id: evId() }))]
    const out2 = computeRanking(base({ posts: postsC, spreads: spreads2, anchors: anchors2, users: [...keys, conc, ...vets].map((n) => ({ npub: n, last_active: NOW })) }))
    expect(out2.weights.get(conc)!).toBeGreaterThan(30)
  })

  it('PROVA: brigada de denúncia de chaves com peso ≥ 20 mas só 5 semanas de âncora não modera; CONTRAPROVA: as mesmas com 9 semanas moderam', () => {
    const run = (brigadeWeeks: number) => {
      const alvo = { id: 'alvo', author_pub: npub('honesto'), created_at: NOW - HOUR }
      const brigade = Array.from({ length: 10 }, (_, i) => npub(`brig_${i}`))
      // Cada membro da brigada é endossado por 4 veteranos exclusivos (peso +16).
      const vets = brigade.flatMap((b, i) => Array.from({ length: 4 }, (_, k) => ({ v: npub(`bv_${i}_${k}`), b })))
      const bPosts = brigade.map((b) => ({ id: `bp_${b}`, author_pub: b, created_at: NOW - HOUR }))
      const anchors = new Map<string, number>([
        ...brigade.map((b) => [b, NOW - brigadeWeeks * 7 * DAY - DAY] as [string, number]),
        ...vets.map(({ v }) => [v, NOW - 300 * DAY] as [string, number]),
        [npub('honesto'), NOW - 300 * DAY],
      ])
      const out = computeRanking(
        base({
          posts: [alvo, ...bPosts],
          spreads: vets.map(({ v, b }) => ({ post_id: `bp_${b}`, user_pub: v, created_at: NOW, event_id: evId() })),
          reports: brigade.map((b) => ({ post_id: 'alvo', reporter_pub: b, reason: 'illegal' as const, created_at: NOW })),
          anchors,
          users: [...brigade, ...vets.map((x) => x.v), npub('honesto')].map((n) => ({ npub: n, last_active: NOW })),
        }),
      )
      return { moderated: out.posts.get('alvo')!.moderated, w: out.weights.get(brigade[0]!)! }
    }
    const jovem = run(5)
    expect(jovem.w).toBeGreaterThanOrEqual(20)
    expect(jovem.moderated).toBe(false)
    const madura = run(9)
    expect(madura.moderated).toBe(true)
  })

  it('PROVA (contração): anel de 500 chaves ancoradas há 3 semanas espalhando-se em círculo — peso total ≤ 2× a antiguidade real do anel', () => {
    const ring = Array.from({ length: 500 }, (_, i) => npub(`ring_${i}`))
    const posts = ring.map((r) => ({ id: `rp_${r}`, author_pub: r, created_at: NOW - HOUR }))
    const spreads = ring.flatMap((r, i) =>
      [1, 2, 3].map((d) => ({ post_id: `rp_${ring[(i + d) % ring.length]}`, user_pub: r, created_at: NOW, event_id: evId() })),
    )
    const anchors = new Map(ring.map((r) => [r, NOW - 21 * DAY] as [string, number]))
    const out = computeRanking(base({ posts, spreads, anchors, users: ring.map((n) => ({ npub: n, last_active: NOW })) }))
    let sw = 0
    let sa = 0
    for (const r of ring) {
      sw += out.weights.get(r)!
      sa += out.antiquity.get(r)!
    }
    expect(sw).toBeLessThanOrEqual(2 * sa + 1e-6)
    expect(Math.max(...ring.map((r) => out.weights.get(r)!))).toBeLessThan(7)
  })

  it('OBSERVAÇÃO: o motor puro NÃO deduplica denúncias repetidas do mesmo reporter — quem garante é o UNIQUE(post_id, reporter_pub) do SQLite', () => {
    const alvo = { id: 'alvo', author_pub: npub('honesto'), created_at: NOW - HOUR }
    const vet = npub('vet_rep')
    // Aval independente (QA RS-03b): 2 pessoas de fora (~21 semanas)
    // espalham 1 post do veterano (36 semanas) → peso ≈ 40, 0,8 pt.
    const avals = [npub('aval_a'), npub('aval_b')]
    const anchors = new Map<string, number>([[vet, NOW - 252 * DAY], ...avals.map((a) => [a, NOW - 150 * DAY] as [string, number])])
    const own = { id: 'do-vet', author_pub: vet, created_at: NOW - DAY }
    const spreads = avals.map((a) => ({ post_id: own.id, user_pub: a, created_at: NOW - DAY, event_id: evId() }))
    const reps = Array.from({ length: 3 }, () => ({ post_id: 'alvo', reporter_pub: vet, reason: 'illegal' as const, created_at: NOW }))
    const um = computeRanking(base({ posts: [alvo, own], spreads, reports: reps.slice(0, 1), anchors, users: [{ npub: vet, last_active: NOW }] }))
    const tres = computeRanking(base({ posts: [alvo, own], spreads, reports: reps, anchors, users: [{ npub: vet, last_active: NOW }] }))
    expect(um.posts.get('alvo')!.moderated).toBe(false) // 1 × 0,8 < 3
    expect(tres.posts.get('alvo')!.moderated).toBe(false) // 3 × 0,8 = 2,4 < 3 — ainda não…
    const quatro = computeRanking(base({ posts: [alvo, own], spreads, reports: [...reps, reps[0]!], anchors, users: [{ npub: vet, last_active: NOW }] }))
    expect(quatro.posts.get('alvo')!.moderated).toBe(true) // …mas 4 cópias (3,2) moderam com UMA pessoa
  })
})
