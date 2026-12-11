// @vitest-environment jsdom
/**
 * Exercício em produção — textos do card, Atividade e Ajustes.
 *
 * B3  "Drift enviado." não promete que quem só segue já vê (seguir pesa 0,5,
 *     o feed pede 0,8: só quem confia em você).
 * B4  A tag do card mostra o lugar resolvido de lat/lng (o app publica `city`
 *     vazia), com a regra de k-anonimato do Mapa para um ponto só (estado),
 *     e o gazetteer entra por import dinâmico.
 * B8  Atividade: nome de exibição inteiro, iniciais iguais às do card, e
 *     em qual post a resposta caiu.
 * B9  "1 comentário" no singular (aria-label da Conversa e afins).
 * B10 Ajustes não diz "tudo certo" com relay respondendo 503/429 ou com a
 *     conexão WebSocket recusada.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { createElement } from 'react'
import { readFileSync } from 'node:fs'
import { render, cleanup, screen, renderHook, waitFor } from '@testing-library/react'
import { DriftSentToast, DRIFT_SENT_TEXT } from '../src/components/Feed/UndoToast'
import { synthesizeTag, useCardPlace } from '../src/components/Post/SubpostLayout'
import { loadCardPlace, cachedCardPlace, __clearCardPlaceCache } from '../src/lib/card-place'
import {
  activityDetail,
  activityText,
  postTextFromContent,
  type ActivityItem,
} from '../src/lib/activity'
import { activityInitials } from '../src/components/Activity/ActivityScreen'
import { initialsOf } from '../src/components/Profile/profile-utils'
import { OrderSheet } from '../src/components/Post/OrderSheet'
import {
  computeRelayStatus,
  probeAnswered,
  refreshRelayProbes,
  relayOk,
  relayStatusShort,
  useRelayProbeStore,
  _resetRelayStatusForTests,
} from '../src/lib/relay-status'
import { noteFailure, noteSuccess, _resetHealthForTests } from '../src/lib/relay-health'
import type { RelayRecord } from '../src/lib/relays'
import type { Post } from '../src/types/drift'

vi.mock('../src/lib/relay-probe', () => ({
  probeRelayReachable: vi.fn(async (url: string) => {
    if (url.includes('damus')) return { reachable: true, latencyMs: 80, nip11: null, status: 503 }
    if (url.includes('noslol')) return { reachable: true, latencyMs: 90, nip11: null, status: 429 }
    return { reachable: true, latencyMs: 40, nip11: null, status: 200 }
  }),
}))

const read = (f: string) => readFileSync(f, 'utf8')

afterEach(() => cleanup())

// ─── B3 ──────────────────────────────────────────────────────────────
describe('B3 · aviso do Drift enviado', () => {
  it('prova: diz que o post segue para quem confia em você', () => {
    expect(DRIFT_SENT_TEXT).toBe('Drift enviado. O post segue para quem confia em você.')
    render(createElement(DriftSentToast, { sent: { key: 1, newAccount: false }, onDone: () => {}, onExplain: () => {} }))
    expect(screen.getByTestId('drift-sent-toast').textContent).toBe(DRIFT_SENT_TEXT)
  })

  it('contraprova: nenhuma tela promete que quem só segue já vê', () => {
    expect(DRIFT_SENT_TEXT).not.toMatch(/quem segue/i)
    expect(read('src/components/Feed/UndoToast.tsx')).not.toContain('Quem segue você já vê')
    expect(read('src/components/Onboarding/OnboardingOverlay.tsx')).not.toMatch(/Quem segue você vê/)
    expect(DRIFT_SENT_TEXT).not.toMatch(/contágio|\d/i)
  })
})

// ─── B4 ──────────────────────────────────────────────────────────────
const basePost = {
  id: 'p1',
  authorPub: 'a'.repeat(64),
  createdAt: 0,
  subposts: [],
  location: { lat: -12.97, lng: -38.5, city: '', country: '' }, // Salvador
} as unknown as Post

describe('B4 · lugar na tag do card', () => {
  beforeEach(() => __clearCardPlaceCache())

  it('prova: city vazia + lat/lng → lugar resolvido (estado, regra do Mapa para 1 ponto)', async () => {
    expect(await loadCardPlace({ lat: -12.97, lng: -38.5 })).toBe('Bahia')
    expect(synthesizeTag(basePost, 'Bahia')).toBe('Bahia')
    expect(synthesizeTag({ ...basePost, category: 'notícias' } as Post, 'Bahia')).toBe('Notícias · Bahia')
  })

  it('prova: o hook resolve sob demanda e o card troca "Deriva" pelo lugar', async () => {
    const { result } = renderHook(() => useCardPlace(basePost.location))
    // Antes de o gazetteer carregar: "Deriva".
    expect(synthesizeTag(basePost, result.current)).toBe('Deriva')
    await waitFor(() => expect(result.current).toBe('Bahia'))
    expect(synthesizeTag(basePost, result.current)).toBe('Bahia')
    // Cache síncrono: o próximo card já monta com o lugar.
    expect(cachedCardPlace({ lat: -12.97, lng: -38.5 })).toBe('Bahia')
    const second = renderHook(() => useCardPlace(basePost.location))
    expect(second.result.current).toBe('Bahia')
  })

  it('contraprova: a cidade não aparece (k-anonimato), e sem local fica "Deriva"', async () => {
    const label = await loadCardPlace({ lat: -12.97, lng: -38.5 })
    expect(label).not.toBe('Salvador')
    expect(synthesizeTag({ ...basePost, location: null } as unknown as Post, null)).toBe('Deriva')
    const { result } = renderHook(() => useCardPlace(null))
    expect(result.current).toBeNull()
    // Balde sem nome no meio do oceano não vira tag.
    expect(await loadCardPlace({ lat: -40, lng: -20 })).toBeNull()
  })

  it('perf: o card não importa map-places/gazetteer estaticamente', () => {
    for (const f of ['src/components/Post/SubpostLayout.tsx', 'src/lib/card-place.ts']) {
      const src = read(f)
      expect(src).not.toMatch(/^import[^\n]*from '[^']*map-places'/m)
      expect(src).not.toMatch(/^import[^\n]*from '[^']*post-path'/m)
    }
    expect(read('src/lib/card-place.ts')).toMatch(/await import\('\.\/map-places'\)/)
  })
})

// ─── B8 ──────────────────────────────────────────────────────────────
describe('B8 · Atividade: nome inteiro e qual post', () => {
  const ACTOR = 'b'.repeat(64)
  const nameOf = (p: string) => (p === ACTOR ? 'Teste QA 2' : `anon…${p.slice(-6)}`)
  const reply: ActivityItem = { type: 'reply', id: 'c1', at: 1, actor: ACTOR, postId: 'p1', text: 'concordo muito' }
  const content = JSON.stringify({ subposts: [{ id: 's1', order: 0, text: 'Feira de sábado na praça\ncom música' }] })

  it('prova: nome de exibição inteiro, iniciais do card e trecho do post', () => {
    expect(activityText(reply, nameOf)).toBe('Teste QA 2 respondeu: “concordo muito”')
    expect(activityInitials('Teste QA 2', 'Teste QA 2')).toBe('T2')
    expect(activityInitials('Teste QA 2', 'Teste QA 2')).toBe(initialsOf({ displayName: 'Teste QA 2', name: null }, ACTOR))
    const text = postTextFromContent(content)
    expect(text).toBe('Feira de sábado na praça\ncom música')
    expect(activityDetail(reply, nameOf, () => text)).toBe('no seu post “Feira de sábado na praça com música”')
  })

  it('prova: post comprido vira trecho curto com "…"', () => {
    const long = 'Um texto bem comprido sobre a feira de sábado na praça central'
    const d = activityDetail(reply, nameOf, () => long)
    expect(d.startsWith('no seu post “Um texto bem comprido')).toBe(true)
    expect(d).toMatch(/…”$/)
  })

  it('contraprova: sem texto do post (só imagem / fora do banco) → "na conversa"', () => {
    expect(activityDetail(reply, nameOf)).toBe('na conversa')
    expect(activityDetail(reply, nameOf, () => undefined)).toBe('na conversa')
    expect(postTextFromContent(JSON.stringify({ subposts: [{ id: 's', order: 0, text: '  ' }] }))).toBeNull()
    expect(postTextFromContent('não é json')).toBeNull()
    expect(activityText(reply, nameOf)).not.toMatch(/^Teste respondeu/)
    // Sem nome conhecido: duas letras do nome de reserva, nada de "TQ".
    expect(activityInitials(undefined, 'anon…abc123')).toBe('AN')
  })
})

// ─── B9 ──────────────────────────────────────────────────────────────
describe('B9 · singular com 1', () => {
  it('prova: aria-label da Conversa usa "comentário" com 1', () => {
    const viewer = read('src/components/Post/PostViewer.tsx').replace(/\s+/g, ' ')
    expect(viewer).toContain("${commentCount === 1 ? 'comentário' : 'comentários'}")
    expect(viewer).not.toMatch(/\(\$\{commentCount\} comentários\)/)
  })

  it('prova: "Como este post foi ordenado" com 1 pessoa e 1 comentário', () => {
    render(createElement(OrderSheet, { terms: { spreads: 1, comments: 1, createdAt: 0, now: 3600 }, onClose: () => {} }))
    const t = screen.getByTestId('order-sheet').textContent ?? ''
    expect(t).toMatch(/1 pessoa(?!s)/)
    expect(t).toMatch(/1 comentário(?!s)/)
  })

  it('contraprova: com 2 continua no plural', () => {
    render(createElement(OrderSheet, { terms: { spreads: 2, comments: 2, createdAt: 0, now: 3600 }, onClose: () => {} }))
    const t = screen.getByTestId('order-sheet').textContent ?? ''
    expect(t).toContain('2 pessoas')
    expect(t).toContain('2 comentários')
  })
})

// ─── B10 ─────────────────────────────────────────────────────────────
function relay(url: string, extra: Partial<RelayRecord> = {}): RelayRecord {
  return {
    url,
    read: true,
    write: true,
    source: 'seed',
    addedAt: 0,
    lastOkAt: null,
    lastErr: null,
    enabled: true,
    demotedUntil: 0,
    consecutiveFails: 0,
    ...extra,
  } as RelayRecord
}
const DAMUS = 'wss://relay.damus.io'
const NOSLOL = 'wss://noslol.exemplo'
const PRIMAL = 'wss://relay.primal.net'

describe('B10 · status dos relays honesto', () => {
  beforeEach(() => {
    _resetRelayStatusForTests()
    _resetHealthForTests()
  })

  it('prova: HTTP 503 / 429 no teste não conta como "respondendo"', async () => {
    expect(probeAnswered({ reachable: true, status: 503 })).toBe(false)
    expect(probeAnswered({ reachable: true, status: 429 })).toBe(false)
    expect(probeAnswered({ reachable: true, status: 200 })).toBe(true)
    expect(probeAnswered({ reachable: true, status: null })).toBe(true) // opaco (no-cors)
    expect(probeAnswered({ reachable: false })).toBe(false)
    await refreshRelayProbes([DAMUS, NOSLOL, PRIMAL], { force: true })
    const s = computeRelayStatus([relay(DAMUS), relay(NOSLOL), relay(PRIMAL)], useRelayProbeStore.getState().probes, () => null)
    expect(s).toMatchObject({ total: 3, responding: 1, checking: 0 })
    expect(relayStatusShort(s)).toBe('1 de 3 respondendo')
  })

  it('prova: conexão WebSocket recusada vence o teste HTTP que respondeu', () => {
    const now = Date.now()
    noteSuccess(DAMUS, now - 60_000)
    noteFailure(DAMUS, now) // 503 no upgrade, depois do último sucesso
    const probes = { [DAMUS]: { reachable: true, latencyMs: 50 }, [PRIMAL]: { reachable: true, latencyMs: 40 }, [NOSLOL]: { reachable: true, latencyMs: 40 } }
    const s = computeRelayStatus([relay(DAMUS), relay(NOSLOL), relay(PRIMAL)], probes)
    expect(s.byUrl[DAMUS]!.ok).toBe(false)
    expect(relayStatusShort(s)).toBe('2 de 3 respondendo')
    expect(relayStatusShort(s)).not.toMatch(/tudo certo/i)
  })

  it('contraprova: relay que voltou (sucesso depois da falha) conta de novo; todos ok → "tudo certo"', () => {
    const now = Date.now()
    noteFailure(DAMUS, now - 60_000)
    noteSuccess(DAMUS, now)
    expect(relayOk({ lastOkAt: now, lastErr: null }, { reachable: true, latencyMs: 30 }, { lastFailureAt: now - 60_000, lastSuccessAt: now })).toBe(true)
    const probes = { [DAMUS]: { reachable: true, latencyMs: 50 }, [PRIMAL]: { reachable: true, latencyMs: 40 }, [NOSLOL]: { reachable: true, latencyMs: 40 } }
    const s = computeRelayStatus([relay(DAMUS), relay(NOSLOL), relay(PRIMAL)], probes)
    expect(relayStatusShort(s)).toBe('3 relays · tudo certo')
  })

  it('o pool grava a volta do relay (só na transição falha → conectou)', () => {
    const wss = read('src/lib/transport/wss.ts')
    expect(wss).toMatch(/pool\.onRelayConnectionSuccess = /)
    // A falha não é gravada de novo pelo pool (o publish já grava).
    expect(wss).not.toMatch(/pool\.onRelayConnectionFailure = /)
  })
})
