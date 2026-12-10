/**
 * QA Redes Sociais (Docs/qa/qa-redes-sociais.md) — regras novas de
 * 2026-12 no motor puro (`ranking.ts`):
 *
 *  - RS-02: `spreads` (o "N espalharam" do card) conta só quem tem DRIFT
 *    que vale no score. Fazenda de chaves novas não fabrica prova social.
 *  - RS-03b: denúncia só conta com AVAL INDEPENDENTE — endosso de ≥ 2
 *    pessoas, ≥ 4 pontos, de quem NÃO denunciou o mesmo post. Tempo
 *    sozinho (chaves pré-envelhecidas) não modera; anel que se avaliza e
 *    denuncia junto também não.
 *  - RS-04: carência — o 1º post moderado não tira peso do autor.
 *  - RS-08: `reportMayCount` (aviso "ainda não conta" na denúncia).
 *
 * Cada regra tem PROVA e CONTRAPROVA (o caso legítimo continua valendo).
 */
import { describe, it, expect } from 'vitest'
import {
  computeRanking,
  countsAsSupport,
  reportMayCount,
  type RankingAction,
  type RankingInput,
  type RankingPost,
  type RankingReport,
} from '../src/lib/ranking'
import {
  MODERATION_PENALTY_GRACE,
  REPORT_MIN_INDEPENDENT_ENDORSEMENT,
  REPORT_MIN_INDEPENDENT_ENDORSERS,
} from '../src/lib/moderation'

const NOW = 1_790_000_000
const DAY = 86400
const W = (weeks: number) => NOW - weeks * 7 * DAY
let seq = 0
const act = (post_id: string, user_pub: string): RankingAction => ({
  post_id,
  user_pub,
  created_at: NOW - DAY,
  event_id: `e${++seq}`,
})
const rep = (post_id: string, reporter_pub: string, reason: RankingReport['reason'] = 'illegal'): RankingReport => ({
  post_id,
  reporter_pub,
  reason,
  created_at: NOW,
})

interface World {
  posts: RankingPost[]
  spreads: RankingAction[]
  reports: RankingReport[]
  anchors: Map<string, number>
}
const world = (): World => ({ posts: [], spreads: [], reports: [], anchors: new Map() })
const run = (w: World, extra: Partial<RankingInput> = {}) =>
  computeRanking({
    nowMs: NOW * 1000,
    posts: w.posts,
    spreads: w.spreads,
    buries: [],
    comments: [],
    reports: w.reports,
    users: [],
    anchors: w.anchors,
    ...extra,
  })

/** Identidade com âncora de `weeks` semanas e 1 post próprio. */
function person(w: World, name: string, weeks: number): string {
  w.anchors.set(name, W(weeks))
  w.posts.push({ id: `de-${name}`, author_pub: name, created_at: NOW - DAY })
  return `de-${name}`
}
/** `endorsers` espalham o post próprio de `who`. */
function vouch(w: World, who: string, endorsers: readonly string[]): void {
  for (const e of endorsers) w.spreads.push(act(`de-${who}`, e))
}

describe('RS-02 — o contador do card não conta apoio sem peso', () => {
  it('PROVA: 200 chaves novas espalham → spreads 0 e score 0', () => {
    const w = world()
    w.posts.push({ id: 'spam', author_pub: 'golpe', created_at: NOW - 3600 })
    for (let i = 0; i < 200; i++) w.spreads.push(act('spam', `farm${i}`))
    const p = run(w).posts.get('spam')!
    expect(p.spreads).toBe(0)
    expect(p.scoreBase).toBe(0)
  })

  it('CONTRAPROVA: 3 veteranos + 200 chaves novas → o card mostra 3 (quem conta)', () => {
    const w = world()
    w.posts.push({ id: 'p', author_pub: 'nina', created_at: NOW - 3600 })
    for (const v of ['v0', 'v1', 'v2']) {
      w.anchors.set(v, W(40))
      w.spreads.push(act('p', v))
    }
    for (let i = 0; i < 200; i++) w.spreads.push(act('p', `farm${i}`))
    const p = run(w).posts.get('p')!
    expect(p.spreads).toBe(3)
    expect(p.scoreBase).toBeGreaterThan(0)
  })

  it('a regra é a mesma do voto (peso ≥ 4 e 2 semanas de âncora)', () => {
    expect(countsAsSupport(40, 40)).toBe(true)
    expect(countsAsSupport(3.9, 40)).toBe(false)
    expect(countsAsSupport(60, 1)).toBe(false)
  })
})

describe('RS-03b — denúncia exige aval independente', () => {
  it('constantes da regra', () => {
    expect(REPORT_MIN_INDEPENDENT_ENDORSEMENT).toBe(4)
    expect(REPORT_MIN_INDEPENDENT_ENDORSERS).toBe(2)
  })

  it('PROVA: 6 veteranos de 40 semanas SEM engajamento não escondem nada (antes: 4 bastavam)', () => {
    const w = world()
    w.posts.push({ id: 'alvo', author_pub: 'vitima', created_at: NOW - 3600 })
    for (let i = 0; i < 6; i++) {
      person(w, `ins${i}`, 40)
      w.reports.push(rep('alvo', `ins${i}`))
    }
    const out = run(w)
    expect(out.weights.get('ins0')).toBeCloseTo(40, 0)
    expect(out.posts.get('alvo')!.moderated).toBe(false)
  })

  it('PROVA: anel de 8 veteranos que se espalha entre si e denuncia junto não se avaliza', () => {
    const w = world()
    const ring = Array.from({ length: 8 }, (_, i) => `anel${i}`)
    for (const r of ring) person(w, r, 40)
    for (const r of ring) vouch(w, r, ring.filter((x) => x !== r))
    w.posts.push({ id: 'alvo', author_pub: 'vitima', created_at: NOW - 3600 })
    for (const r of ring) w.reports.push(rep('alvo', r))
    const out = run(w)
    expect(out.weights.get('anel0')!).toBeGreaterThan(50)
    expect(out.posts.get('alvo')!.moderated).toBe(false)
  })

  it('PROVA: aval de UMA pessoa só não basta, mesmo com 4+ pontos', () => {
    const w = world()
    person(w, 'padrinho', 40)
    w.posts.push({ id: 'alvo', author_pub: 'vitima', created_at: NOW - 3600 })
    for (let i = 0; i < 5; i++) {
      person(w, `r${i}`, 40)
      vouch(w, `r${i}`, ['padrinho'])
      w.reports.push(rep('alvo', `r${i}`))
    }
    expect(run(w).posts.get('alvo')!.moderated).toBe(false)
  })

  it('CONTRAPROVA: 4 veteranos com aval real de 2 pessoas de fora escondem um post "illegal"', () => {
    const w = world()
    for (const a of ['fora0', 'fora1']) person(w, a, 40)
    w.posts.push({ id: 'alvo', author_pub: 'golpista', created_at: NOW - 3600 })
    for (let i = 0; i < 4; i++) {
      person(w, `r${i}`, 40)
      vouch(w, `r${i}`, ['fora0', 'fora1'])
      w.reports.push(rep('alvo', `r${i}`))
    }
    const out = run(w)
    expect(out.posts.get('alvo')!.moderated).toBe(true)
    expect(out.posts.get('alvo')!.score).toBe(-999)
  })

  it('CONTRAPROVA: denúncia legítima e diversa por spam (7 avalizados) modera', () => {
    const w = world()
    for (const a of ['fora0', 'fora1', 'fora2']) person(w, a, 40)
    w.posts.push({ id: 'alvo', author_pub: 'spammer', created_at: NOW - 3600 })
    for (let i = 0; i < 7; i++) {
      person(w, `r${i}`, 40)
      vouch(w, `r${i}`, ['fora0', 'fora1', 'fora2'])
      w.reports.push(rep('alvo', `r${i}`, 'spam'))
    }
    expect(run(w).posts.get('alvo')!.moderated).toBe(true)
  })

  it('o aval de quem co-denuncia não conta, mesmo vindo de fora do anel', () => {
    // fora0/fora1 avalizam r0..r3, mas TAMBÉM denunciam o mesmo post:
    // o endosso deles não serve de aval para esta denúncia.
    const w = world()
    for (const a of ['fora0', 'fora1']) person(w, a, 40)
    w.posts.push({ id: 'alvo', author_pub: 'vitima', created_at: NOW - 3600 })
    for (let i = 0; i < 4; i++) {
      person(w, `r${i}`, 40)
      vouch(w, `r${i}`, ['fora0', 'fora1'])
      w.reports.push(rep('alvo', `r${i}`))
    }
    w.reports.push(rep('alvo', 'fora0'), rep('alvo', 'fora1'))
    expect(run(w).posts.get('alvo')!.moderated).toBe(false)
  })
})

describe('RS-04 — carência da punição do autor', () => {
  const setup = (moderatedPosts: number) => {
    const w = world()
    w.anchors.set('autora', W(40))
    w.posts.push({ id: 'boa', author_pub: 'autora', created_at: NOW - DAY })
    for (let i = 0; i < 6; i++) {
      w.anchors.set(`fan${i}`, W(40))
      w.spreads.push(act('boa', `fan${i}`)) // +24
    }
    for (const a of ['fora0', 'fora1']) person(w, a, 40)
    const reps = Array.from({ length: 4 }, (_, i) => `r${i}`)
    for (const r of reps) {
      person(w, r, 40)
      vouch(w, r, ['fora0', 'fora1'])
    }
    for (let k = 0; k < moderatedPosts; k++) {
      w.posts.push({ id: `ruim${k}`, author_pub: 'autora', created_at: NOW - 3600 })
      for (const r of reps) w.reports.push(rep(`ruim${k}`, r))
    }
    return run(w)
  }

  it('constante', () => {
    expect(MODERATION_PENALTY_GRACE).toBe(1)
  })

  it('PROVA: 1 post moderado (pode ser difamação) não tira peso', () => {
    const out = setup(1)
    expect(out.posts.get('ruim0')!.moderated).toBe(true)
    expect(out.weights.get('autora')).toBeCloseTo(setup(0).weights.get('autora')!, 9)
    expect(out.weights.get('autora')!).toBeGreaterThan(60)
  })

  it('CONTRAPROVA: reincidência paga −15 por post a partir do 2º', () => {
    const base = setup(0).weights.get('autora')!
    expect(setup(2).weights.get('autora')).toBeCloseTo(base - 15, 9)
    // 3º: −30 no engajamento (24) → zera; a antiguidade fica (piso)
    const tres = setup(3)
    expect(tres.weights.get('autora')).toBeCloseTo(tres.antiquity.get('autora')!, 9)
  })
})

describe('RS-08 — aviso "sua denúncia ainda não conta"', () => {
  it('conta nova, só tempo, ou peso sem âncora: não conta', () => {
    expect(reportMayCount({ weight: 0, antiquity: 0, engagement: 0 })).toBe(false)
    expect(reportMayCount({ weight: 40, antiquity: 40, engagement: 0 })).toBe(false)
    expect(reportMayCount({ weight: 62, antiquity: 2, engagement: 60 })).toBe(false)
  })
  it('veterana com apoio de outras pessoas: pode contar', () => {
    expect(reportMayCount({ weight: 48, antiquity: 40, engagement: 8 })).toBe(true)
  })
})
