/**
 * CLS na main (Lighthouse 0,207 > 0,1, 2026-12-08). Duas causas:
 * 1) a faixa "Relays sem resposta" piscava no boot e empurrava o feed;
 * 2) o esqueleto de carregamento das layers entrava no fluxo acima de <main>.
 * Prova: a faixa espera SYNC_GRACE_MS e flutua fora do fluxo; o esqueleto é fixed.
 * Contraprova: sem conexão e fila continuam aparecendo na hora.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { statusBandState, SYNC_GRACE_MS } from '../src/lib/status-band'

const ok = { online: true, syncActive: true, queued: 0, degraded: 0 }
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

describe('CLS — prova', () => {
  it('sync inativo no boot não mostra a faixa antes da carência', () => {
    expect(statusBandState({ ...ok, syncActive: false, syncGraceOver: false })).toBeNull()
    expect(SYNC_GRACE_MS).toBeGreaterThanOrEqual(5000)
  })
  it('a faixa fica num wrapper absolute abaixo do header (fora do fluxo)', () => {
    const app = strip(readFileSync('src/App.tsx', 'utf8'))
    expect(app).toMatch(/absolute inset-x-0 top-full[^"]*">\s*<StatusBand/)
    expect(app).toMatch(/className="relative z-20 shrink-0 px-5 pt-4"/)
  })
  it('o esqueleto das layers é fixed, como a própria layer', () => {
    const lr = readFileSync('src/components/UI/LayerRenderer.tsx', 'utf8')
    expect(lr).toMatch(/data-testid="layer-skeleton"\s*className="fixed inset-0/)
  })
})

describe('CLS — contraprova', () => {
  it('passada a carência, relays sem resposta aparecem', () => {
    expect(statusBandState({ ...ok, syncActive: false, syncGraceOver: true })?.text).toMatch(/^Relays sem resposta/)
  })
  it('sem conexão e fila não esperam carência', () => {
    expect(statusBandState({ ...ok, online: false, syncActive: false, syncGraceOver: false })?.text).toMatch(/^Sem conexão/)
    expect(statusBandState({ ...ok, queued: 1, syncGraceOver: false })?.text).toMatch(/^1 na fila/)
  })
})
