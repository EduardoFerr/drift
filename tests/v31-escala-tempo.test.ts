/**
 * Escala de tempo para testes manuais (src/config/time-scale.ts).
 *
 * Uma variável (`VITE_DRIFT_TIME_SCALE`, só em dev) encolhe na mesma
 * proporção as durações de REGRA do app; o relógio (`Date.now()`,
 * `created_at`) continua real. Com escala S, D do app = D/S real.
 *
 * - PROVA: com S=168, a janela de 48 h do Boca a boca fecha em ~17 min
 *   reais, a antiguidade de 2 semanas chega em 2 h reais e `weightEpoch`
 *   vira a cada ~8,6 min.
 * - CONTRAPROVA: sem variável (e com S=1) todos os valores são os números
 *   literais da main — nada muda para quem não liga a escala.
 * - SEGURANÇA: em produção a escala é 1 mesmo com a variável definida;
 *   valores inválidos viram 1; há teto.
 *
 * Cada cenário recarrega os módulos (`vi.resetModules`) com o ambiente
 * trocado por `vi.stubEnv`, porque as constantes são lidas no import.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

// Importar weight/ranking/feed não pode subir o worker SQLite.
vi.mock('../src/lib/db', () => ({
  db: { exec: vi.fn(), run: vi.fn(), get: vi.fn() },
}))

const MIN = 60
const H = 3600
const DAY_MS = 86_400_000
const WEEK_MS = 7 * DAY_MS

/** Carrega os módulos com o ambiente pedido. `scale` undefined = sem variável. */
async function load(scale: string | undefined, mode: 'dev' | 'prod' = 'dev') {
  vi.resetModules()
  vi.unstubAllEnvs()
  if (scale !== undefined) vi.stubEnv('VITE_DRIFT_TIME_SCALE', scale)
  if (mode === 'prod') {
    vi.stubEnv('DEV', false)
    vi.stubEnv('PROD', true)
    vi.stubEnv('MODE', 'production')
  }
  const ts = await import('../src/config/time-scale')
  const constants = await import('../src/config/constants')
  const contagion = await import('../src/lib/contagion')
  const weight = await import('../src/lib/weight')
  const ranking = await import('../src/lib/ranking')
  const scoring = await import('../src/lib/scoring')
  const feed = await import('../src/lib/feed')
  const mapView = await import('../src/lib/map-view')
  const trust = await import('../src/lib/trust/constants')
  const format = await import('../src/lib/format')
  const activity = await import('../src/lib/activity')
  const postPath = await import('../src/lib/post-path')
  return { ts, constants, contagion, weight, ranking, scoring, feed, mapView, trust, format, activity, postPath }
}

type Mods = Awaited<ReturnType<typeof load>>

const HEX = (c: string) => c.repeat(64)
const VIEWER = HEX('v')
const ANA = HEX('a') // seguida, vínculo conquistado (0,8 ≥ limiar)
const ZE = HEX('z') // autor desconhecido

/** Boca a boca: Ana deu DRIFT em post de Zé em t0; o post passa `ageSec` depois? */
function passesAfter(m: Mods, ageSec: number): boolean {
  const t0 = 1_800_000_000
  const out = m.contagion.computeContagion({
    viewer: VIEWER,
    nowSec: t0 + ageSec,
    follows: new Set([ANA]),
    earned: new Map([[ANA, 1]]),
    strikes: new Map(),
    actions: [{ postId: 'p1', actor: ANA, kind: 'spread', createdAt: t0 }],
    reports: [],
    posts: [{ id: 'p1', author: ZE, createdAt: t0 }],
  })
  return out.get('p1')?.pass ?? false
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

// ─── PROVA ──────────────────────────────────────────────────────────────

describe('PROVA · escala 168 (1 semana do app = 1 h real)', () => {
  it('a escala ativa é 168', async () => {
    const m = await load('168')
    expect(m.ts.TIME_SCALE).toBe(168)
  })

  it('Boca a boca: a janela de 48 h do DRIFT fecha em ~17 min reais', async () => {
    const m = await load('168')
    // 48 h / 168 = 1028,57 s ≈ 17,1 min
    expect(m.contagion.CONTAGION.SPREAD_WINDOW_S).toBeCloseTo((48 * H) / 168, 9)
    expect(m.contagion.CONTAGION.SPREAD_WINDOW_S / MIN).toBeCloseTo(17.14, 2)
    expect(passesAfter(m, 17 * MIN)).toBe(true)
    expect(passesAfter(m, 18 * MIN)).toBe(false)
    // As outras janelas encolhem na mesma proporção.
    expect(m.contagion.CONTAGION.DIRECT_WINDOW_S).toBeCloseTo((72 * H) / 168, 9)
    expect(m.contagion.CONTAGION.REPORT_WINDOW_S).toBeCloseTo((14 * 86400) / 168, 9) // 2 h
    expect(m.contagion.CONTAGION.POST_MAX_AGE_S).toBeCloseTo((96 * H) / 168, 9)
    expect(m.feed.UNSEEN_DIRECT_WINDOW_S).toBe(m.contagion.CONTAGION.DIRECT_WINDOW_S)
  })

  it('antiguidade de 2 semanas é atingida em 2 h reais (e conta em "espalharam")', async () => {
    const m = await load('168')
    const anchor = 1_800_000_000_000
    expect(m.constants.MS_PER_WEEK).toBe(H * 1000)
    expect(m.weight.calculateAntiquity(anchor, anchor + 2 * H * 1000)).toBeCloseTo(2, 9)
    expect(m.weight.calculateAntiquity(anchor, anchor + 2 * H * 1000 - 60_000)).toBeLessThan(2)
    // Regra de quem conta: peso ≥ 4 e antiguidade ≥ 2 semanas.
    expect(m.ranking.countsAsSupport(4, m.weight.calculateAntiquity(anchor, anchor + 2 * H * 1000))).toBe(true)
    expect(m.ranking.countsAsSupport(4, m.weight.calculateAntiquity(anchor, anchor + 119 * MIN * 1000))).toBe(false)
  })

  it('weightEpoch vira a cada ~8,6 min reais (1 dia do app)', async () => {
    const m = await load('168')
    const step = DAY_MS / 168 // 514 285,71 ms
    expect(step / 60_000).toBeCloseTo(8.57, 2)
    const t = 1_800_000_000_000
    const e0 = m.ranking.weightEpoch(t)
    expect(m.ranking.weightEpoch(e0 + step - 1)).toBe(e0)
    expect(m.ranking.weightEpoch(e0 + step + 1) - e0).toBeCloseTo(step, 3)
    // Em 1 h real cabem 7 viradas (uma semana do app).
    const epochs = new Set<number>()
    for (let s = 0; s < H * 1000; s += 10_000) epochs.add(m.ranking.weightEpoch(e0 + s))
    expect(epochs.size).toBe(7)
  })

  it('decaimento do feed e "há N h" usam a hora do app', async () => {
    const m = await load('168')
    const created = 1_800_000_000
    // 1 h do app = 3600/168 s reais ≈ 21,4 s; 2 h do app ≈ 42,9 s.
    const realTwoAppHours = (2 * H) / 168
    expect(m.scoring.calculateScore(100, 0, created, created + realTwoAppHours)).toBeCloseTo(
      m.scoring.calculateScore(100, 0, created, created) / m.scoring.decayDivisor(2) * m.scoring.decayDivisor(0),
      9,
    )
    expect(m.format.timeAgo(created, created + 43)).toBe('2h') // 43 s reais × 168 = 2 h 0 min do app
    expect(m.activity.shortAgo(created, created + 43)).toBe('2 h')
    expect(m.postPath.formatDuration(43)).toBe('2 horas')
  })
})

// ─── CONTRAPROVA ────────────────────────────────────────────────────────

/** Números literais da main (antes da escala). */
function expectMainValues(m: Mods) {
  expect(m.ts.TIME_SCALE).toBe(1)
  expect(m.constants.MS_PER_DAY).toBe(86_400_000)
  expect(m.constants.MS_PER_DAY_30).toBe(2_592_000_000)
  expect(m.constants.MS_PER_WEEK).toBe(604_800_000)
  expect(m.constants.REPORT_DECAY_HALF_LIFE_MS).toBe(172_800_000)
  expect(m.contagion.CONTAGION.SPREAD_WINDOW_S).toBe(172_800)
  expect(m.contagion.CONTAGION.DIRECT_WINDOW_S).toBe(259_200)
  expect(m.contagion.CONTAGION.REPORT_WINDOW_S).toBe(1_209_600)
  expect(m.contagion.CONTAGION.POST_MAX_AGE_S).toBe(345_600)
  expect(m.feed.UNSEEN_DIRECT_WINDOW_S).toBe(259_200)
  expect(m.mapView.DAY_SEC).toBe(86_400)
  expect(m.trust.PPR_DECAY.HALF_LIFE_MS).toBe(2_592_000_000)
  // Comportamento: 18 min e 47 h59 ainda dentro; 48 h + 1 s fora.
  expect(passesAfter(m, 18 * MIN)).toBe(true)
  expect(passesAfter(m, 48 * H)).toBe(true)
  expect(passesAfter(m, 48 * H + 1)).toBe(false)
  // Antiguidade: 2 h reais não são 2 semanas; 2 semanas reais são.
  const anchor = 1_800_000_000_000
  expect(m.weight.calculateAntiquity(anchor, anchor + 2 * H * 1000)).toBeLessThan(0.02)
  expect(m.weight.calculateAntiquity(anchor, anchor + 2 * WEEK_MS)).toBe(2)
  // weightEpoch = início do dia UTC.
  expect(m.ranking.weightEpoch(1_800_000_123_456)).toBe(Math.floor(1_800_000_123_456 / DAY_MS) * DAY_MS)
  expect(m.ranking.weightEpoch(1_800_000_123_456)).toBe(1_799_971_200_000)
  // Decaimento: 2 h reais = 2 h do app.
  expect(m.scoring.calculateScore(100, 0, 1_800_000_000, 1_800_000_000 + 2 * H)).toBeCloseTo(
    m.scoring.calculateScore(100, 0, 1_800_000_000, 1_800_000_000) * m.scoring.decayDivisor(0) / m.scoring.decayDivisor(2),
    9,
  )
  // Exibição idêntica.
  expect(m.format.timeAgo(1_800_000_000, 1_800_000_043)).toBe('43s')
  expect(m.format.timeAgo(1_800_000_000, 1_800_000_000 + 2 * H)).toBe('2h')
  expect(m.activity.shortAgo(1_800_000_000, 1_800_000_000 + 3 * H)).toBe('3 h')
  expect(m.postPath.formatDuration(9 * H)).toBe('9 horas')
  expect(m.ts.scaledMs(123.456)).toBe(123.456)
  expect(m.ts.scaledSec(7)).toBe(7)
  expect(m.ts.appElapsed(42)).toBe(42)
}

describe('CONTRAPROVA · sem escala, tudo igual à main', () => {
  it('sem variável', async () => {
    expectMainValues(await load(undefined))
  })
  it('com VITE_DRIFT_TIME_SCALE=1', async () => {
    expectMainValues(await load('1'))
  })
})

// ─── SEGURANÇA ──────────────────────────────────────────────────────────

describe('SEGURANÇA · produção e valores inválidos', () => {
  it('em produção a escala é 1 mesmo com a variável definida', async () => {
    const m = await load('168', 'prod')
    expect(import.meta.env.PROD).toBe(true)
    expectMainValues(m)
  })

  it('regra pura: fora de dev → 1', async () => {
    const { resolveTimeScale } = await import('../src/config/time-scale')
    expect(resolveTimeScale({ DEV: false, PROD: true, raw: '168' })).toBe(1)
    expect(resolveTimeScale({ DEV: true, PROD: true, raw: '168' })).toBe(1)
    expect(resolveTimeScale({ DEV: undefined, raw: '168' })).toBe(1)
    expect(resolveTimeScale({ DEV: true, PROD: false, raw: '168' })).toBe(168)
  })

  it.each(['', '  ', '0', '-5', 'abc', 'NaN', 'Infinity', '1e3', '0x10', '168h', '0.0'])(
    'valor inválido %j → 1',
    async (raw) => {
      const { resolveTimeScale } = await import('../src/config/time-scale')
      expect(resolveTimeScale({ DEV: true, PROD: false, raw })).toBe(1)
    },
  )

  it('teto: acima de 10 080 (1 semana = 1 min) fica no teto', async () => {
    const { resolveTimeScale, MAX_TIME_SCALE } = await import('../src/config/time-scale')
    expect(MAX_TIME_SCALE).toBe(10_080)
    expect(resolveTimeScale({ DEV: true, PROD: false, raw: '999999' })).toBe(10_080)
    expect(resolveTimeScale({ DEV: true, PROD: false, raw: '2.5' })).toBe(2.5)
  })

  it('valor inválido no ambiente de dev também cai para 1', async () => {
    expectMainValues(await load('-168'))
  })
})
