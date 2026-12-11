/**
 * Um K só para Mapa, Caminho, card e Perfil (revisão técnica, 2026-12-11):
 * o Perfil tinha a própria constante 3 e divergiria na primeira mudança.
 *
 * Contraprova embutida: o Mapa é simulado com outro K (7). Se o Perfil
 * voltar a ter um número próprio, ele continua 3 e este teste falha.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('../src/lib/map-places', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/map-places')>()),
  K_ANON: 7,
}))

describe('k-anonimato · valor único', () => {
  it('Perfil segue o K do Mapa (mesmo quando o K do Mapa muda)', async () => {
    const { MIN_PEOPLE_PER_CITY } = await import('../src/components/Profile/profile-data')
    expect(MIN_PEOPLE_PER_CITY).toBe(7)
  })
  it('K real continua 3 (decisão mantida)', async () => {
    const real = await vi.importActual<typeof import('../src/lib/map-places')>('../src/lib/map-places')
    expect(real.K_ANON).toBe(3)
  })
})
