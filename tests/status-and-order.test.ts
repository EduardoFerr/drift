/**
 * De-para v3.1 — F09–F10/F109 ("status no topo") e F18 (DERIVA → 02b).
 * Prova e contraprova.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { statusBandState } from '../src/lib/status-band'
import { orderTerms } from '../src/components/Post/OrderSheet'
import { buildFanItems } from '../src/lib/actions-fan'

const ok = { online: true, syncActive: true, queued: 0, degraded: 0 }
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

describe('Faixa de status — prova', () => {
  it('sem conexão: "Sem conexão · posts salvos", com a fila quando houver', () => {
    expect(statusBandState({ ...ok, online: false })?.text).toBe('Sem conexão · posts salvos')
    expect(statusBandState({ ...ok, online: false, queued: 2 })?.text).toBe('Sem conexão · posts salvos · 2 na fila')
  })
  it('relays caídos ou fila pendente também mostram a faixa', () => {
    expect(statusBandState({ ...ok, syncActive: false })).not.toBeNull()
    expect(statusBandState({ ...ok, queued: 1 })?.text).toMatch(/^1 na fila/)
  })
  it('a faixa reage ao evento "offline" na hora e tem 44 px e "Ver"', () => {
    const band = strip(readFileSync('src/components/Feed/StatusBand.tsx', 'utf8'))
    expect(band).toMatch(/addEventListener\('offline'/)
    expect(band).toMatch(/min-h-11/)
    expect(band).toMatch(/>\s*Ver\s*</)
    expect(band).toMatch(/role="status"/)
  })
})

describe('Faixa de status — contraprova', () => {
  it('tudo certo: nada (null → nenhum elemento no DOM)', () => {
    expect(statusBandState(ok)).toBeNull()
  })
  it('o topo não tem mais contador de eventos, ícone de GPS nem de rede', () => {
    const app = strip(readFileSync('src/App.tsx', 'utf8'))
    expect(app).not.toMatch(/function StatusIndicators/)
    expect(app).not.toMatch(/eventos recebidos — abrir painel de status/)
    expect(app).not.toMatch(/abrir granularidade de gps/)
  })
})

describe('DERIVA → "Como este post foi ordenado" — prova', () => {
  it('termos batem com scoring.ts: drift, conversa e idade', () => {
    const t = orderTerms({ spreads: 214, comments: 12, createdAt: 0, now: 3 * 3600 })
    expect(t.drift).toBe(214)
    expect(t.conversa).toBe(12)
    expect(t.idadeHoras).toBe(3)
    expect(t.divisor).toBeCloseTo(Math.pow(5, 1.5))
  })
  it('o menu do post tem o item "como foi ordenado"', () => {
    const noop = () => {}
    const items = buildFanItems({
      isMine: false, pinned: false, isFollowing: false, currentHasImage: false,
      handlers: { onPinToggle: noop, onFollowToggle: noop, onMute: noop, onSharePost: noop, onShareImage: noop, onOpenModeration: noop, onOpenOrder: noop },
    })
    expect(items.map((i) => i.key)).toContain('ordem')
  })
})

describe('DERIVA → "Como este post foi ordenado" — contraprova', () => {
  it('nem o sink nem o valor final aparecem', () => {
    const t = orderTerms({ spreads: 1, comments: 0, createdAt: 0, now: 0 }) as Record<string, unknown>
    expect(Object.keys(t)).not.toContain('sink')
    expect(Object.keys(t)).not.toContain('score')
    const sheet = strip(readFileSync('src/components/Post/OrderSheet.tsx', 'utf8'))
    expect(sheet).not.toMatch(/buries|post\.score|calculateScore/)
  })
  it('a pílula DERIVA saiu do topo', () => {
    const app = strip(readFileSync('src/App.tsx', 'utf8'))
    expect(app).not.toMatch(/deriva\{' '\}/)
    expect(app).not.toMatch(/formatScore\(/)
  })
})
