/**
 * a11y (axe, WCAG 2.1 AA) — Rodada 3 · Mapa de fundo.
 *
 * Prova: sem violações em Ajustes › Mapa › "Mapa de fundo" (chave "Sem mapa
 * externo" e campo do servidor de tiles, inclusive com erro) e na tela Mapa
 * com o desenho local (sem WebGL no jsdom) e o aviso. O erro do campo fica
 * ligado por aria-describedby; a chave tem nome; alvos de toque ≥ 44 px.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { expectNoViolations } from './axeRunner'

vi.mock('../../src/lib/db', () => ({
  db: {
    get: async () => null,
    exec: async () => [],
    run: async () => {},
  },
}))

import { MapBaseSettings } from '../../src/components/Map/MapBaseSettings'
import { MapScreen } from '../../src/components/Map/MapScreen'

describe('Mapa de fundo — a11y', () => {
  it('Ajustes: chave e campo, sem violações', async () => {
    const { container } = render(<MapBaseSettings />)
    await expectNoViolations(container)
    expect(screen.getByRole('switch', { name: 'Sem mapa externo' })).toHaveClass('h-11')
    expect(screen.getByLabelText('Seu servidor de tiles')).toHaveAccessibleDescription(/https com \{z\}, \{x\} e \{y\}/)
  })

  it('Ajustes: URL inválida, erro anunciado e sem violações', async () => {
    const { container } = render(<MapBaseSettings />)
    fireEvent.change(screen.getByLabelText('Seu servidor de tiles'), { target: { value: 'tiles.exemplo.org' } })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar servidor de tiles' }))
    await expectNoViolations(container)
    expect(screen.getByLabelText('Seu servidor de tiles')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByLabelText('Seu servidor de tiles')).toHaveAccessibleDescription(/precisa começar com https/)
  })

  it('Mapa no desenho local (sem WebGL), sem violações', async () => {
    const { container } = render(<MapScreen variant="page" />)
    await screen.findByTestId('map-empty')
    await expectNoViolations(container)
  })
})
