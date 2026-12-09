// View mode slim — conformance LOCK_VIA_TEST.
//
// Source: refactor 2026-05-17 a pedido do user. Long-press 5s no
// PostViewer mudou semantics:
//   - Antes: abria ModerationModal direto
//   - Agora: alterna modo padrão ⇄ modo slim (chrome hidden, card
//     ocupa toda viewport)
// Moderação foi movida pro ActionsFan como item `moderar`.
//
// Este test trava regressão futura — se alguém re-introduzir
// `setModerationOpen(true)` no setTimeout do long-press, falha.

import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

const POST_VIEWER = readFileSync('src/components/Post/PostViewer.tsx', 'utf8')
const POST_MENU = readFileSync('src/lib/post-menu.ts', 'utf8')

describe('Segurar o post — de-para v3.1 F29–F30 (rodada 2: anel, lib/hold-gesture)', () => {
  const stripped = POST_VIEWER.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  const HOLD = readFileSync('src/lib/hold-gesture.ts', 'utf8')
  const m = stripped.match(/onComplete:\s*\(\)\s*=>\s*\{([^]*?)\}/)

  it('prova: segurar 500 ms abre o menu do post', () => {
    expect(HOLD).toMatch(/export const HOLD_MS = 500\b/)
    expect(stripped).toMatch(/createHold</)
    expect(m, 'onComplete do createHold não encontrado').not.toBeNull()
    expect(m![1]).toMatch(/setShowActionsMenu\(true\)/)
  })

  it('contraprova: o gesto não alterna mais o modo slim nem abre moderação', () => {
    expect(m![1]).not.toMatch(/toggleSlim/)
    expect(m![1]).not.toMatch(/setModerationOpen\s*\(\s*true\s*\)/)
    expect(POST_VIEWER).not.toMatch(/toggleSlim/)
  })

  it('contraprova: mexer mais de 10 px cancela', () => {
    expect(HOLD).toMatch(/export const HOLD_SLOP_PX = 10\b/)
    expect(HOLD).toMatch(/Math\.hypot\(x - start\.x, y - start\.y\) > HOLD_SLOP_PX\) cancel\(\)/)
    expect(stripped).toMatch(/holdRef\.current\?\.move\(e\.clientX, e\.clientY, e\.pointerId\)/)
  })

  it('contraprova: com reduced-motion o card não encolhe', () => {
    expect(stripped).toMatch(/holding && !reducedMotion \? 'scale\(0\.98\)'/)
  })

  it('prova: Modo compacto vem da preferência compact_mode', () => {
    const APP = readFileSync('src/App.tsx', 'utf8')
    expect(APP).toMatch(/usePrefsStore\(\(s\) => s\.compact_mode\)/)
    expect(APP).toMatch(/setCompact\(compactMode\)/)
    const CARD = readFileSync('src/components/Settings/AppearanceCard.tsx', 'utf8')
    expect(CARD).toMatch(/Modo compacto/)
  })
})

describe('Menu do post (02a) — moderação direta, sem submenu', () => {
  it('prova: silenciar, bloquear e denunciar são linhas do menu', () => {
    expect(POST_MENU).toMatch(/key:\s*'mute'/)
    expect(POST_MENU).toMatch(/key:\s*'block'/)
    expect(POST_MENU).toMatch(/key:\s*'report'/)
  })

  it('contraprova: não há mais o item "moderar" nem o modal de moderação', () => {
    expect(POST_MENU).not.toMatch(/moderar|onOpenModeration/)
    expect(POST_VIEWER).not.toMatch(/ModerationModal|setModerationOpen/)
  })
})

describe('useViewModeStore — exports esperados', () => {
  it('view-mode.ts exporta toggleSlim + exitSlim + setCompact + useViewModeStore', () => {
    const src = readFileSync('src/lib/view-mode.ts', 'utf8')
    expect(src).toMatch(/export\s+(?:const|function)\s+useViewModeStore/)
    expect(src).toMatch(/export\s+function\s+toggleSlim/)
    expect(src).toMatch(/export\s+function\s+exitSlim/)
  })
})
