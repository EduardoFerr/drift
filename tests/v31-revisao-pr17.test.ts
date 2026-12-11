/**
 * Revisão do PR #17 (exercício em produção): o que a revisão encontrou.
 *  1–2. Conta nova nunca é pai (ponto de partida) da linha de quem conta —
 *       nem no Global/Sua rede, nem em Este post (tempo/lugar ou seguir).
 *  3.   Atividade: a linha de apoio usa o nome inteiro, não o primeiro.
 *  4.   Ajustes: teste de alcance mais novo que a falha do WebSocket vale.
 */
import { describe, it, expect } from 'vitest'
import { derivePostPath, type PathInput } from '../src/lib/post-path'
import { deriveAreaMap, postMapModel, type AreaSpreadInput } from '../src/lib/map-view'
import { activityDetail, type ActivityItem } from '../src/lib/activity'
import { relayOk } from '../src/lib/relay-status'
import { PROBE_CACHE_TTL_MS } from '../src/lib/relay-probe'

const T0 = 1_700_000_000
const SP = { lat: -23.55, lng: -46.63 }
// Conta nova em outro estado (Juiz de Fora, MG), mais perto de Niterói
// que São Paulo: sem a correção ela viraria o pai de quem conta.
const RJ = { lat: -21.76, lng: -43.35 }
const NITEROI = { lat: -22.88, lng: -43.10 }

describe('conta nova não é pai de quem conta (Este post)', () => {
  const base: PathInput = {
    post: { id: 'p1', authorPub: 'autor', createdAt: T0, location: SP },
    spreads: [{ pub: 'conta', createdAt: T0 + 600, location: NITEROI }],
    comments: [],
    follows: [],
  }
  const withNew = (follows: PathInput['follows'] = []): PathInput => ({
    ...base,
    follows,
    spreads: [...base.spreads, { pub: 'nova', createdAt: T0 + 60, location: RJ, faint: true }],
  })

  it('por tempo e lugar: quem conta sai da origem, não do lugar da conta nova', () => {
    const path = derivePostPath(base)
    const draw = derivePostPath(withNew())
    const conta = draw.people.find((p) => p.pub === 'conta')!
    expect(draw.people[conta.parent!]!.pub).toBe('autor')
    const model = postMapModel(path, T0 + 3600, draw)
    const solid = model.arcs.filter((a) => !a.faint)
    const faint = model.arcs.filter((a) => a.faint)
    expect(solid.map((a) => `${a.from.key}>${a.to.key}`)).toEqual(path.edges.map((e) => `${e.from.key}>${e.to.key}`))
    expect(faint).toHaveLength(1)
  })

  it('por laço de seguir: seguir a conta nova não a faz pai de quem conta', () => {
    const draw = derivePostPath(withNew([['conta', 'nova']]))
    const conta = draw.people.find((p) => p.pub === 'conta')!
    expect(draw.people[conta.parent!]!.pub).toBe('autor')
  })

  it('conta nova ainda pode sair de quem conta', () => {
    const draw = derivePostPath({
      ...base,
      spreads: [...base.spreads, { pub: 'nova', createdAt: T0 + 900, location: RJ, faint: true }],
    })
    const nova = draw.people.find((p) => p.pub === 'nova')!
    expect(draw.people[nova.parent!]!.pub).toBe('conta')
  })
})

describe('conta nova não é pai de quem conta (Global / Sua rede)', () => {
  const s = (spreaderPub: string, to: typeof SP, dt: number, counts: boolean): AreaSpreadInput => ({
    postId: 'p1', authorPub: 'autor', from: SP, spreaderPub, to, createdAt: T0 + dt, counts,
  })
  it('a linha cheia até o Rio sai de São Paulo, não de MG da conta nova', () => {
    const model = deriveAreaMap(
      [{ postId: 'p1', authorPub: 'autor', location: SP, createdAt: T0 }] as never,
      T0 + 3600,
      86400,
      [s('nova', RJ, 60, false), s('conta', NITEROI, 600, true)],
    )
    const solid = model.arcs.filter((a) => !a.faint)
    expect(solid).toHaveLength(1)
    expect(solid[0]!.from.key).toBe(model.arcs.find((a) => a.faint)!.from.key) // origem
    expect(solid[0]!.from.key).not.toBe(model.arcs.find((a) => a.faint)!.to.key) // não MG
  })
})

describe('Atividade: nome inteiro na linha de apoio', () => {
  it('"a partir de Teste QA 2", não "Teste"', () => {
    const item = { type: 'spread', actor: 'x', postId: 'p', at: T0, descendants: 0, place: null } as unknown as ActivityItem
    expect(activityDetail(item, () => 'Teste QA 2')).toContain('Teste QA 2')
  })
})

describe('Ajustes: teste mais novo que a falha do WebSocket', () => {
  const r = { lastOkAt: null, lastErr: null }
  const fail = 1_000_000
  it('falha depois do teste: fora', () => {
    expect(relayOk(r, { reachable: true, latencyMs: 50, at: fail - 1 }, { lastFailureAt: fail, lastSuccessAt: null })).toBe(false)
  })
  it('teste bem depois da falha (além do cache): respondendo', () => {
    expect(relayOk(r, { reachable: true, latencyMs: 50, at: fail + PROBE_CACHE_TTL_MS + 1 }, { lastFailureAt: fail, lastSuccessAt: null })).toBe(true)
  })
  it('teste que pode ter vindo do cache de antes da falha: fora', () => {
    expect(relayOk(r, { reachable: true, latencyMs: 50, at: fail + 1000 }, { lastFailureAt: fail, lastSuccessAt: null })).toBe(false)
  })
  it('teste sem hora: a falha vence (como antes)', () => {
    expect(relayOk(r, { reachable: true, latencyMs: 50 }, { lastFailureAt: fail, lastSuccessAt: null })).toBe(false)
  })
})
