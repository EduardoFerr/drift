/**
 * Um K só para Mapa, Caminho, card e Perfil (revisão técnica, 2026-12-11):
 * o Perfil tinha a própria constante 3 e divergiria na primeira mudança.
 */
import { describe, expect, it } from 'vitest'
import { K_ANON } from '../src/lib/map-places'
import { MIN_PEOPLE_PER_CITY } from '../src/components/Profile/profile-data'

describe('k-anonimato · valor único', () => {
  it('Perfil usa o mesmo K do Mapa', () => {
    expect(MIN_PEOPLE_PER_CITY).toBe(K_ANON)
  })
  it('K continua 3 (decisão mantida)', () => {
    expect(K_ANON).toBe(3)
  })
})
