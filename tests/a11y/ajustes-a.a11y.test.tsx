/**
 * a11y (axe, WCAG 2.1 AA) — Rodada 2 · F5: Editar perfil e o diálogo
 * (alert/confirm/prompt, ex.: "Publicar perfil?").
 *
 * Prova: sem violações; o campo "Link da foto" tem um nome só (o botão
 * "Trocar foto" não é mais <label> dele); erro ligado por
 * aria-describedby.
 */
import { describe, it, expect, vi } from 'vitest'
import { act, render, screen, fireEvent } from '@testing-library/react'
import { expectNoViolations } from './axeRunner'

vi.mock('../../src/lib/db', () => ({
  db: {
    get: async () => null,
    exec: async () => [],
    run: async () => {},
  },
}))

import { EditProfileCard } from '../../src/components/Profile/EditProfileCard'
import { DialogHost } from '../../src/components/UI/DialogHost'
import { dialog, useDialogStore } from '../../src/lib/dialog'

const npub = 'a'.repeat(64)

describe('Editar perfil — a11y', () => {
  it('vazio, sem violações', async () => {
    const { container } = render(<EditProfileCard npub={npub} currentMetadata={null} onClose={() => {}} />)
    await expectNoViolations(container)
    expect(screen.getByLabelText('Link da foto')).toHaveAttribute('id', 'profile-picture')
    expect(screen.getByRole('button', { name: /Trocar foto/ })).toBeInTheDocument()
  })

  it('com aviso de link http, sem violações e com aria-describedby', async () => {
    const { container } = render(
      <EditProfileCard
        npub={npub}
        currentMetadata={{
          pubkey: npub,
          displayName: 'Ana',
          name: null,
          about: 'oi',
          picture: null,
          nip05: null,
          createdAt: 1,
        } as never}
        onClose={() => {}}
      />,
    )
    fireEvent.change(screen.getByLabelText('Link da foto'), { target: { value: 'http://x.com/a.jpg' } })
    await expectNoViolations(container)
    expect(screen.getByLabelText('Link da foto')).toHaveAccessibleDescription(/Só links https/)
  })
})

describe('Diálogo — a11y', () => {
  it.each([
    ['confirm com título', () => void dialog.confirm('O perfil vai para os relays.', { title: 'Publicar perfil?', okLabel: 'Publicar' })],
    ['confirm que apaga', () => void dialog.confirm('Apaga.', { title: 'Apagar?', dangerous: true, okLabel: 'Apagar' })],
    ['alert sem título', () => void dialog.alert('Pronto.')],
    ['prompt', () => void dialog.prompt('Novo nome:', { title: 'Renomear' })],
  ])('%s, sem violações', async (_n, open) => {
    useDialogStore.setState({ current: null, queue: [] })
    const { container } = render(<DialogHost />)
    await act(async () => open())
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await expectNoViolations(container)
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Escape' })
    })
  })
})
