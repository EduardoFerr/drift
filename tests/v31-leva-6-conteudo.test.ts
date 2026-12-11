// @vitest-environment jsdom
/**
 * Redesign v3.1 — leva 6, item 4 (F98–F107): Ajustes 09 em grupos, Lente
 * 16a, Pessoas e listas 16b (grade 2×2 com contador), Avisos 16c.
 * Prova: tema muda data-theme (Claro/Escuro/Sistema preservados);
 * desbloquear devolve os posts (refaz o feed); silenciado ainda conta drift.
 * Contraprova: lente 0 = ordem pública; nada destas telas sai do aparelho.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createElement } from 'react'
import { readFileSync } from 'node:fs'
import { render, cleanup, fireEvent, screen } from '@testing-library/react'

vi.mock('../src/lib/db', () => ({
  db: { get: vi.fn(async () => null), exec: vi.fn(async () => []), run: vi.fn(async () => {}) },
}))

import { applyTheme, THEME_IDS } from '../src/lib/theme'
import { lensSummary, lensLabel, LENS_STOPS } from '../src/components/Settings/lens-labels'
import { contentWarningsSummary } from '../src/components/Settings/ContentWarningsScreen'
import { applyLensToPost, useLensStore } from '../src/lib/trust-lens'
import { Segmented } from '../src/components/Settings/v31-ui'

const home = readFileSync('src/components/Settings/SettingsHome.tsx', 'utf8')
const lists = readFileSync('src/components/Settings/LocalListsSettings.tsx', 'utf8')
const lente = readFileSync('src/components/Settings/SuaLenteCard.tsx', 'utf8')
const avisos = readFileSync('src/components/Settings/ContentWarningsScreen.tsx', 'utf8')

afterEach(() => cleanup())

describe('leva 6 · Conteúdo — prova', () => {
  it('09: grupos na ordem do design', () => {
    const order = ['"Identidade"', '"Rede"', '"Conteúdo"', '"Privacidade"', '"Aparência e teclado"', '"Entender o drift"', '"Sistema"']
    const idx = order.map((g) => home.indexOf(`title=${g}`))
    expect(idx.every((i) => i > 0)).toBe(true)
    expect([...idx].sort((a, b) => a - b)).toEqual(idx)
    for (const s of ['Chave e backup', 'Pessoas e listas', 'Fixados, silenciados, bloqueados', 'Avisos de conteúdo', 'Local padrão', 'Atalhos de teclado', 'D e S pedem Enter para confirmar', 'Como a ordem funciona', 'Manifesto e guia', 'Atualiza só quando você aceita'])
      expect(home).toContain(s)
  })

  it('16a: "Levemente prioriza quem você segue · 30%" e pontos 0/50/100', () => {
    expect(lensSummary('ppr-trust', 0.3)).toBe('Levemente prioriza quem você segue · 30%')
    expect([...LENS_STOPS]).toEqual([0, 0.5, 1])
    expect(lente).toMatch(/ordem pública/)
    expect(lente).toMatch(/meio a meio/)
    expect(lente).toMatch(/quase só sua rede/)
  })

  it('tema muda data-theme; Claro, Escuro e Sistema continuam', () => {
    expect([...THEME_IDS]).toEqual(['sistema', 'claro', 'escuro'])
    applyTheme('escuro')
    expect(document.documentElement.getAttribute('data-theme')).toBe('escuro')
    applyTheme('claro')
    expect(document.documentElement.getAttribute('data-theme')).toBe('claro')
    applyTheme('sistema')
    expect(document.documentElement.getAttribute('data-theme-pref')).toBe('sistema')
  })

  it('16b: grade 2×2 com contador nas 4 listas', () => {
    render(
      createElement(Segmented<string>, {
        ariaLabel: 'listas',
        columns: 2,
        value: 'pinned',
        onChange: () => {},
        items: [
          { value: 'pinned', label: 'Fixados', count: 2 },
          { value: 'muted', label: 'Silenciados', count: 0 },
          { value: 'blocked', label: 'Bloqueados', count: 1 },
          { value: 'nobring', label: 'Não trazem', count: 3 },
        ],
      }),
    )
    const tabs = screen.getAllByRole('tab')
    expect(tabs).toHaveLength(4)
    expect(tabs[3]!.textContent).toContain('Não trazem')
    expect(tabs[3]!.textContent).toContain('3')
    expect(screen.getByRole('tablist').className).toMatch(/grid-cols-2/)
    for (const s of ["'Fixados'", "'Silenciados'", "'Bloqueados'", "'Não trazem'", 'count: pinned.length', 'count: noBring.length'])
      expect(lists).toContain(s)
  })

  it('desbloquear/dessilenciar devolve os posts: refaz o feed', () => {
    expect(lists).toMatch(/async function undo[\s\S]{0,120}invalidateFeed\(\)/)
    expect(lists).toMatch(/undo\(\(\) => unblock\(e\.npub\)\)/)
    expect(lists).toMatch(/undo\(\(\) => unmute\(e\.npub\)\)/)
  })

  it('silenciado ainda conta drift: o placar não olha as listas locais', () => {
    for (const f of ['scoring', 'ranking', 'weight', 'trust-lens'])
      expect(readFileSync(`src/lib/${f}.ts`, 'utf8')).not.toMatch(/moderation-local/)
    expect(lists).toContain('Os drifts dessas pessoas continuam contando na ordem pública.')
  })

  it('16c: avisos de conteúdo resumidos na linha de Ajustes', () => {
    expect(contentWarningsSummary({ show_nsfw_default: false, hide_spoilers: true, hide_ads: false } as never)).toMatch(/Borrar sensível/)
    expect(avisos).toContain('show_nsfw_default')
    expect(avisos).toContain('hide_spoilers')
  })
})

describe('leva 6 · Conteúdo — contraprova', () => {
  it('lente 0 = ordem pública (score igual ao global)', () => {
    useLensStore.setState({ strength: 0 })
    expect(applyLensToPost({ globalScore: 12.5, authorNpub: 'x'.repeat(64) })).toBe(12.5)
    expect(lensLabel(0)).toBe('Ordem pública')
    expect(lensSummary('ppr-trust', 0)).toBe('Ordem pública')
  })

  it('nada destas telas sai do aparelho (sem publicar nem rede)', () => {
    for (const src of [home, lists, lente, avisos]) {
      expect(src).not.toMatch(/from '..\/..\/lib\/(protocol|nip65|nostr|pool)'/)
      expect(src).not.toMatch(/\bfetch\(/)
      expect(src).not.toMatch(/publish\w*\(/)
    }
  })

  it('silenciar/bloquear avisa que ninguém é avisado', () => {
    expect(lists).toContain('Ninguém é avisado.')
  })
})
