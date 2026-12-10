// @vitest-environment jsdom
/**
 * Rodada 3 · Mapa — a malha viral volta: MapLibre GL + deck.gl dentro da
 * tela Mapa v3.1, com o SVG local (CityMap) como alternativa.
 *
 * Cobre:
 *   1. chunk preguiçoso — o MapScreen não importa MapLibre/deck.gl
 *      estaticamente; só `lazy(() => import('./SpreadMap'))`;
 *   2. sem WebGL → desenho local (CityMap) com aviso; offline/falha idem;
 *   3. k-anonimato nos arcos — ponta de arco em cidade com < 3 pessoas
 *      sobe para o estado, igual aos pontos;
 *   4. URL de tiles própria validada (https + {z}{x}{y});
 *   5. "Sem mapa externo" — nenhum MapLibre carregado, nenhum tile pedido;
 *   6. reduzir movimento — arcos completos, sem animação.
 *
 * MapLibre não roda em jsdom (WebGL): o caminho do mapa de fundo usa um
 * MapLibre/deck.gl falsos (useMapDeps mockado) e confere as camadas.
 * Dados sintéticos, sem pessoas reais.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { render, screen, cleanup, act, fireEvent, waitFor } from '@testing-library/react'

const H = vi.hoisted(() => ({
  webgl: false,
  reduced: false,
  posts: [] as unknown[],
  spreads: [] as unknown[],
  throwOnCreate: false,
  maps: [] as Array<{ handlers: Record<string, Array<(e?: unknown) => void>>; opts: Record<string, unknown>; removed: boolean }>,
  overlays: [] as Array<{ layers: Array<{ id: string; props: Record<string, unknown> }> }>,
  loadCalls: 0,
}))

vi.mock('framer-motion', async (orig) => {
  const mod = await orig<typeof import('framer-motion')>()
  return { ...mod, useReducedMotion: () => H.reduced }
})
vi.mock('../src/lib/db', () => ({
  db: { get: vi.fn(async () => null), exec: vi.fn(async () => []), run: vi.fn(async () => {}), batch: vi.fn() },
}))
vi.mock('../src/components/Map/loaders', () => ({
  fallbackName: (p: string) => `anon…${p.slice(-6)}`,
  loadNames: vi.fn(async () => new Map()),
  loadAreaPosts: vi.fn(async () => H.posts),
  loadAreaSpreads: vi.fn(async () => H.spreads),
  countFollows: vi.fn(async () => 0),
  loadPostPath: vi.fn(async () => null),
}))
vi.mock('../src/lib/map-tiles', async (orig) => {
  const mod = await orig<typeof import('../src/lib/map-tiles')>()
  return { ...mod, hasWebGL: () => H.webgl }
})
vi.mock('../src/components/Map/useMapDeps', () => {
  class FakeMap {
    handlers: Record<string, Array<(e?: unknown) => void>> = {}
    removed = false
    constructor(public opts: Record<string, unknown>) {
      if (H.throwOnCreate) throw new Error('sem contexto WebGL')
      H.maps.push(this)
    }
    on(ev: string, fn: (e?: unknown) => void) { (this.handlers[ev] ||= []).push(fn) }
    addControl() {}
    remove() { this.removed = true }
    getCanvas() { return document.createElement('canvas') }
    jumpTo() {}
    fitBounds() {}
  }
  class FakeOverlay {
    layers: Array<{ id: string; props: Record<string, unknown> }> = []
    constructor() { H.overlays.push(this) }
    setProps(p: { layers: Array<{ id: string; props: Record<string, unknown> }> }) { this.layers = p.layers }
  }
  class FakeLayer {
    id: string
    constructor(public props: Record<string, unknown>) { this.id = String(props.id) }
  }
  return {
    loadMapDeps: async () => {
      H.loadCalls += 1
      return { maplibregl: { Map: FakeMap }, MapboxOverlay: FakeOverlay, layers: { ScatterplotLayer: FakeLayer, ArcLayer: FakeLayer } }
    },
  }
})

import { db } from '../src/lib/db'
import { MapScreen, mapBaseState, fallbackNote } from '../src/components/Map/MapScreen'
import { MapBaseSettings } from '../src/components/Map/MapBaseSettings'
import { SpreadMap, modelBounds, timedArcs, visibleDots } from '../src/components/Map/SpreadMap'
import { LOAD_TIMEOUT_MS, TILE_ERRORS_BEFORE_FAIL } from '../src/components/Map/useMapInstance'
import { deriveAreaMap, DAY_SEC, type AreaPostInput, type AreaSpreadInput } from '../src/lib/map-view'
import { mapBasePref } from '../src/lib/map-base-pref'
import { usePrefsStore } from '../src/lib/prefs'
import { buildMapStyle, isValidTileUrl, OPENFREEMAP_DARK_STYLE, OPENFREEMAP_LIGHT_STYLE, tileUrlProblem, usesDefaultTiles } from '../src/lib/map-tiles'
import { buildVisSegs, DRAW_FRAC, glowDensityFactor, type TimedArc } from '../src/lib/map-color'

// Agora real: a tela lê as últimas 24 h a partir de Date.now().
const NOW = Math.floor(Date.now() / 1000)
const HR = 3600
const SALVADOR = { lat: -12.97, lng: -38.5 }
const FORTALEZA = { lat: -3.73, lng: -38.52 }
const RECIFE = { lat: -8.05, lng: -34.88 }

function post(id: string, author: string, loc: { lat: number; lng: number }, ago = 5): AreaPostInput {
  return { id, authorPub: author, createdAt: NOW - ago * HR, location: loc }
}
function spread(postId: string, author: string, from: { lat: number; lng: number }, spreader: string, to: { lat: number; lng: number }, ago = 2): AreaSpreadInput {
  return { postId, authorPub: author, from, spreaderPub: spreader, to, createdAt: NOW - ago * HR }
}

beforeEach(() => {
  H.webgl = false
  H.reduced = false
  H.posts = []
  H.spreads = []
  H.throwOnCreate = false
  H.maps.length = 0
  H.overlays.length = 0
  H.loadCalls = 0
  mapBasePref.setState({ externalOff: false, loaded: true })
  usePrefsStore.setState({ map_tile_url_template: undefined })
  vi.mocked(db.run).mockClear()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

// ─── 1 · chunk preguiçoso ───────────────────────────────────────────────

describe('Mapa · chunk preguiçoso do mapa de fundo', () => {
  const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
  const MS = strip(readFileSync('src/components/Map/MapScreen.tsx', 'utf8'))

  it('PROVA: MapScreen carrega o SpreadMap só por lazy(import())', () => {
    expect(MS).toMatch(/lazy\(\(\) => import\('\.\/SpreadMap'\)/)
  })

  it('CONTRAPROVA: MapScreen não importa MapLibre, deck.gl, SpreadMap nem useMapDeps estaticamente', () => {
    const staticImports = [...MS.matchAll(/^import\s+(?!type\b)[^;]*?from\s+'([^']+)'/gm)].map((m) => m[1])
    expect(staticImports.filter((p) => /maplibre|deck\.gl|SpreadMap|useMapDeps|useMapInstance|spreadMapLayers/.test(p!))).toEqual([])
  })

  it('useMapDeps baixa MapLibre e deck.gl por import(), nunca estático', () => {
    const DEPS = strip(readFileSync('src/components/Map/useMapDeps.ts', 'utf8'))
    expect(DEPS).toMatch(/import\('maplibre-gl'\)/)
    expect(DEPS).toMatch(/import\('\.\/spreadMapLayers'\)/)
    expect(DEPS).not.toMatch(/^import\s+[^t][^;]*from\s+'(maplibre-gl|@deck\.gl)/m)
  })

  it('o entry só chega ao Mapa por lazy (App.tsx)', () => {
    const APP = readFileSync('src/App.tsx', 'utf8')
    expect(APP).toMatch(/const MapScreen = lazy\(\(\) => import\('\.\/components\/Map\/MapScreen'\)/)
    expect(APP).not.toMatch(/from '\.\/components\/Map\/(SpreadMap|useMapDeps)'/)
  })
})

// ─── 2 · fallback para o desenho local ──────────────────────────────────

describe('Mapa · desenho local quando não dá para usar o mapa de fundo', () => {
  it('PROVA: sem WebGL → CityMap (SVG) e aviso; MapLibre nem baixa', async () => {
    H.posts = [post('a', 'p1', SALVADOR), post('b', 'p2', SALVADOR), post('c', 'p3', SALVADOR)]
    render(createElement(MapScreen, { variant: 'page' }))
    await screen.findByTestId('city-map')
    expect(screen.queryByTestId('spread-map')).toBeNull()
    expect(screen.getByTestId('map-fallback-note').textContent).toMatch(/não desenha o mapa de fundo/)
    expect(H.loadCalls).toBe(0)
  })

  it('mapBaseState: ordem das razões', () => {
    const ok = { externalOff: false, prefLoaded: true, webgl: true, online: true, failed: null }
    expect(mapBaseState(ok)).toBe('gl')
    expect(mapBaseState({ ...ok, prefLoaded: false })).toBe('pending')
    expect(mapBaseState({ ...ok, externalOff: true, webgl: false })).toBe('off')
    expect(mapBaseState({ ...ok, webgl: false })).toBe('no-webgl')
    expect(mapBaseState({ ...ok, online: false })).toBe('offline')
    expect(mapBaseState({ ...ok, failed: 'tiles' })).toBe('tiles')
    expect(fallbackNote('gl')).toBeNull()
    expect(fallbackNote('off')).toBeNull()
    expect(fallbackNote('tiles')).toMatch(/não carregou/)
  })

  it('PROVA: tiles falham (erros seguidos sem nenhum tile) → volta ao CityMap com aviso', async () => {
    H.webgl = true
    H.posts = [post('a', 'p1', SALVADOR), post('b', 'p2', SALVADOR), post('c', 'p3', SALVADOR)]
    render(createElement(MapScreen, { variant: 'page' }))
    await screen.findByTestId('spread-map')
    await waitFor(() => expect(H.maps.length).toBe(1))
    const map = H.maps[0]!
    act(() => { for (let i = 0; i < TILE_ERRORS_BEFORE_FAIL; i++) map.handlers.error!.forEach((f) => f({ error: new Error('tile') })) })
    await screen.findByTestId('city-map')
    expect(screen.queryByTestId('spread-map')).toBeNull()
    expect(screen.getByTestId('map-fallback-note').textContent).toMatch(/não carregou/)
    expect(map.removed).toBe(true)
  })

  it('CONTRAPROVA: erro de tile depois de tiles bons não derruba o mapa', async () => {
    H.webgl = true
    H.posts = [post('a', 'p1', SALVADOR), post('b', 'p2', SALVADOR), post('c', 'p3', SALVADOR)]
    render(createElement(MapScreen, { variant: 'page' }))
    await screen.findByTestId('spread-map')
    await waitFor(() => expect(H.maps.length).toBe(1))
    const map = H.maps[0]!
    act(() => {
      map.handlers.data!.forEach((f) => f({ dataType: 'source', tile: {} }))
      for (let i = 0; i < 5; i++) map.handlers.error!.forEach((f) => f({}))
    })
    expect(screen.getByTestId('spread-map')).toBeTruthy()
    expect(screen.queryByTestId('map-fallback-note')).toBeNull()
  })

  it('PROVA: sem contexto WebGL na criação do mapa → onFail("webgl")', async () => {
    H.throwOnCreate = true
    const onFail = vi.fn()
    const model = deriveAreaMap([post('a', 'p1', SALVADOR)], NOW)
    render(createElement(SpreadMap, { model, mode: 'global', cursor: 1, reduced: false, label: 'Mapa', mapStyle: buildMapStyle(null, true), dark: true, framing: 'fit-bounds', onFail }))
    await waitFor(() => expect(onFail).toHaveBeenCalledWith('webgl'))
  })

  it('PROVA: o mapa não termina de carregar em LOAD_TIMEOUT_MS → onFail("tiles")', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const onFail = vi.fn()
    const model = deriveAreaMap([post('a', 'p1', SALVADOR)], NOW)
    render(createElement(SpreadMap, { model, mode: 'global', cursor: 1, reduced: false, label: 'Mapa', mapStyle: buildMapStyle(null, true), dark: true, framing: 'fit-bounds', onFail }))
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(H.maps.length).toBe(1)
    act(() => { vi.advanceTimersByTime(LOAD_TIMEOUT_MS + 1) })
    expect(onFail).toHaveBeenCalledWith('tiles')
  })

  it('PROVA (r4): o estilo padrão nem chega (erro antes de style.load) → onFail("tiles") na hora', async () => {
    const onFail = vi.fn()
    const model = deriveAreaMap([post('a', 'p1', SALVADOR)], NOW)
    render(createElement(SpreadMap, { model, mode: 'global', cursor: 1, reduced: false, label: 'Mapa', mapStyle: buildMapStyle(null, true), dark: true, framing: 'fit-bounds', onFail }))
    await waitFor(() => expect(H.maps.length).toBe(1))
    act(() => { H.maps[0]!.handlers.error!.forEach((f) => f({})) })
    expect(onFail).toHaveBeenCalledWith('tiles')
  })

  it('CONTRAPROVA (r4): estilo carregou, 1 erro de tile isolado não derruba o mapa', async () => {
    const onFail = vi.fn()
    const model = deriveAreaMap([post('a', 'p1', SALVADOR)], NOW)
    render(createElement(SpreadMap, { model, mode: 'global', cursor: 1, reduced: false, label: 'Mapa', mapStyle: buildMapStyle(null, true), dark: true, framing: 'fit-bounds', onFail }))
    await waitFor(() => expect(H.maps.length).toBe(1))
    act(() => { H.maps[0]!.handlers['style.load']!.forEach((f) => f()) })
    act(() => { H.maps[0]!.handlers.error!.forEach((f) => f({})) })
    expect(onFail).not.toHaveBeenCalled()
  })

  it('CONTRAPROVA (r4): rede lenta que já recebeu tile não cai no desenho local', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const onFail = vi.fn()
    const model = deriveAreaMap([post('a', 'p1', SALVADOR)], NOW)
    render(createElement(SpreadMap, { model, mode: 'global', cursor: 1, reduced: false, label: 'Mapa', mapStyle: buildMapStyle(null, true), dark: true, framing: 'fit-bounds', onFail }))
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    act(() => { H.maps[0]!.handlers.data!.forEach((f) => f({ dataType: 'source', tile: {} })) })
    act(() => { vi.advanceTimersByTime(LOAD_TIMEOUT_MS + 1) })
    expect(onFail).not.toHaveBeenCalled()
  })

  it('CONTRAPROVA: carregou antes do prazo → sem falha', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const onFail = vi.fn()
    const model = deriveAreaMap([post('a', 'p1', SALVADOR)], NOW)
    render(createElement(SpreadMap, { model, mode: 'global', cursor: 1, reduced: false, label: 'Mapa', mapStyle: buildMapStyle(null, true), dark: true, framing: 'fit-bounds', onFail }))
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    act(() => { H.maps[0]!.handlers.load!.forEach((f) => f()) })
    act(() => { vi.advanceTimersByTime(LOAD_TIMEOUT_MS + 1) })
    expect(onFail).not.toHaveBeenCalled()
  })
})

// ─── 3 · k-anonimato nos arcos ──────────────────────────────────────────

describe('Mapa · malha com k-anonimato (K ≥ 3)', () => {
  it('PROVA: ponta de arco em cidade com < 3 pessoas aparece como o estado, nunca a cidade', () => {
    // Salvador: 3 autores (cidade nomeada). Fortaleza: 1 pessoa que espalhou.
    const posts = [post('a', 'p1', SALVADOR), post('b', 'p2', SALVADOR), post('c', 'p3', SALVADOR)]
    const m = deriveAreaMap(posts, NOW, DAY_SEC, [spread('a', 'p1', SALVADOR, 's1', FORTALEZA)])
    expect(m.arcs).toHaveLength(1)
    expect(m.arcs[0]!.from.label).toBe('Salvador')
    expect(m.arcs[0]!.to.level).toBe('region')
    expect(m.arcs[0]!.to.label).toBe('Ceará')
    // As coordenadas são as do centro do estado, não as da cidade.
    expect(m.arcs[0]!.to.lat).not.toBeCloseTo(FORTALEZA.lat, 1)
    const labels = JSON.stringify(m)
    expect(labels).not.toContain('Fortaleza')
  })

  it('CONTRAPROVA: com 3 pessoas distintas em Fortaleza, a cidade aparece na ponta do arco', () => {
    const posts = [post('a', 'p1', SALVADOR), post('b', 'p2', SALVADOR), post('c', 'p3', SALVADOR)]
    const m = deriveAreaMap(posts, NOW, DAY_SEC, [
      spread('a', 'p1', SALVADOR, 's1', FORTALEZA),
      spread('b', 'p2', SALVADOR, 's2', FORTALEZA),
      spread('c', 'p3', SALVADOR, 's3', FORTALEZA),
    ])
    expect(m.arcs).toHaveLength(1)
    expect(m.arcs[0]!.to.label).toBe('Fortaleza')
    expect(m.arcs[0]!.count).toBe(3)
  })

  it('a mesma pessoa espalhando 3 vezes não conta como 3 pessoas', () => {
    const posts = [post('a', 'p1', SALVADOR), post('b', 'p2', SALVADOR), post('c', 'p3', SALVADOR)]
    const m = deriveAreaMap(posts, NOW, DAY_SEC, [
      spread('a', 'p1', SALVADOR, 's1', FORTALEZA),
      spread('b', 'p2', SALVADOR, 's1', FORTALEZA),
      spread('c', 'p3', SALVADOR, 's1', FORTALEZA),
    ])
    expect(m.arcs[0]!.to.label).toBe('Ceará')
  })

  it('pontos e arcos usam o mesmo lugar exibido (sem "Salvador" num e "Bahia" no outro)', () => {
    // Salvador: 1 autor + 2 que espalharam ali = 3 pessoas → cidade nos dois.
    const posts = [post('a', 'p1', SALVADOR)]
    const m = deriveAreaMap(posts, NOW, DAY_SEC, [
      spread('x', 'q1', RECIFE, 's1', SALVADOR),
      spread('y', 'q2', RECIFE, 's2', SALVADOR),
    ])
    expect(m.points.map((p) => p.place.label)).toEqual(['Salvador'])
    expect(m.arcs.every((a) => a.to.label === 'Salvador')).toBe(true)
  })

  it('Drift no mesmo lugar, do próprio autor ou fora da janela não vira arco', () => {
    const posts = [post('a', 'p1', SALVADOR), post('b', 'p2', SALVADOR), post('c', 'p3', SALVADOR)]
    const m = deriveAreaMap(posts, NOW, DAY_SEC, [
      spread('a', 'p1', SALVADOR, 's1', SALVADOR),
      spread('a', 'p1', SALVADOR, 'p1', RECIFE),
      spread('a', 'p1', SALVADOR, 's2', RECIFE, 30),
      { ...spread('a', 'p1', SALVADOR, 's3', RECIFE), to: null },
    ])
    expect(m.arcs).toEqual([])
  })

  it('PROVA (tela): o mapa de fundo recebe só lugares exibidos — sem coordenada de cidade com < 3 pessoas', async () => {
    H.webgl = true
    H.posts = [post('a', 'p1', SALVADOR, 1), post('b', 'p2', SALVADOR, 1), post('c', 'p3', SALVADOR, 1)]
    H.spreads = [spread('a', 'p1', SALVADOR, 's1', FORTALEZA, 1)]
    const now = Math.floor(Date.now() / 1000)
    H.posts = (H.posts as AreaPostInput[]).map((p) => ({ ...p, createdAt: now - HR }))
    H.spreads = (H.spreads as AreaSpreadInput[]).map((s) => ({ ...s, createdAt: now - HR / 2 }))
    render(createElement(MapScreen, { variant: 'page' }))
    await screen.findByTestId('spread-map')
    await waitFor(() => expect(H.overlays[0]?.layers.length ?? 0).toBeGreaterThan(0))
    const arcs = H.overlays[0]!.layers.find((l) => l.id === 'malha')!.props.data as Array<{ to: [number, number] }>
    expect(arcs).toHaveLength(1)
    const [lng, lat] = arcs[0]!.to
    expect(Math.abs(lat - FORTALEZA.lat) + Math.abs(lng - FORTALEZA.lng)).toBeGreaterThan(0.5)
  })
})

// ─── 4 · URL de tiles própria ───────────────────────────────────────────

describe('Mapa · servidor de tiles próprio', () => {
  it('PROVA: aceita https com {z}, {x} e {y}', () => {
    expect(tileUrlProblem('https://tiles.exemplo.org/{z}/{x}/{y}.png')).toBeNull()
    expect(isValidTileUrl('https://t.exemplo.org/a/{z}/{y}/{x}@2x.png')).toBe(true)
  })

  it('CONTRAPROVA: recusa http, sem marcadores, vazio e lixo', () => {
    expect(tileUrlProblem('http://tiles.exemplo.org/{z}/{x}/{y}.png')).toBe('https')
    expect(tileUrlProblem('https://tiles.exemplo.org/{z}/{x}.png')).toBe('marcadores')
    expect(tileUrlProblem('  ')).toBe('vazio')
    expect(tileUrlProblem('https://exa mple.org/{z}/{x}/{y}.png')).toBe('invalida')
    expect(tileUrlProblem('javascript:alert(1)//{z}{x}{y}')).toBe('https')
  })

  it('mapa em uso: o próprio só se válido; senão o OpenFreeMap escuro/claro pelo tema', () => {
    const own = buildMapStyle('https://t.exemplo.org/{z}/{x}/{y}.png', true)
    expect(typeof own).toBe('object')
    const raster = own as Exclude<typeof own, string>
    expect(raster.sources.base!.tiles).toEqual(['https://t.exemplo.org/{z}/{x}/{y}.png'])
    // Servidor próprio: sem glyphs/sprite, nenhuma fonte ou ícone de terceiros.
    expect(Object.keys(raster)).not.toContain('glyphs')
    expect(Object.keys(raster)).not.toContain('sprite')
    // Inválido (http) ou ausente: o estilo padrão do tema.
    expect(buildMapStyle('http://t.exemplo.org/{z}/{x}/{y}.png', true)).toBe(OPENFREEMAP_DARK_STYLE)
    expect(buildMapStyle(undefined, false)).toBe(OPENFREEMAP_LIGHT_STYLE)
    expect(usesDefaultTiles(undefined)).toBe(true)
    expect(usesDefaultTiles('https://t.exemplo.org/{z}/{x}/{y}.png')).toBe(false)
  })

  it('CONTRAPROVA: o CARTO (que passou a exigir chave) não é mais usado', () => {
    for (const dark of [true, false]) {
      expect(JSON.stringify(buildMapStyle(undefined, dark))).not.toMatch(/cartocdn/)
    }
  })

  it('PROVA (Ajustes): URL inválida mostra o motivo e não salva; válida salva', async () => {
    render(createElement(MapBaseSettings))
    const input = screen.getByLabelText('Seu servidor de tiles') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'http://tiles.exemplo.org/{z}/{x}/{y}.png' } })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar servidor de tiles' }))
    expect(screen.getByTestId('map-tile-url-hint').textContent).toMatch(/precisa começar com https/)
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(usePrefsStore.getState().map_tile_url_template).toBeUndefined()

    fireEvent.change(input, { target: { value: 'https://tiles.exemplo.org/{z}/{x}/{y}.png' } })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar servidor de tiles' }))
    await waitFor(() => expect(usePrefsStore.getState().map_tile_url_template).toBe('https://tiles.exemplo.org/{z}/{x}/{y}.png'))
  })

  it('com servidor próprio, a atribuição não fala em OpenFreeMap e o mapa usa só ele', async () => {
    H.webgl = true
    usePrefsStore.setState({ map_tile_url_template: 'https://t.exemplo.org/{z}/{x}/{y}.png' })
    H.posts = [post('a', 'p1', SALVADOR), post('b', 'p2', SALVADOR), post('c', 'p3', SALVADOR)]
    render(createElement(MapScreen, { variant: 'page' }))
    await screen.findByTestId('spread-map')
    await waitFor(() => expect(H.maps.length).toBe(1))
    const style = H.maps[0]!.opts.style as { sources: { base: { tiles: string[] } } }
    expect(style.sources.base.tiles).toEqual(['https://t.exemplo.org/{z}/{x}/{y}.png'])
    const attr = screen.getByTestId('map-attribution').textContent ?? ''
    expect(attr).toMatch(/OpenStreetMap/)
    expect(attr).not.toMatch(/OpenFreeMap/)
    expect(attr).toMatch(/tiles do seu servidor/)
  })
})

// ─── 5 · Sem mapa externo ───────────────────────────────────────────────

describe('Mapa · "Sem mapa externo"', () => {
  it('PROVA: ligado → CityMap, sem aviso de falha, MapLibre nem baixa (mesmo com WebGL)', async () => {
    H.webgl = true
    mapBasePref.setState({ externalOff: true, loaded: true })
    H.posts = [post('a', 'p1', SALVADOR), post('b', 'p2', SALVADOR), post('c', 'p3', SALVADOR)]
    render(createElement(MapScreen, { variant: 'page' }))
    await screen.findByTestId('city-map')
    expect(screen.queryByTestId('spread-map')).toBeNull()
    expect(screen.queryByTestId('map-fallback-note')).toBeNull()
    expect(screen.queryByTestId('map-attribution')).toBeNull()
    expect(H.loadCalls).toBe(0)
  })

  it('CONTRAPROVA: antes de ler a escolha do banco, nenhum mapa de fundo é montado', async () => {
    H.webgl = true
    mapBasePref.setState({ externalOff: false, loaded: false })
    H.posts = [post('a', 'p1', SALVADOR), post('b', 'p2', SALVADOR), post('c', 'p3', SALVADOR)]
    vi.mocked(db.get).mockImplementationOnce(async () => ({ value: '1' }))
    render(createElement(MapScreen, { variant: 'page' }))
    await screen.findByTestId('city-map')
    await waitFor(() => expect(mapBasePref.getState().loaded).toBe(true))
    expect(mapBasePref.getState().externalOff).toBe(true)
    expect(H.loadCalls).toBe(0)
  })

  it('CONTRAPROVA: desligado (padrão) com WebGL → mapa de fundo com créditos OSM/OpenFreeMap e "tiles externos"', async () => {
    H.webgl = true
    H.posts = [post('a', 'p1', SALVADOR), post('b', 'p2', SALVADOR), post('c', 'p3', SALVADOR)]
    render(createElement(MapScreen, { variant: 'page' }))
    await screen.findByTestId('spread-map')
    const attr = screen.getByTestId('map-attribution')
    expect(attr.textContent).toMatch(/OpenStreetMap/)
    expect(attr.textContent).toMatch(/OpenFreeMap/)
    const btn = screen.getByRole('button', { name: /Tiles externos/ })
    expect(btn.textContent).toBe('tiles externos')
  })

  it('a chave nos Ajustes grava map_external_off no banco local', async () => {
    render(createElement(MapBaseSettings))
    fireEvent.click(screen.getByRole('switch', { name: 'Sem mapa externo' }))
    await waitFor(() => expect(db.run).toHaveBeenCalled())
    const [, params] = vi.mocked(db.run).mock.calls[0]!
    expect(params).toEqual(['map_external_off', '1'])
    expect(mapBasePref.getState().externalOff).toBe(true)
    // Desligado o mapa externo, o campo do servidor some.
    expect(screen.queryByLabelText('Seu servidor de tiles')).toBeNull()
  })
})

// ─── 6 · tempo e reduzir movimento ──────────────────────────────────────

describe('Mapa · malha no tempo e reduzir movimento', () => {
  const arcs: TimedArc[] = [
    { key: 'a', from: [0, 0], to: [10, 0], t: 0.2, count: 1 },
    { key: 'b', from: [0, 0], to: [0, 10], t: 0.6, count: 2 },
  ]

  it('PROVA: arco aparece quando o cursor chega e cresce até o destino', () => {
    expect(buildVisSegs(arcs, 0.1, false)).toEqual([])
    const mid = buildVisSegs(arcs, 0.2 + DRAW_FRAC / 2, false)
    expect(mid.map((d) => d.key)).toEqual(['a'])
    expect(mid[0]!.draw).toBeCloseTo(0.5, 5)
    expect(mid[0]!.tip[0]).toBeGreaterThan(0)
    expect(mid[0]!.tip[0]).toBeLessThan(10)
    const end = buildVisSegs(arcs, 1, false)
    expect(end.map((d) => [d.draw, d.recency])).toEqual([[1, 1], [1, 1]])
  })

  it('PROVA: reduzir movimento → todos completos e parados, qualquer cursor', () => {
    const r = buildVisSegs(arcs, 0, true)
    expect(r).toHaveLength(2)
    expect(r.every((d) => d.draw === 1 && d.recency === 1 && d.tip === d.to)).toBe(true)
  })

  it('PROVA (tela): com reduzir movimento, sem ▶ e o mapa de fundo recebe os arcos no estado final', async () => {
    H.webgl = true
    H.reduced = true
    const now = Math.floor(Date.now() / 1000)
    H.posts = [1, 2, 3].map((i) => ({ ...post(`p${i}`, `a${i}`, SALVADOR), createdAt: now - 5 * HR }))
    H.spreads = [1, 2, 3].map((i) => ({ ...spread(`p${i}`, `a${i}`, SALVADOR, `s${i}`, RECIFE), createdAt: now - HR }))
    render(createElement(MapScreen, { variant: 'page' }))
    await screen.findByTestId('spread-map')
    expect(screen.queryByRole('button', { name: 'Reproduzir no tempo' })).toBeNull()
    await waitFor(() => expect(H.overlays[0]?.layers.length ?? 0).toBeGreaterThan(0))
    const data = H.overlays[0]!.layers.find((l) => l.id === 'malha')!.props.data as Array<{ draw: number }>
    expect(data.length).toBe(1)
    expect(data.every((d) => d.draw === 1)).toBe(true)
  })

  it('halo da malha encolhe com muitos arcos (restaurado do SpreadMap antigo)', () => {
    expect(glowDensityFactor(10)).toBe(1)
    expect(glowDensityFactor(200)).toBe(1)
    expect(glowDensityFactor(1000)).toBeCloseTo(0.2, 5)
    expect(glowDensityFactor(1e6)).toBe(0.12)
    expect(glowDensityFactor(Number.NaN)).toBe(1)
  })

  it('helpers do SpreadMap: pontos visíveis pelo cursor, arcos no tempo, caixa', () => {
    const m = deriveAreaMap(
      [post('a', 'p1', SALVADOR, 20), post('b', 'p2', SALVADOR, 20), post('c', 'p3', SALVADOR, 20), post('d', 'p4', RECIFE, 1)],
      NOW,
      DAY_SEC,
      [spread('a', 'p1', SALVADOR, 's1', RECIFE, 10)],
    )
    expect(visibleDots(m, 'global', 0.5).map((d) => d.key)).toEqual(['c:Salvador'])
    expect(visibleDots(m, 'global', 1)).toHaveLength(2)
    const ta = timedArcs(m)
    expect(ta).toHaveLength(1)
    expect(ta[0]!.t).toBeCloseTo((DAY_SEC - 10 * HR) / DAY_SEC, 5)
    const b = modelBounds(m)!
    expect(b[0][0]).toBeLessThanOrEqual(-38.5)
    expect(b[1][1]).toBeGreaterThanOrEqual(-8.4) // Recife com 1 pessoa → Pernambuco
    expect(modelBounds({ points: [], arcs: [], startAt: 0, endAt: 1 })).toBeNull()
  })
})

// ─── r4 · rótulos do mapa padrão em pt-BR ───────────────────────────────

import { isPlaceLabelLayer, localizeMapLabels, PT_NAME } from '../src/components/Map/mapLabels'

describe('r4 · rótulos do OpenFreeMap em português, sem caixa-alta', () => {
  const layers = [
    { id: 'place_country_major', type: 'symbol', layout: { 'text-field': ['get', 'name:latin'], 'text-transform': 'uppercase' } },
    { id: 'water_name', type: 'symbol', layout: { 'text-field': ['get', 'name:latin'] } },
    { id: 'label_country_1', type: 'symbol', layout: { 'text-field': ['get', 'name:latin'] } },
    { id: 'highway_name_motorway', type: 'symbol', layout: { 'text-field': ['get', 'ref'] } },
    { id: 'road', type: 'line', layout: {} },
  ]
  it('PROVA: lugar e água passam a name:pt, sem uppercase nem espaçamento', () => {
    const calls: Array<[string, string, unknown]> = []
    const n = localizeMapLabels({ getStyle: () => ({ layers }), setLayoutProperty: (l, p, v) => calls.push([l, p, v]) })
    expect(n).toBe(3)
    expect(calls).toContainEqual(['label_country_1', 'text-field', PT_NAME])
    expect(calls).toContainEqual(['place_country_major', 'text-field', PT_NAME])
    expect(calls).toContainEqual(['place_country_major', 'text-transform', 'none'])
    expect(calls).toContainEqual(['water_name', 'text-letter-spacing', 0])
  })
  it('CONTRAPROVA: rodovia e camada sem texto ficam como vêm', () => {
    expect(isPlaceLabelLayer(layers[3]!)).toBe(false)
    expect(isPlaceLabelLayer(layers[4]!)).toBe(false)
  })
})

// ─── r4 · a malha mostra a corrente (quem passou para quem) ─────────────

import { derivePostPath } from '../src/lib/post-path'

describe('r4 · malha em corrente: origem → A → B → C, não estrela', () => {
  const POA = { lat: -30.03, lng: -51.23 }
  const CWB = { lat: -25.43, lng: -49.27 }
  const SAO = { lat: -23.55, lng: -46.63 }
  const RIO = { lat: -22.91, lng: -43.17 }

  it('PROVA (Este post): cada um liga a quem já tinha o post perto e antes', () => {
    const path = derivePostPath({
      post: { id: 'p', authorPub: 'o', createdAt: NOW - 10 * HR, location: POA },
      spreads: [
        { pub: 'a', createdAt: NOW - 8 * HR, location: CWB },
        { pub: 'b', createdAt: NOW - 6 * HR, location: SAO },
        { pub: 'c', createdAt: NOW - 4 * HR, location: RIO },
      ],
    } as never)
    const gen = Object.fromEntries(path.people.map((p) => [p.pub, p.generation]))
    expect(gen).toMatchObject({ o: 0, a: 1, b: 2, c: 3 })
    // Arcos encadeados: a origem dá só UM arco; os outros saem de quem espalhou.
    const fromOrigin = path.edges.filter((e) => e.from.key === path.places[0]!.place.key)
    expect(path.edges.length).toBe(3)
    expect(fromOrigin.length).toBe(1)
  })

  it('PROVA (Global): a malha também encadeia dentro de cada post', () => {
    const posts = [post('p1', 'o', POA, 10)]
    const spreads = [
      spread('p1', 'o', POA, 'a', CWB, 8),
      spread('p1', 'o', POA, 'b', SAO, 6),
      spread('p1', 'o', POA, 'c', RIO, 4),
    ]
    const m = deriveAreaMap(posts, NOW, DAY_SEC, spreads)
    expect(m.arcs.length).toBe(3)
    const starts = new Set(m.arcs.map((a) => a.from.key))
    expect(starts.size).toBe(3) // não é estrela: cada arco sai de um lugar
  })

  it('CONTRAPROVA: quem espalhou ao lado da origem liga à origem, não a quem está longe', () => {
    const path = derivePostPath({
      post: { id: 'p', authorPub: 'o', createdAt: NOW - 10 * HR, location: POA },
      spreads: [
        { pub: 'a', createdAt: NOW - 9.9 * HR, location: RIO },
        { pub: 'b', createdAt: NOW - 9.8 * HR, location: { lat: -30.0, lng: -51.2 } },
      ],
    } as never)
    expect(path.people.find((p) => p.pub === 'b')!.parent).toBe(0)
  })
})
