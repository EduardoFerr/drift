// @vitest-environment jsdom
/**
 * QA RS-08 (Docs/qa/qa-redes-sociais.md): a tela de denúncia não recomenda
 * mais "identidade separada" (peso 0 → denúncia vale 0) e avisa, antes do
 * envio, quando a denúncia de quem está usando ainda não conta.
 * Prova: conta nova → aviso "ainda não ajuda a esconder o post".
 * Contraprova: veterana com apoio de outras pessoas → sem aviso.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createElement } from 'react'
import { render, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'

const H = vi.hoisted(() => ({ row: null as null | { weight: number; engagement: number } }))

vi.mock('../src/lib/db', () => ({
  db: { get: vi.fn(async () => H.row), exec: vi.fn(async () => []), run: vi.fn(async () => {}) },
}))
vi.mock('../src/lib/moderation-local', async () => {
  const { create } = await import('zustand')
  return {
    mute: vi.fn(async () => {}),
    block: vi.fn(async () => {}),
    useModLocalStore: create(() => ({ muted: new Set<string>(), blocked: new Set<string>() })),
  }
})
vi.mock('../src/lib/feed', () => ({ invalidateFeed: vi.fn() }))

import { ReportModal } from '../src/components/Post/ReportModal'
import { useIdentitiesStore } from '../src/lib/identities'
import type { Post } from '../src/types/drift'

const post = {
  id: 'p1',
  authorPub: 'f'.repeat(64),
  subposts: [{ id: 's', type: 'text', text: 'oi', imageUrl: null, order: 0 }],
} as unknown as Post

afterEach(() => {
  cleanup()
  H.row = null
})

function openDetails() {
  useIdentitiesStore.setState({ activeNpub: 'a'.repeat(64) })
  render(createElement(ReportModal, { post, pending: false, onSubmit: vi.fn(async () => true), onClose: () => {} }))
  fireEvent.click(screen.getByRole('radio', { name: 'Assédio ou ódio' }))
  fireEvent.click(screen.getByTestId('report-continue'))
}

describe('RS-08 · denúncia honesta sobre o peso', () => {
  it('PROVA: conta nova vê que a denúncia ainda não ajuda a esconder o post', async () => {
    H.row = { weight: 0, engagement: 0 }
    openDetails()
    await waitFor(() => expect(screen.getByTestId('report-weight-note')).toBeTruthy())
    expect(screen.getByTestId('report-weight-note').textContent).toMatch(/ainda não ajuda a esconder o post/)
  })

  it('PROVA: só tempo (40 semanas, nenhum apoio) também ainda não conta', async () => {
    H.row = { weight: 40, engagement: 0 }
    openDetails()
    await waitFor(() => expect(screen.getByTestId('report-weight-note')).toBeTruthy())
  })

  it('CONTRAPROVA: veterana com apoio de outras pessoas não vê o aviso', async () => {
    H.row = { weight: 48, engagement: 8 }
    openDetails()
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.queryByTestId('report-weight-note')).toBeNull()
  })

  it('não recomenda identidade separada (ela tem peso 0)', () => {
    openDetails()
    const note = screen.getByLabelText('aviso de privacidade de quem denuncia').textContent ?? ''
    expect(note).not.toMatch(/identidade separada|descart/i)
    expect(note).toMatch(/silenciar ou bloquear/)
  })
})
