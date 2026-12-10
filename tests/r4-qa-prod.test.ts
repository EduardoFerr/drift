/**
 * Rodada 4 · defeitos achados no QA em produção (celular, 2026-12-10).
 *
 *  1. Onboarding passo 3 e o aviso "faça backup" abriam o painel de
 *     identidade SEM a identidade → TypeError em nsecBech32 e tela de erro.
 *  2. A grade de posts do próprio perfil não abria nada (botões desativados).
 *  3. A tela de erro de carregamento usava MAIÚSCULAS com espaçamento largo.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

const app = readFileSync('src/App.tsx', 'utf8')

describe('r4 · QA em produção', () => {
  it('PROVA: todo pushLayer do IdentityPanel leva a identidade', () => {
    const calls = [...app.matchAll(/component:\s*IdentityPanel[^)]*\)/g)].map((m) => m[0])
    expect(calls.length).toBeGreaterThanOrEqual(3)
    for (const c of calls) expect(c, c).toMatch(/props:\s*\{\s*identity/)
  })

  it('CONTRAPROVA: o padrão quebrado (sem props) não existe mais', () => {
    expect(app).not.toMatch(/component:\s*IdentityPanel\s*\}\)/)
  })

  it('PROVA: o próprio perfil passa onOpenPost (a grade abre o post)', () => {
    const fn = app.slice(app.indexOf('function openMyProfile'), app.indexOf('const navSection'))
    expect(fn).toMatch(/onOpenPost:/)
  })

  it('PROVA: a tela de erro não força caixa-alta nem espaçamento largo', () => {
    const src = readFileSync('src/components/UI/LazyBoundary.tsx', 'utf8')
    expect(src).not.toMatch(/uppercase|tracking-tag|tracking-meta/)
    expect(src).toMatch(/Não foi possível carregar/)
  })
})
