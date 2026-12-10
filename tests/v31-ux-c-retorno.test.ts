// @vitest-environment jsdom
/**
 * Revisão de UX (frente C): retorno do Drift, avatar sem nome, "Respondendo
 * a", limite único de texto, tolerância da faixa de relays e a11y do feed.
 * Prova: Drift dado tem rótulo visível e aviso "Drift enviado"; conta nova
 * recebe a explicação (sem número de peso); avatar sem nome é um ícone.
 * Contraprova: conta que já conta não vê a nota de conta nova; nada de
 * pedaço de chave como "iniciais"; nenhum npub em "Respondendo a".
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createElement } from 'react'
import { readFileSync } from 'node:fs'
import { render, cleanup, screen, fireEvent, act } from '@testing-library/react'
import { DriftSentToast, DRIFT_SENT_TEXT, DRIFT_SENT_MS } from '../src/components/Feed/UndoToast'
import { NEW_ACCOUNT_DRIFT_NOTE, VOTE_MIN_ANTIQUITY_WEEKS, VOTE_MIN_WEIGHT, driftCountsInReach } from '../src/lib/vote-rules'
import { countsAsSupport } from '../src/lib/ranking'
import { initialsOf } from '../src/components/Profile/profile-utils'
import { Initials } from '../src/components/Settings/v31-ui'
import { replyTargetName } from '../src/components/Post/ReplySheet'
import { COMMENT_MAX_CHARS } from '../src/lib/protocol'
import { DRIFT_LIMITS } from '../src/config/constants'
import { BOOT_SYNC_GRACE_MS, SYNC_GRACE_MS, syncGraceMs } from '../src/lib/status-band'

const PUB = '94ab'.repeat(16)
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('item 1 · Drift dado — prova', () => {
  it('a regra do aviso é a mesma do "espalharam" (peso e antiguidade mínimos)', () => {
    for (const [w, a] of [
      [0, 0],
      [3.9, 3.9],
      [4, 1],
      [4, 2],
      [10, 2],
      [10, 9],
    ] as const) {
      expect(driftCountsInReach({ weight: w, antiquity: a })).toBe(countsAsSupport(w, a))
    }
    expect(driftCountsInReach({ weight: VOTE_MIN_WEIGHT, antiquity: VOTE_MIN_ANTIQUITY_WEEKS })).toBe(true)
  })

  it('conta nova: "Drift enviado" + nota com o prazo real, e "Entender ›" abre a explicação', () => {
    const onExplain = vi.fn()
    render(createElement(DriftSentToast, { sent: { key: 1, newAccount: true }, onDone: vi.fn(), onExplain }))
    const toast = screen.getByTestId('drift-sent-toast')
    expect(toast.textContent).toContain(DRIFT_SENT_TEXT)
    expect(toast.textContent).toContain(NEW_ACCOUNT_DRIFT_NOTE)
    expect(NEW_ACCOUNT_DRIFT_NOTE).toContain(`no mínimo ${VOTE_MIN_ANTIQUITY_WEEKS}`)
    expect(toast.closest('[role="status"]')?.getAttribute('aria-live')).toBe('polite')
    fireEvent.click(screen.getByRole('button', { name: 'Entender ›' }))
    expect(onExplain).toHaveBeenCalledOnce()
  })

  it('o aviso some sozinho (não bloqueia)', () => {
    vi.useFakeTimers()
    const onDone = vi.fn()
    render(createElement(DriftSentToast, { sent: { key: 2, newAccount: false }, onDone, onExplain: vi.fn() }))
    act(() => {
      vi.advanceTimersByTime(DRIFT_SENT_MS + 10)
    })
    expect(onDone).toHaveBeenCalledOnce()
  })

  it('o botão Drift dado troca o rótulo visível e o App confirma depois do envio', () => {
    const viewer = strip(readFileSync('src/components/Post/PostViewer.tsx', 'utf8'))
    expect(viewer).toMatch(/label=\{myAction === 'spread' \? 'Drift dado' : 'Drift'\}/)
    expect(viewer).toMatch(/data-testid="drift-done-check"/)
    const app = strip(readFileSync('src/App.tsx', 'utf8'))
    const spread = app.slice(app.indexOf('async function handleSpread'), app.indexOf('async function handleBury'))
    expect(spread.indexOf('setDriftSent(')).toBeGreaterThan(spread.indexOf('await spreadPost('))
    expect(spread).toMatch(/newAccount: !driftCountsInReach\(userWeight\)/)
  })
})

describe('item 1 · Drift dado — contraprova', () => {
  it('conta que já conta não vê a nota de conta nova nem "Entender"', () => {
    render(createElement(DriftSentToast, { sent: { key: 3, newAccount: false }, onDone: vi.fn(), onExplain: vi.fn() }))
    const toast = screen.getByTestId('drift-sent-toast')
    expect(toast.textContent).toBe(DRIFT_SENT_TEXT)
    expect(screen.queryByRole('button', { name: 'Entender ›' })).toBeNull()
  })

  it('sem número de peso, de sink ou placar no aviso', () => {
    expect(DRIFT_SENT_TEXT).not.toMatch(/\d/)
    expect(NEW_ACCOUNT_DRIFT_NOTE).not.toMatch(/peso|sink|placar|contágio/i)
    expect(NEW_ACCOUNT_DRIFT_NOTE.replace(`no mínimo ${VOTE_MIN_ANTIQUITY_WEEKS}`, '')).not.toMatch(/\d/)
  })

  it('erro no envio não mostra "Drift enviado"', () => {
    const app = strip(readFileSync('src/App.tsx', 'utf8'))
    const spread = app.slice(app.indexOf('async function handleSpread'), app.indexOf('async function handleBury'))
    const catchBlock = spread.slice(spread.indexOf('} catch (err) {'))
    expect(catchBlock).not.toMatch(/setDriftSent\(\{/)
  })
})

describe('itens 8b/8c · nomes e avatares', () => {
  it('sem nome: avatar com ícone de pessoa, não pedaço da chave', () => {
    expect(initialsOf(null, PUB)).toBe('')
    expect(initialsOf({ displayName: '  ', name: null }, PUB)).toBe('')
    const { container } = render(createElement(Initials, { text: initialsOf(null, PUB), size: 36 }))
    expect(container.querySelector('[data-testid="avatar-sem-nome"] svg')).not.toBeNull()
    expect(container.textContent).not.toMatch(/94/i)
  })

  it('com nome: iniciais do nome', () => {
    expect(initialsOf({ displayName: 'Ana Ribeiro', name: null }, PUB)).toBe('AR')
  })

  it('"Respondendo a" usa o nome do card, nunca o npub', () => {
    expect(replyTargetName(PUB, null)).toBe(`anon…${PUB.slice(-6)}`)
    expect(replyTargetName(PUB, { displayName: 'Carla Nunes', name: null })).toBe('Carla Nunes')
    expect(replyTargetName(PUB, null)).not.toMatch(/^npub/)
  })
})

describe('limite de texto e faixa de relays', () => {
  it('post e resposta com o mesmo limite', () => {
    expect(COMMENT_MAX_CHARS).toBe(DRIFT_LIMITS.TEXT_MAX_CHARS)
  })

  it('na abertura a faixa espera mais; depois de conectar, volta ao normal', () => {
    expect(syncGraceMs(false)).toBe(BOOT_SYNC_GRACE_MS)
    expect(BOOT_SYNC_GRACE_MS).toBeGreaterThan(SYNC_GRACE_MS)
    expect(syncGraceMs(true)).toBe(SYNC_GRACE_MS)
  })
})

describe('a11y · feed coberto por painel', () => {
  it('header e main do feed ficam inert/aria-hidden com camada ou Novo drift aberto', () => {
    const app = strip(readFileSync('src/App.tsx', 'utf8'))
    expect(app).toMatch(/const feedCovered = layerCount > 0 \|\| showCreate/)
    expect(app).toMatch(/aria-hidden=\{feedCovered \|\| undefined\}/)
    expect(app).toMatch(/inert=\{feedCovered \? '' : undefined\}/)
    expect(app).toMatch(/inert=\{slim \|\| covered \? '' : undefined\}/)
  })

  it('página sem título visível ainda tem h2 para o leitor de tela', () => {
    const page = readFileSync('src/components/Settings/v31-page.tsx', 'utf8')
    expect(page).toMatch(/title \?\? <span className="sr-only">\{ariaLabel\}<\/span>/)
  })
})
