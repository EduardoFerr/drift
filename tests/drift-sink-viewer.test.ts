/**
 * De-para v3.1 F25–F26 e F113–F114 — conformance de fonte.
 * Prova: Drift e Sink são botões com rótulo, 44 px e aria-pressed; o
 * aviso de Desfazer é lido pelo leitor de tela.
 * Contraprova: arrastar não grava (SwipeHandler do PostViewer não recebe
 * onSpread/onBury); não há atalho de uma letra que aja sozinho; o toque
 * não chama handleSpread/handleBury direto (passa pelo Desfazer).
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const VIEWER = strip(readFileSync('src/components/Post/PostViewer.tsx', 'utf8'))
const SWIPE = strip(readFileSync('src/components/Post/SwipeHandler.tsx', 'utf8'))
const APP = strip(readFileSync('src/App.tsx', 'utf8'))
const TOAST = strip(readFileSync('src/components/Feed/UndoToast.tsx', 'utf8'))

describe('Drift e Sink — prova', () => {
  it('botões com rótulo, 44 px e aria-pressed', () => {
    const bar = VIEWER.slice(VIEWER.indexOf('data-testid="drift-sink-bar"'))
    expect(bar).toMatch(/pressed=\{myAction === 'spread'\}/)
    expect(bar).toMatch(/pressed=\{myAction === 'bury'\}/)
    expect(VIEWER).toMatch(/aria-pressed=\{pressed\}/)
    expect(bar).toMatch(/'Drift'/)
    expect(bar).toMatch(/'Sink'/)
    // v3.1: trilho de círculos de 50 px (≥ 44 px), com rótulo visível
    // Drift dado troca o rótulo visível (item 1 da revisão de UX)
    expect(bar).toMatch(/label=\{myAction === 'spread' \? 'Drift dado' : 'Drift'\}/)
    expect(bar).toMatch(/label="Sink"/)
    expect(VIEWER).toMatch(/h-\[50px\] w-\[50px\]/)
  })

  it('aviso "sai em 5 s · Desfazer" com role=status e aria-live', () => {
    expect(TOAST).toMatch(/role="status"/)
    expect(TOAST).toMatch(/aria-live="polite"/)
    expect(TOAST).toMatch(/Desfazer/)
  })

  it('D/S passam pela confirmação "Enter confirma · Esc cancela"', () => {
    expect(TOAST).toMatch(/Enter confirma · Esc cancela/)
    expect(APP).toMatch(/decideShortcut\(/)
  })
})

describe('Drift e Sink — contraprova', () => {
  it('arrastar ↑ ↓ só navega: SwipeHandler do PostViewer não recebe onSpread/onBury', () => {
    const swipe = VIEWER.slice(VIEWER.indexOf('<SwipeHandler'), VIEWER.indexOf('<SwipeHandler') + 600)
    expect(swipe).not.toMatch(/onSpread=/)
    expect(swipe).not.toMatch(/onBury=/)
    expect(swipe).toMatch(/onUp=\{onNextPost\}/)
    expect(swipe).toMatch(/onDown=\{onPrevPost\}/)
  })

  it('nenhum atalho de uma letra no SwipeHandler (k/j/h/l saíram)', () => {
    expect(SWIPE).not.toMatch(/case '[kjhlKJHL]':/)
  })

  it('o toque no botão não assina na hora: passa por requestDriftAction', () => {
    expect(APP).toMatch(/onSpread=\{\(\) => requestDriftAction\('spread', currentPost\)\}/)
    expect(APP).toMatch(/onBury=\{\(\) => requestDriftAction\('bury', currentPost\)\}/)
    expect(APP).not.toMatch(/onSpread=\{\(\) => \{\s*handleSpread/)
  })

  it('o aviso não mostra número de sink', () => {
    expect(TOAST).not.toMatch(/buries|sinkCount|bury_count/)
  })
})
