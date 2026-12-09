// @vitest-environment jsdom
/**
 * Redesign v3.1 — leva 6, item 2 (F85–F86): Perfil 07a/07b, Editar 16d,
 * Estatísticas 16e.
 * Prova: sem kind 0 o nome é "anon…" + 6 últimos da chave; avatar https
 * é publicado (e renderizado sem referrer); 07a mostra alcance e "Seu
 * peso na rede"; 16e agrupa cidades com menos de 3 pessoas no país.
 * Contraprova: avatar http vira iniciais (identicon) e não é publicado;
 * nenhum número de sink no Perfil (sumiu o "↓ N").
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createElement } from 'react'
import { readFileSync } from 'node:fs'
import { render, cleanup } from '@testing-library/react'

vi.mock('../src/lib/db', () => ({
  db: { get: vi.fn(async () => null), exec: vi.fn(async () => []), run: vi.fn(async () => {}) },
}))

import { ProfileAvatar, isSafeAvatarUrl } from '../src/components/Profile/ProfileModal'
import { profileName, initialsOf, shortNpub } from '../src/components/Profile/profile-utils'
import { buildEditPayload } from '../src/components/Profile/EditProfileCard'
import { aggregateStats, MIN_PEOPLE_PER_CITY } from '../src/components/Profile/profile-data'
import { validateProfilePayload, PROFILE_LIMITS } from '../src/lib/profiles'

const PUB = '0123456789abcdef'.repeat(4)
const profile = readFileSync('src/components/Profile/ProfileModal.tsx', 'utf8')
const data = readFileSync('src/components/Profile/profile-data.ts', 'utf8')
const stats = readFileSync('src/components/Profile/ProfileStatsCard.tsx', 'utf8')
const edit = readFileSync('src/components/Profile/EditProfileCard.tsx', 'utf8')

afterEach(() => cleanup())

describe('leva 6 · Perfil — prova', () => {
  it('sem kind 0, nome = "anon…" + 6 últimos da chave (não mudou)', () => {
    expect(profileName(null, PUB)).toBe(`anon…${PUB.slice(-6)}`)
    expect(profileName({ displayName: '  ', name: null }, PUB)).toBe(`anon…${PUB.slice(-6)}`)
    expect(profileName({ displayName: 'Ana Ribeiro', name: null }, PUB)).toBe('Ana Ribeiro')
    expect(initialsOf({ displayName: 'Ana Ribeiro', name: null }, PUB)).toBe('AR')
  })

  it('avatar https é publicado e renderizado sem referrer', () => {
    const payload = buildEditPayload({ displayName: '', about: '', picture: 'https://x.org/a.jpg', nip05: '' })
    expect(validateProfilePayload(payload)).toEqual([])
    expect(payload.picture).toBe('https://x.org/a.jpg')
    const { container } = render(
      createElement(ProfileAvatar, { metadata: { picture: 'https://x.org/a.jpg', displayName: 'Ana', name: null }, pub: PUB }),
    )
    const img = container.querySelector('img')
    expect(img?.getAttribute('src')).toBe('https://x.org/a.jpg')
    expect(img?.getAttribute('referrerpolicy')).toBe('no-referrer')
  })

  it('07a: alcance, "Seu peso na rede" (antiguidade/40, engajamento/60, partes) e entrada de Ajustes', () => {
    for (const s of ['espalharam seus posts', 'cidades', 'Seu peso na rede', 'de 40', 'de 60', 'por post. Só você vê.', 'Como é calculado ›', 'Editar perfil', 'Trocar identidade'])
      expect(profile).toContain(s)
    expect(profile).toMatch(/icon="engrenagem" label="Ajustes"/)
    expect(profile).toMatch(/value: 'lists', label: 'Listas'/)
  })

  it('07b: Seguir/Silenciar e os números de alcance da outra pessoa', () => {
    for (const s of ["'Seguir'", "'Silenciar'", 'posts chegaram a você', 'seus posts que espalhou']) expect(profile).toContain(s)
  })

  it('16d: bio 140 com contador, nip-05 e aviso de metadados públicos', () => {
    expect(PROFILE_LIMITS.about).toBe(140)
    expect(edit).toContain('PROFILE_LIMITS.about')
    expect(edit).toContain('Endereço verificado (nip-05)')
    expect(edit).toContain('A foto pode ter rosto ou local nos metadados.')
    expect(edit).toContain('só https')
  })

  it('16e: semanas por pessoas distintas e cidades com k ≥ 3 (abaixo disso vai para o país)', () => {
    const now = 100 * 7 * 86400
    const rows = [
      { spreader_pub: 'a', created_at: now - 10, city: 'Recife', country: 'Brasil' },
      { spreader_pub: 'b', created_at: now - 10, city: 'Recife', country: 'Brasil' },
      { spreader_pub: 'c', created_at: now - 10, city: 'Recife', country: 'Brasil' },
      { spreader_pub: 'a', created_at: now - 20, city: 'Recife', country: 'Brasil' },
      { spreader_pub: 'd', created_at: now - 8 * 86400, city: 'Olinda', country: 'Brasil' },
      { spreader_pub: 'e', created_at: now - 8 * 86400, city: 'Caruaru', country: 'Brasil' },
      { spreader_pub: 'f', created_at: now - 8 * 86400, city: 'Petrolina', country: 'Brasil' },
    ]
    const r = aggregateStats(rows, now)
    expect(r.weekly).toHaveLength(12)
    expect(r.weekly[11]).toBe(3)
    expect(r.weekly[10]).toBe(3)
    expect(MIN_PEOPLE_PER_CITY).toBe(3)
    expect(r.places).toEqual([
      { name: 'Brasil (país)', people: 3 },
      { name: 'Recife', people: 3 },
    ])
  })
})

describe('leva 6 · Perfil — contraprova', () => {
  it('avatar http vira iniciais (identicon) e não é publicado', () => {
    expect(isSafeAvatarUrl('http://x.org/a.jpg')).toBe(false)
    expect(isSafeAvatarUrl('javascript:alert(1)')).toBe(false)
    const { container } = render(
      createElement(ProfileAvatar, { metadata: { picture: 'http://x.org/a.jpg', displayName: 'Ana Ribeiro', name: null }, pub: PUB }),
    )
    expect(container.querySelector('img')).toBeNull()
    expect(container.textContent).toContain('AR')
    const payload = buildEditPayload({ displayName: '', about: '', picture: 'http://x.org/a.jpg', nip05: '' })
    expect(validateProfilePayload(payload).map((e) => e.field)).toContain('picture')
  })

  it('nenhum número de sink no Perfil, nas estatísticas nem nas consultas', () => {
    const strip = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"])\/\/.*$/gm, '$1')
    for (const src of [strip(profile), strip(stats)]) {
      expect(src).not.toMatch(/↓/)
      expect(src).not.toMatch(/\bsinks?\b|enterr/i)
      expect(src).not.toMatch(/buries|burie|bury/)
    }
    expect(strip(data)).not.toMatch(/buries|bury/i)
  })

  it('npub curto mostra começo e fim, não a chave inteira', () => {
    expect(shortNpub('npub1q8xaaaaaaaaaaaaaaaaaaaaaaaaaaaaa4k2m')).toBe('npub1q8x…4k2m')
  })
})
