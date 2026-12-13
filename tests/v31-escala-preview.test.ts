import { describe, expect, it } from 'vitest'
import { PRODUCTION_HOSTS, resolvePreviewScale } from '../src/config/time-scale'

const PREVIEW = 'drift-abc123-meu-time.vercel.app'

describe('escala só em preview publicado', () => {
  it('preview *.vercel.app aceita ?escala=120', () => {
    expect(resolvePreviewScale({ hostname: PREVIEW, search: '?escala=120' })).toBe(120)
  })
  it('sem parâmetro usa o último valor guardado; sem nada, 1', () => {
    expect(resolvePreviewScale({ hostname: PREVIEW, search: '', stored: '120' })).toBe(120)
    expect(resolvePreviewScale({ hostname: PREVIEW, search: '' })).toBe(1)
  })
  it('a URL vence o valor guardado', () => {
    expect(resolvePreviewScale({ hostname: PREVIEW, search: '?escala=60', stored: '120' })).toBe(60)
  })
  it('SEGURANÇA: o domínio de produção é sempre 1, com parâmetro ou valor guardado', () => {
    for (const host of PRODUCTION_HOSTS) {
      expect(resolvePreviewScale({ hostname: host, search: '?escala=120', stored: '120' })).toBe(1)
      expect(resolvePreviewScale({ hostname: host.toUpperCase(), search: '?escala=120' })).toBe(1)
    }
  })
  it('SEGURANÇA: qualquer outro domínio é 1', () => {
    for (const host of ['localhost', 'drift.example.com', 'vercel.app.evil.com', 'xvercel.app']) {
      expect(resolvePreviewScale({ hostname: host, search: '?escala=120' })).toBe(1)
    }
  })
  it('valores inválidos viram 1 e o teto vale', () => {
    for (const raw of ['0', '-5', 'abc', '', '1e3']) {
      expect(resolvePreviewScale({ hostname: PREVIEW, search: `?escala=${raw}` })).toBe(1)
    }
    expect(resolvePreviewScale({ hostname: PREVIEW, search: '?escala=999999' })).toBe(10_080)
  })
})
