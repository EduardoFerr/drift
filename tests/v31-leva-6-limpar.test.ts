/**
 * Redesign v3.1 — leva 6, item 5 (F108/F110): "Limpar posts salvos · a
 * chave fica", em Ajustes 09 › Sistema, ocre, por último.
 * Prova: confirma, apaga os posts locais e recarrega (baixados de novo).
 * Contraprova: a chave fica (nenhuma tabela de identidade); cancelar não
 * apaga; não é o "Apagar tudo" (14f).
 */
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'

vi.mock('../src/lib/db', () => ({
  db: { get: vi.fn(async () => null), exec: vi.fn(async () => []), run: vi.fn(async () => {}) },
}))

import { clearSavedPosts, CLEAR_LOCAL_TABLES } from '../src/components/Settings/clear-local'

const home = readFileSync('src/components/Settings/SettingsHome.tsx', 'utf8')

describe('leva 6 · Limpar posts salvos — prova', () => {
  it('confirma, apaga posts/drifts/sinks/denúncias/sync e recarrega', async () => {
    const run = vi.fn(async () => {})
    const reload = vi.fn()
    const confirm = vi.fn(async () => true)
    expect(await clearSavedPosts({ confirm, run, reload })).toBe(true)
    expect(confirm).toHaveBeenCalledOnce()
    expect(run.mock.calls.map((c) => c[0])).toEqual(CLEAR_LOCAL_TABLES.map((t) => `DELETE FROM ${t}`))
    // sync_log some: a próxima sincronização baixa tudo de novo
    expect(CLEAR_LOCAL_TABLES).toContain('sync_log')
    expect(reload).toHaveBeenCalledOnce()
  })

  it('09 › Sistema: última linha, ocre, com o texto do design', () => {
    const sistema = home.slice(home.indexOf('title="Sistema"'))
    const lastRow = sistema.lastIndexOf('<Row')
    const row = sistema.slice(lastRow)
    expect(row).toContain('label="Limpar posts salvos"')
    expect(row).toContain('tone="alert"')
    expect(row).toContain('A chave fica; os posts são baixados de novo')
    expect(readFileSync('src/components/Settings/v31-ui.tsx', 'utf8')).toMatch(/alert[^\n]*text-drift-warning/)
  })
})

describe('leva 6 · Limpar posts salvos — contraprova', () => {
  it('a chave fica: nenhuma tabela de identidade, chave, preferência ou lista', () => {
    for (const t of CLEAR_LOCAL_TABLES) expect(t).not.toMatch(/ident|key|secret|pref|muted|blocked|pinned|relays/i)
    expect([...CLEAR_LOCAL_TABLES]).toEqual(['posts', 'spreads', 'buries', 'reports', 'sync_log'])
  })

  it('cancelar não apaga nem recarrega', async () => {
    const run = vi.fn(async () => {})
    const reload = vi.fn()
    expect(await clearSavedPosts({ confirm: async () => false, run, reload })).toBe(false)
    expect(run).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
  })

  it('não é o "Apagar tudo" (14f)', () => {
    const code = home.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(code).not.toContain('Apagar tudo')
    const src = readFileSync('src/components/Settings/clear-local.ts', 'utf8')
    expect(src).not.toMatch(/resetIdentity|removeIdentity|localStorage\.clear|indexedDB\.deleteDatabase/)
  })
})
