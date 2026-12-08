// @vitest-environment jsdom
/**
 * Redesign v3.1 — leva 6, item 1 (F79–F84): Chave e backup (10b) e trocar
 * identidade (10b e Perfil 07a).
 * Prova: "Mostrar" some sozinha em 60 s; trocar identidade recarrega.
 * Contraprova: oculta, a chave não está no DOM; nsec inválido dá erro;
 * cancelar a troca não recarrega.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { createElement } from 'react'
import { readFileSync } from 'node:fs'
import { render, cleanup, fireEvent, act, screen } from '@testing-library/react'

vi.mock('../src/lib/db', () => ({
  db: { get: vi.fn(async () => null), exec: vi.fn(async () => []), run: vi.fn(async () => {}) },
}))
vi.mock('../src/lib/identity-exposure', async () => {
  const { create } = await import('zustand')
  return {
    requirePasskeyForExport: vi.fn(async () => true),
    recordExposure: vi.fn(),
    isOverRateLimit: () => false,
    useExposureStore: create(() => ({ lastExposedAt: null as number | null })),
  }
})
vi.mock('../src/lib/passkey', () => ({
  isPasskeySupported: () => false,
  isPasskeyEnabled: async () => false,
}))

import { KeyBackupScreen, KEY_REVEAL_TTL_MS } from '../src/components/Identity/KeyBackupScreen'
import { switchIdentity } from '../src/components/Identity/switch-identity'
import { recordExposure } from '../src/lib/identity-exposure'
import { importIdentityNsec } from '../src/lib/identities'

const NSEC = 'nsec1vl029mgpspedva04g90vltkh6fvh240zqtv9k0t9af8935ke9laqsnlfe5'
const identity = {
  nsec: '00',
  npub: 'a'.repeat(64),
  nsecBech32: NSEC,
  npubBech32: 'npub1q8xabcdefghijklmnopqrstuvwxyz4k2m',
  createdAt: 0,
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('leva 6 · 10b Chave e backup — prova', () => {
  it('Mostrar põe a chave na tela e ela some sozinha em 60 s', async () => {
    render(createElement(KeyBackupScreen, { identity, onClose: () => {} }))
    await act(async () => {
      fireEvent.click(screen.getByTestId('nsec-show'))
    })
    expect(screen.getByTestId('nsec-display').textContent).toBe(NSEC)
    expect(recordExposure).toHaveBeenCalledWith('reveal')
    await act(async () => {
      vi.advanceTimersByTime(KEY_REVEAL_TTL_MS)
    })
    expect(document.body.textContent).not.toContain(NSEC)
    expect(KEY_REVEAL_TTL_MS).toBe(60_000)
  })

  it('o texto da tela diz que mostrar e copiar duram 60 s', () => {
    render(createElement(KeyBackupScreen, { identity, onClose: () => {} }))
    expect(document.body.textContent).toContain('Mostrar e copiar duram 60 s')
    expect(document.body.textContent).toContain('Sua chave é a sua conta.')
  })

  it('trocar identidade confirma, ativa e recarrega', async () => {
    const activate = vi.fn(async () => {})
    const reload = vi.fn()
    const ok = await switchIdentity('b'.repeat(64), 'Outra', { confirm: async () => true, activate, reload })
    expect(ok).toBe(true)
    expect(activate).toHaveBeenCalledWith('b'.repeat(64))
    expect(reload).toHaveBeenCalledOnce()
  })

  it('o Perfil (07a) também troca identidade pelo mesmo caminho', () => {
    const src = readFileSync('src/components/Profile/ProfileModal.tsx', 'utf8')
    expect(src).toContain('Trocar identidade')
    expect(src).toMatch(/switchIdentity\(/)
  })
})

describe('leva 6 · 10b Chave e backup — contraprova', () => {
  it('oculta, a chave não está no DOM', () => {
    render(createElement(KeyBackupScreen, { identity, onClose: () => {} }))
    expect(document.body.innerHTML).not.toContain(NSEC)
    expect(screen.getByTestId('nsec-display').textContent).toContain('••••')
  })

  it('cancelar a troca não ativa nem recarrega', async () => {
    const activate = vi.fn(async () => {})
    const reload = vi.fn()
    const ok = await switchIdentity('b'.repeat(64), 'Outra', { confirm: async () => false, activate, reload })
    expect(ok).toBe(false)
    expect(activate).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
  })

  it('nsec inválido dá erro', async () => {
    await expect(importIdentityNsec('nsec1naoehchave')).rejects.toThrow(/inválida|corrompido/i)
    await expect(importIdentityNsec('npub1xyz')).rejects.toThrow(/nsec1/)
  })
})
