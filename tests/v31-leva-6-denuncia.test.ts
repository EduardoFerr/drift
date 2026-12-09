// @vitest-environment jsdom
/**
 * Redesign v3.1 — leva 6, item 6 (F38–F39): Denunciar 13a motivo → 13b
 * detalhes → 13c enviada.
 * Prova: Spam → Continuar → Enviar chama o envio (kind 1984 + 9081) e
 * mostra 13c; canais oficiais aparecem em "Conteúdo ilegal".
 * Contraprova: nenhum motivo pré-marcado e Continuar desabilitado sem
 * motivo; spam sem canais oficiais; nada silencia sozinho.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createElement } from 'react'
import { readFileSync } from 'node:fs'
import { render, cleanup, fireEvent, act, screen } from '@testing-library/react'

vi.mock('../src/lib/db', () => ({
  db: { get: vi.fn(async () => null), exec: vi.fn(async () => []), run: vi.fn(async () => {}) },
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

import { ReportModal, REPORT_CATEGORIES, showsOfficialChannels } from '../src/components/Post/ReportModal'
import { mute, block } from '../src/lib/moderation-local'
import { invalidateFeed } from '../src/lib/feed'
import type { Post } from '../src/types/drift'

const post = {
  id: 'p1',
  authorPub: 'f'.repeat(64),
  subposts: [{ id: 's', type: 'text', text: 'oi', imageUrl: null, order: 0 }],
} as unknown as Post

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function open(onSubmit = vi.fn(async () => true)) {
  render(createElement(ReportModal, { post, pending: false, onSubmit, onClose: () => {} }))
  return onSubmit
}

describe('leva 6 · Denunciar — prova', () => {
  it('Spam → Continuar → Enviar envia e mostra 13c', async () => {
    const onSubmit = open()
    fireEvent.click(screen.getByRole('radio', { name: 'Spam ou golpe' }))
    fireEvent.click(screen.getByTestId('report-continue'))
    expect(screen.getByTestId('report-details')).toBeTruthy()
    await act(async () => {
      fireEvent.click(screen.getByTestId('report-send'))
    })
    expect(onSubmit).toHaveBeenCalledWith('spam', { category: 'spam', details: '' })
    expect(screen.getByTestId('report-sent').textContent).toContain('Denúncia enviada aos relays.')
    expect(screen.getByText('Voltar ao feed')).toBeTruthy()
  })

  it('o envio publica kind 1984 (NIP-56) junto do 9081', () => {
    const protocol = readFileSync('src/lib/protocol.ts', 'utf8')
    const fn = protocol.slice(protocol.indexOf('export async function reportPost'))
    expect(fn).toMatch(/kind: 1984/)
    expect(fn).toMatch(/DRIFT_KIND\.REPORT/)
  })

  it('"Conteúdo ilegal" mostra os canais oficiais', () => {
    open()
    fireEvent.click(screen.getByRole('radio', { name: 'Conteúdo ilegal' }))
    fireEvent.click(screen.getByTestId('report-continue'))
    const channels = screen.getAllByTestId('official-channel')
    expect(channels.map((c) => c.textContent)).toEqual(
      expect.arrayContaining([expect.stringContaining('SaferNet Brasil'), expect.stringContaining('Disque 100')]),
    )
  })

  it('13a tem os 6 motivos do design', () => {
    expect(REPORT_CATEGORIES.map((c) => c.label)).toEqual([
      'Spam ou golpe',
      'Assédio ou ódio',
      'Violência',
      'Nudez sem aviso',
      'Conteúdo ilegal',
      'Outro motivo',
    ])
  })
})

describe('leva 6 · Denunciar — contraprova', () => {
  it('nenhum motivo pré-marcado; Continuar desabilitado sem motivo', () => {
    open()
    for (const r of screen.getAllByRole('radio')) expect(r.getAttribute('aria-checked')).toBe('false')
    expect((screen.getByTestId('report-continue') as HTMLButtonElement).disabled).toBe(true)
  })

  it('spam não mostra canais oficiais (só "Conteúdo ilegal")', () => {
    open()
    fireEvent.click(screen.getByRole('radio', { name: 'Spam ou golpe' }))
    fireEvent.click(screen.getByTestId('report-continue'))
    expect(screen.queryAllByTestId('official-channel')).toHaveLength(0)
    expect(REPORT_CATEGORIES.filter((c) => showsOfficialChannels(c.value)).map((c) => c.value)).toEqual(['illegal'])
  })

  it('nada silencia sozinho: "Silenciar também" começa desligado', async () => {
    open()
    fireEvent.click(screen.getByRole('radio', { name: 'Spam ou golpe' }))
    fireEvent.click(screen.getByTestId('report-continue'))
    const sw = screen.getByRole('switch')
    expect(sw.getAttribute('aria-checked')).toBe('false')
    await act(async () => {
      fireEvent.click(screen.getByTestId('report-send'))
    })
    expect(mute).not.toHaveBeenCalled()
    expect(block).not.toHaveBeenCalled()
  })

  it('falha no envio não mostra 13c', async () => {
    open(vi.fn(async () => false))
    fireEvent.click(screen.getByRole('radio', { name: 'Spam ou golpe' }))
    fireEvent.click(screen.getByTestId('report-continue'))
    await act(async () => {
      fireEvent.click(screen.getByTestId('report-send'))
    })
    expect(screen.queryByTestId('report-sent')).toBeNull()
  })
})

// ─── 13c não some sozinha (o feed só se atualiza ao fechar) ───────────

describe('13c fica até "Voltar ao feed"', () => {
  async function toSent(onClose = vi.fn()) {
    render(createElement(ReportModal, { post, pending: false, onSubmit: vi.fn(async () => true), onClose }))
    fireEvent.click(screen.getByRole('radio', { name: 'Spam ou golpe' }))
    fireEvent.click(screen.getByTestId('report-continue'))
    await act(async () => {
      fireEvent.click(screen.getByTestId('report-send'))
    })
    return onClose
  }

  it('prova: enviar e silenciar na 13c não atualizam o feed; a 13c continua; "Voltar ao feed" fecha', async () => {
    const onClose = await toSent()
    await act(async () => {
      fireEvent.click(screen.getByText(/^Silenciar /))
    })
    expect(mute).toHaveBeenCalledTimes(1)
    expect(invalidateFeed).not.toHaveBeenCalled()
    expect(screen.getByTestId('report-sent')).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('report-done'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('prova: o card atualiza o feed ao fechar a folha, só se a denúncia foi enviada', () => {
    const pv = readFileSync('src/components/Post/PostViewer.tsx', 'utf8')
    const handle = pv.slice(pv.indexOf('async function handleReport'), pv.indexOf('async function handleTogglePin'))
    expect(handle).not.toMatch(/invalidateFeed\(\)/)
    // marca "sujo" só depois de publicar e registrar, dentro do try
    expect(handle).toMatch(/await recordReport\([^)]*\)\s*\n\s*reportDirtyRef\.current = true/)
    expect(pv).toMatch(/function closeReport\(\) \{\s*setShowReport\(false\)\s*if \(reportDirtyRef\.current\) \{\s*reportDirtyRef\.current = false\s*invalidateFeed\(\)/)
    expect(pv).toMatch(/onClose=\{closeReport\}/)
  })

  it('contraprova: denúncia que falhou não marca o feed (fecha sem atualizar)', () => {
    const pv = readFileSync('src/components/Post/PostViewer.tsx', 'utf8')
    const handle = pv.slice(pv.indexOf('async function handleReport'), pv.indexOf('async function handleTogglePin'))
    const catchBlock = handle.slice(handle.indexOf('} catch'))
    expect(catchBlock).not.toMatch(/reportDirtyRef\.current = true/)
    expect(catchBlock).toMatch(/return false/)
  })

  it('contraprova: o modal não chama invalidateFeed em nenhum caminho', () => {
    const rm = readFileSync('src/components/Post/ReportModal.tsx', 'utf8')
    expect(rm).not.toMatch(/invalidateFeed\(/)
    expect(rm).not.toMatch(/nada dele /)
  })
})
