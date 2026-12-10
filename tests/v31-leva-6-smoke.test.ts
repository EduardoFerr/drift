// @vitest-environment jsdom
/**
 * Redesign v3.1 — leva 6: as telas novas montam sem erro (Ajustes 09,
 * Perfil 07a/07b, Rede 10a, Pessoas e listas 16b, Editar 16d, Estatísticas 16e).
 * Prova: textos-chave do design na tela. Contraprova: nenhum número de
 * sink nem "Contágio" visível.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createElement } from 'react'
import { render, cleanup, act, screen, fireEvent } from '@testing-library/react'

vi.mock('../src/lib/db', () => ({
  db: { get: vi.fn(async () => null), exec: vi.fn(async () => []), run: vi.fn(async () => {}) },
}))

import { SettingsHome } from '../src/components/Settings/SettingsHome'
import { usePrefsStore } from '../src/lib/prefs'
import { ProfileScreen } from '../src/components/Profile/ProfileModal'
import { NetworkScreen } from '../src/components/Settings/NetworkScreen'
import { LocalListsSettings } from '../src/components/Settings/LocalListsSettings'
import { EditProfileCard } from '../src/components/Profile/EditProfileCard'
import { ProfileStatsCard } from '../src/components/Profile/ProfileStatsCard'

const identity = {
  nsec: '00',
  npub: 'a'.repeat(64),
  nsecBech32: 'nsec1x',
  npubBech32: 'npub1q8xaaaaaaaaaaaaaaaaaaaa4k2m',
  createdAt: 0,
}

afterEach(() => cleanup())

async function mount(el: ReturnType<typeof createElement>): Promise<string> {
  let r!: ReturnType<typeof render>
  await act(async () => {
    r = render(el)
  })
  return r.container.textContent ?? ''
}

describe('leva 6 · telas montam — prova', () => {
  it('Ajustes 09', async () => {
    const t = await mount(createElement(SettingsHome, { identity, onClose: () => {} }))
    for (const s of ['Chave e backup', 'Lente', 'Pessoas e listas', 'Limpar posts salvos', 'Atalhos de teclado'])
      expect(t).toContain(s)
  })

  it('Ajustes › Privacidade: local padrão e a chave do registro no Bitcoin, explicada (UX v3.1 item 6)', async () => {
    const t = await mount(createElement(SettingsHome, { identity, onClose: () => {} }))
    expect(t).toContain('Privacidade')
    expect(t).toContain('Local padrão')
    expect(t).toMatch(/veem seu\s+IP/)
    expect(t).toContain('mempool.space')
    const sw = screen.getByRole('switch', { name: 'Registrar a data no Bitcoin' })
    const was = usePrefsStore.getState().ots_stamping_enabled
    await act(async () => {
      fireEvent.click(sw)
    })
    expect(usePrefsStore.getState().ots_stamping_enabled).toBe(!was)
  })

  it('Perfil 07a e 07b', async () => {
    const own = await mount(createElement(ProfileScreen, { identity, onClose: () => {} }))
    expect(own).toContain(`anon…${'a'.repeat(6)}`)
    expect(own).toContain('Seu peso na rede')
    cleanup()
    const other = await mount(createElement(ProfileScreen, { identity, pubkey: 'b'.repeat(64), onClose: () => {} }))
    expect(other).toContain('Seguir')
    expect(other).toContain('seus posts que espalhou')
  })

  it('Rede 10a, Listas 16b, Editar 16d, Estatísticas 16e', async () => {
    expect(await mount(createElement(NetworkScreen, { onClose: () => {} }))).toContain('O que significa cada nível')
    cleanup()
    expect(await mount(createElement(LocalListsSettings, { onClose: () => {} }))).toContain('Ninguém é avisado.')
    cleanup()
    expect(
      await mount(createElement(EditProfileCard, { npub: identity.npub, currentMetadata: null, onClose: () => {} })),
    ).toContain('Sobre você')
    cleanup()
    expect(await mount(createElement(ProfileStatsCard, { identity, onClose: () => {} }))).toContain(
      'Pessoas que espalharam, por semana',
    )
  })
})

describe('leva 6 · telas montam — contraprova', () => {
  it('nenhum sink nem "Contágio" visível no Perfil e em Ajustes', async () => {
    const a = await mount(createElement(SettingsHome, { identity, onClose: () => {} }))
    cleanup()
    const b = await mount(createElement(ProfileScreen, { identity, onClose: () => {} }))
    const t = a + b
    expect(t).not.toMatch(/contágio/i)
    expect(t).not.toMatch(/↓|\bsinks?\b/i)
  })
})
