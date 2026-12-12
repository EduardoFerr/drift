/**
 * Relógio do Mapa e do Caminho com a escala de tempo (dev).
 *
 * Achado do teste ×120: a duração saía em horas do app, mas os carimbos
 * ("08:45 publicou / 08:45 Diego / 08:45 Beto") usavam o relógio real, e três
 * Drifts com 21 h do app entre si pareciam simultâneos.
 *
 * - PROVA: com ×120, 12 min reais antes de agora = 24 h do app antes.
 * - CONTRAPROVA: com escala 1 as funções devolvem exatamente o de sempre.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/lib/db', () => ({ db: { exec: vi.fn(), run: vi.fn(), get: vi.fn() } }))

async function load(scale: string | undefined) {
  vi.resetModules()
  vi.unstubAllEnvs()
  if (scale !== undefined) vi.stubEnv('VITE_DRIFT_TIME_SCALE', scale)
  return import('../src/lib/map-view')
}
afterEach(() => vi.unstubAllEnvs())

const NOW = Math.floor(new Date(2026, 11, 12, 12, 0, 0).getTime() / 1000)

describe('carimbos de hora com a escala de tempo', () => {
  it('×120: Drifts com horas do app entre si deixam de parecer simultâneos', async () => {
    const m = await load('120')
    const publicou = NOW - 12 * 60 // 12 min reais = 24 h do app
    const drift = NOW - 90 // 1,5 min reais = 3 h do app
    expect(m.dayParts(publicou, NOW)).toEqual({ day: 'ontem', time: '12:00' })
    expect(m.dayParts(drift, NOW)).toEqual({ day: null, time: '09:00' })
    expect(m.hhmm(drift, NOW)).toBe('09:00')
    expect(m.dayTime(publicou, NOW)).toBe('ontem 12:00')
  })

  it('×120: agora continua sendo agora', async () => {
    const m = await load('120')
    expect(m.dayParts(NOW, NOW)).toEqual({ day: null, time: '12:00' })
  })

  it('escala 1 (e sem variável): idêntico ao relógio real', async () => {
    for (const s of [undefined, '1']) {
      const m = await load(s)
      const at = NOW - 90
      expect(m.hhmm(at, NOW)).toBe('11:58')
      expect(m.dayParts(at, NOW)).toEqual({ day: null, time: '11:58' })
      expect(m.dayParts(NOW - 86_400, NOW)).toEqual({ day: 'ontem', time: '12:00' })
    }
  })
})
