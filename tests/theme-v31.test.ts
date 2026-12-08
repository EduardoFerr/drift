// @vitest-environment jsdom
/**
 * De-para v3.1 — F116–F117 "Temas e reduced motion".
 * Prova: Claro/Escuro/Sistema aplicam data-theme e theme-color; o boot
 * script aplica o tema antes do bundle (sem flash).
 * Contraprova: Cinder/Rosenholz → Escuro e Velatura → Claro sem perder a
 * escolha; valor inválido não vira tema.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  applyTheme,
  migrateThemeId,
  resolveTheme,
  getCurrentTheme,
  THEME_BG,
  THEME_STORAGE_KEY,
} from '../src/lib/theme'

function setDark(dark: boolean) {
  window.matchMedia = ((q: string) => ({
    matches: dark && q.includes('dark'),
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia
}

const mem = new Map<string, string>()
vi.stubGlobal('localStorage', {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
  clear: () => mem.clear(),
})

beforeEach(() => {
  document.head.innerHTML = '<meta name="theme-color" content="#0e0e12">'
  document.documentElement.removeAttribute('data-theme')
  document.documentElement.removeAttribute('data-theme-pref')
  localStorage.clear()
  setDark(false)
})

const meta = () => document.querySelector('meta[name="theme-color"]')!.getAttribute('content')

describe('tema v3.1 — prova', () => {
  it('Claro e Escuro aplicam data-theme e theme-color', () => {
    applyTheme('claro')
    expect(document.documentElement.dataset.theme).toBe('claro')
    expect(meta()).toBe(THEME_BG.claro)
    applyTheme('escuro')
    expect(document.documentElement.dataset.theme).toBe('escuro')
    expect(meta()).toBe(THEME_BG.escuro)
  })

  it('Sistema segue o aparelho e guarda a escolha "sistema"', () => {
    setDark(true)
    applyTheme('sistema')
    expect(document.documentElement.dataset.theme).toBe('escuro')
    expect(getCurrentTheme()).toBe('sistema')
    setDark(false)
    expect(resolveTheme('sistema')).toBe('claro')
  })

  it('a escolha é espelhada para o boot sem flash', () => {
    applyTheme('escuro')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('escuro')
  })

  it('theme-boot.js aplica o tema salvo antes do bundle', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'escuro')
    new Function(readFileSync(join(process.cwd(), 'public/theme-boot.js'), 'utf8'))()
    expect(document.documentElement.dataset.theme).toBe('escuro')
    expect(meta()).toBe(THEME_BG.escuro)
  })

  it('index.html carrega theme-boot.js no <head>, antes do bundle', () => {
    const html = readFileSync(join(process.cwd(), 'index.html'), 'utf8')
    const head = html.slice(0, html.indexOf('</head>'))
    expect(head).toContain('<script src="/theme-boot.js"></script>')
  })
})

describe('tema v3.1 — contraprova', () => {
  it('temas antigos migram pela luminância', () => {
    expect(migrateThemeId('cinder')).toBe('escuro')
    expect(migrateThemeId('rosenholz')).toBe('escuro')
    expect(migrateThemeId('velatura')).toBe('claro')
  })

  it('valor inválido não vira tema', () => {
    expect(migrateThemeId('neon')).toBeNull()
    expect(migrateThemeId(undefined)).toBeNull()
  })

  it('boot script migra tema antigo salvo', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'velatura')
    new Function(readFileSync(join(process.cwd(), 'public/theme-boot.js'), 'utf8'))()
    expect(document.documentElement.dataset.theme).toBe('claro')
  })
})
