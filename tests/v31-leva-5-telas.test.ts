// @vitest-environment jsdom
/**
 * Redesign v3.1 — leva 5, telas (Mapa 05/17d/17e, Caminho 06a/06b, Atividade 08a/08b).
 *
 * Prova: o Mapa abre em Global e o título/legenda mudam com o modo; ▶ anima
 * os arcos; "Ver como lista" mostra os lugares; o Caminho mostra a frase do
 * post; a Atividade mostra "Iara levou seu post para Salvador".
 * Contraprova: "Sua rede" desabilitado sem identidade; nada externo
 * (tile, imagem, script, MapLibre) no mapa; reduced-motion = estático;
 * cidade com 1 pessoa não é nomeada; quem só conversou é vazado; nenhuma
 * consulta toca a tabela de sinks.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { createElement } from 'react'
import { render, screen, fireEvent, cleanup, act, renderHook } from '@testing-library/react'
import { COMMENTS, ELISA, IARA, LIA, NAMES, PLACES, POST_ID, SPREADS, T0, H } from './v31-leva-5-fixture'

const reducedMotion = { value: false }
vi.mock('framer-motion', async (orig) => {
  const mod = await orig<typeof import('framer-motion')>()
  return { ...mod, useReducedMotion: () => reducedMotion.value }
})

const sqlLog: string[] = []
// Revisão A2 (2026-12-10): a regra única tira da conta quem deu Sink depois
// do Drift com um `NOT EXISTS (… buries …)`. Isso não lê nenhum número de
// Sink; fora essa cláusula, nenhuma consulta pode tocar a tabela.
const SINK_EXCLUSION = /AND NOT EXISTS \(SELECT 1 FROM buries bu WHERE[\s\S]*?bu\.created_at >= \w+\.created_at\)/g
const readsSinks = (s: string) => /buries|burier/i.test(s.replace(SINK_EXCLUSION, ''))
vi.mock('../src/lib/db', () => ({
  db: { exec: vi.fn(), get: vi.fn(), run: vi.fn(), batch: vi.fn() },
}))

import { db } from '../src/lib/db'
import { useBootStore } from '../src/lib/bootstrap'
import { useLayerStack } from '../src/lib/layer-stack'
import { MapScreen } from '../src/components/Map/MapScreen'
import { CityMap } from '../src/components/Map/CityMap'
import { usePlayCursor } from '../src/components/Map/MapTimeline'
import { PostPathScreen } from '../src/components/Path/PostPathScreen'
import { ActivityScreen } from '../src/components/Activity/ActivityScreen'
import { getMapLegend } from '../src/components/Feed/MapExplainerCard'
import { derivePostPath } from '../src/lib/post-path'
import { postMapModel } from '../src/lib/map-view'

const NOW = Math.floor(Date.now() / 1000)
const loc = (p: { lat: number; lng: number }) => JSON.stringify({ lat: p.lat, lng: p.lng, city: '', country: '' })
const content = JSON.stringify({ subposts: [{ id: 's0', order: 0, type: 'text', text: 'O preço do açaí na feira do Ver-o-Peso dobrou em 2 semanas.', imageUrl: null }] })

let follows = 0
function installDb() {
  sqlLog.length = 0
  vi.mocked(db.exec).mockImplementation(async (sql: string, params?: unknown[]) => {
    sqlLog.push(sql)
    if (sql.includes('FROM users_metadata')) {
      return (params as string[]).filter((p) => NAMES[p]).map((p) => ({ npub: p, display_name: NAMES[p], name: null })) as never
    }
    if (sql.includes('FROM spreads s JOIN posts')) {
      return SPREADS.map((s, i) => ({ id: i, post_id: POST_ID, spreader_pub: s.pub, created_at: s.createdAt, location: s.location ? loc(s.location) : null, event_id: `d${i}` })) as never
    }
    if (sql.includes('FROM comments c JOIN posts')) {
      return [{ id: 'c1', post_id: POST_ID, author_pub: LIA, created_at: T0 + 2 * H, content: 'Exato, por isso a previsão está tão alta.' }] as never
    }
    if (sql.includes('FROM follows WHERE following_pub')) return [{ follower_pub: LIA, created_at: T0 + 3 * H }] as never
    if (sql.includes('FROM posts WHERE author_pub')) return [{ id: POST_ID, created_at: T0, location: loc(PLACES.belem) }] as never
    // Exercício B8: texto do post respondido ("no seu post “…”").
    if (sql.includes('SELECT id, content FROM posts WHERE id IN')) return [{ id: POST_ID, content }] as never
    // RS-02: o Caminho lê `FROM spreads s WHERE s.post_id = ? AND <conta>`.
    if (sql.includes('FROM spreads WHERE post_id') || /FROM spreads s\s+WHERE s\.post_id/.test(sql)) {
      return SPREADS.map((s) => ({ spreader_pub: s.pub, created_at: s.createdAt, location: s.location ? loc(s.location) : null })) as never
    }
    if (sql.includes('FROM comments WHERE post_id')) return COMMENTS.map((c) => ({ author_pub: c.pub, created_at: c.createdAt })) as never
    if (sql.includes('FROM posts') && sql.includes('location IS NOT NULL')) {
      if (sql.includes('follows')) return [] as never
      return [
        ...['a', 'b', 'c'].map((p, i) => ({ id: `g${i}`, author_pub: p, created_at: NOW - (i + 1) * H, location: loc(PLACES.salvador) })),
        { id: 'g9', author_pub: 'z', created_at: NOW - H, location: loc(PLACES.fortaleza) },
      ] as never
    }
    return [] as never
  })
  vi.mocked(db.get).mockImplementation(async (sql: string) => {
    sqlLog.push(sql)
    if (sql.includes('FROM posts WHERE id')) return { id: POST_ID, author_pub: ELISA, created_at: T0, location: loc(PLACES.belem), content } as never
    if (sql.includes('FROM follows')) return { n: follows } as never
    return null as never
  })
}

function setIdentity(npub: string | null) {
  useBootStore.setState({ identity: npub ? ({ npub } as never) : null })
}

beforeEach(() => {
  reducedMotion.value = false
  follows = 0
  installDb()
  setIdentity(null)
  useLayerStack.setState({ layers: [] })
})
afterEach(() => cleanup())

describe('leva 5 · Mapa — prova', () => {
  it('abre em Global; título e legenda mudam com o modo', async () => {
    render(createElement(MapScreen, { onClose: () => {}, postId: POST_ID }))
    expect(screen.getByRole('tab', { name: 'Global' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByTestId('map-mode-title').textContent).toBe('Mapa · Global')
    expect((await screen.findByTestId('map-caption')).textContent).toBe(getMapLegend('global').caption)
    expect(screen.getByText(/Tamanho: quantos posts saíram dali/)).toBeTruthy()

    fireEvent.click(screen.getByRole('tab', { name: 'Este post' }))
    expect(screen.getByTestId('map-mode-title').textContent).toBe('Mapa · Este post')
    await screen.findByRole('button', { name: 'Ver caminho ›' })
    expect(screen.getByTestId('map-caption').textContent).toMatch(/14 espalharam · 7 cidades · Ver caminho ›/)
    expect(screen.getByText(/Onde há menos de 3 pessoas com local/)).toBeTruthy()
  })

  it('"Ver caminho ›" abre o Caminho deste post como layer', async () => {
    render(createElement(MapScreen, { postId: POST_ID, initialMode: 'post' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Ver caminho ›' }))
    const top = useLayerStack.getState().layers.at(-1)!
    expect(top.id).toBe('post-path')
    expect(top.component).toBe(PostPathScreen)
    expect(top.props).toEqual({ postId: POST_ID })
  })

  it('▶ anima os arcos: no começo nada desenhado, no fim tudo', () => {
    const model = postMapModel(derivePostPath({ post: { id: POST_ID, authorPub: ELISA, createdAt: T0, location: PLACES.belem }, spreads: SPREADS }))
    const at = (cursor: number) => {
      const { container, unmount } = render(createElement(CityMap, { model, mode: 'post', cursor, label: 'x' }))
      const offs = [...container.querySelectorAll('path[data-arc]')].map((p) => Number(p.getAttribute('stroke-dashoffset')))
      unmount()
      return offs
    }
    const start = at(0), end = at(1)
    expect(start.length).toBeGreaterThan(0)
    expect(start.every((o) => o === 1)).toBe(true)
    expect(end.every((o) => o === 0)).toBe(true)
  })

  it('▶ move o cursor de 0 a 1 no tempo', () => {
    const frames: FrameRequestCallback[] = []
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { frames.push(cb); return frames.length })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
    let t = 0
    vi.spyOn(performance, 'now').mockImplementation(() => t)
    const { result } = renderHook(() => usePlayCursor(1))
    act(() => result.current.toggle())
    expect(result.current.playing).toBe(true)
    expect(result.current.cursor).toBe(0)
    act(() => { t = 3000; frames.shift()!(t) })
    expect(result.current.cursor).toBeCloseTo(0.5, 1)
    act(() => { t = 7000; frames.shift()!(t) })
    expect(result.current.cursor).toBe(1)
    expect(result.current.playing).toBe(false)
    raf.mockRestore()
  })

  it('17e: "Ver como lista" mostra os lugares; "Ver no mapa" volta', async () => {
    render(createElement(MapScreen, { postId: POST_ID, initialMode: 'post' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Ver como lista ›' }))
    const list = screen.getByTestId('map-list')
    expect(list.textContent).toMatch(/Paráorigem/)
    expect(list.textContent).toMatch(/São Paulo \(estado\)poucas pessoas: mostrado no estado/)
    expect(list.textContent).toMatch(/Cearápoucas pessoas: mostrado no estado/)
    fireEvent.click(screen.getByRole('button', { name: 'Ver no mapa' }))
    expect(screen.queryByTestId('map-list')).toBeNull()
  })

  it('17d: Sua rede sem ninguém seguido mostra o vazio e "Ver Global"', async () => {
    setIdentity(ELISA)
    render(createElement(MapScreen, { initialMode: 'network' }))
    expect(await screen.findByText('Você ainda não segue ninguém.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Ver Global' }))
    expect(screen.getByRole('tab', { name: 'Global' }).getAttribute('aria-selected')).toBe('true')
  })

  it('17d: seguindo gente sem local → "Ninguém da sua rede mostra o local ainda."', async () => {
    setIdentity(ELISA)
    follows = 4
    render(createElement(MapScreen, { initialMode: 'network' }))
    expect(await screen.findByText('Ninguém da sua rede mostra o local ainda.')).toBeTruthy()
  })
})

describe('leva 5 · Mapa — contraprova', () => {
  it('"Sua rede" desabilitado sem identidade (e ninguém consulta follows)', async () => {
    render(createElement(MapScreen, {}))
    const tab = screen.getByRole('tab', { name: /Sua rede/ }) as HTMLButtonElement
    expect(tab.disabled).toBe(true)
    fireEvent.click(tab)
    expect(screen.getByTestId('map-mode-title').textContent).toBe('Mapa · Global')
    await screen.findByTestId('map-caption')
    expect(sqlLog.some((s) => s.includes('follower_pub = ?'))).toBe(false)
  })

  it('com identidade, "Sua rede" fica habilitado', () => {
    setIdentity(ELISA)
    render(createElement(MapScreen, {}))
    expect((screen.getByRole('tab', { name: 'Sua rede' }) as HTMLButtonElement).disabled).toBe(false)
  })

  // Rodada 3: o mapa de fundo (MapLibre + deck.gl) voltou, em chunk
  // preguiçoso. Sem WebGL (jsdom), o Mapa fica no SVG local: nenhum tile,
  // nenhuma URL. MapLibre/deck.gl só nos arquivos do chunk do mapa.
  it('sem WebGL: só SVG local, sem tile nem URL; MapLibre só no chunk do mapa', async () => {
    const { container } = render(createElement(MapScreen, { postId: POST_ID }))
    await screen.findByTestId('city-map')
    expect(container.querySelectorAll('img, image, iframe, script, link, canvas').length).toBe(0)
    expect(container.innerHTML).not.toMatch(/https?:\/\//)
    const GL = new Set(['SpreadMap.tsx', 'useMapDeps.ts', 'spreadMapLayers.ts', 'useMapInstance.ts'])
    for (const d of ['Map', 'Path', 'Activity']) {
      for (const f of readdirSync(`src/components/${d}`)) {
        if (d === 'Map' && GL.has(f)) continue
        const src = readFileSync(`src/components/${d}/${f}`, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
        expect(src, f).not.toMatch(/maplibre|deck\.gl|cartocdn|openstreetmap\.org/i)
        // O exemplo do campo "Seu servidor de tiles" é o único https:// literal.
        if (f !== 'MapBaseSettings.tsx') expect(src, f).not.toMatch(/https?:\/\//i)
      }
    }
  })

  it('cidade com 1 pessoa não é nomeada no mapa global (aparece o estado)', async () => {
    const { container } = render(createElement(MapScreen, {}))
    await screen.findByTestId('city-map')
    const places = [...container.querySelectorAll('[data-place]')].map((g) => g.getAttribute('data-place'))
    expect(places).toContain('Salvador')
    expect(places).toContain('Ceará')
    expect(places).not.toContain('Fortaleza')
  })

  it('reduced-motion: sem ▶, mapa estático no fim', async () => {
    reducedMotion.value = true
    const { container } = render(createElement(MapScreen, { postId: POST_ID, initialMode: 'post' }))
    await screen.findByTestId('city-map')
    expect(screen.queryByRole('button', { name: /Reproduzir/ })).toBeNull()
    const offs = [...container.querySelectorAll('path[data-arc]')].map((p) => Number(p.getAttribute('stroke-dashoffset')))
    expect(offs.length).toBeGreaterThan(0)
    expect(offs.every((o) => o === 0)).toBe(true)
  })

  it('▶ tem 44 px; a legenda vem de getMapLegend, sem segurar 3 s', async () => {
    render(createElement(MapScreen, {}))
    const play = await screen.findByRole('button', { name: 'Reproduzir no tempo' })
    expect(play.className).toMatch(/\bh-11\b/)
    expect(play.className).toMatch(/\bw-11\b/)
    const ms = readFileSync('src/components/Map/MapScreen.tsx', 'utf8')
    expect(ms).toMatch(/getMapLegend\(mode\)/)
    expect(ms).not.toMatch(/useLongPress|<MapExplainerCard/)
  })
})

describe('leva 5 · Caminho deste post', () => {
  it('prova: frase do topo, origem, quem espalhou e anéis', async () => {
    render(createElement(PostPathScreen, { onClose: () => {}, postId: POST_ID }))
    expect((await screen.findByTestId('path-headline')).textContent).toBe('14 pessoas espalharam, em 7 cidades, em 9 horas.')
    const tl = screen.getByTestId('path-timeline')
    expect(tl.querySelector('[data-kind="origin"]')!.textContent).toMatch(/Elisa Moraes · Pará.*publicou/)
    expect(tl.textContent).toMatch(/Iara Souza · Salvador/)
    fireEvent.click(screen.getByRole('tab', { name: 'Anéis' }))
    const rings = screen.getByTestId('path-rings')
    expect(rings.querySelectorAll('[data-role="spread"]').length).toBe(14)
  })

  it('contraprova: quem só conversou é vazado e não conta como quem espalhou', async () => {
    render(createElement(PostPathScreen, { onClose: () => {}, postId: POST_ID }))
    const tl = await screen.findByTestId('path-timeline')
    const talk = tl.querySelector('[data-kind="talk"]')!
    expect(talk.textContent).toMatch(/Lia Campos.*conversou, sem espalhar/)
    fireEvent.click(screen.getByRole('tab', { name: 'Anéis' }))
    expect(screen.getByTestId('path-rings').querySelectorAll('[data-role="talk"]').length).toBe(1)
    expect(sqlLog.some(readsSinks)).toBe(false)
  })
})

describe('leva 5 · Atividade', () => {
  it('prova: "Seu post pegou" e "Iara levou seu post para Salvador"', async () => {
    setIdentity(ELISA)
    render(createElement(ActivityScreen, {}))
    expect((await screen.findByTestId('activity-hero')).textContent).toMatch(/Seu post pegou\.14 pessoas espalharam, em 7 cidades, em 9 horasVer caminho ›/)
    const list = screen.getByTestId('activity-list')
    // Exercício B8: nome de exibição inteiro, como no card.
    expect(list.textContent).toMatch(/Iara Souza levou seu post para Salvador/)
    expect(list.textContent).toMatch(/Lia Campos respondeu: “Exato, por isso a previsão está tão alta\.”/)
    expect(list.textContent).toMatch(/no seu post “O preço do açaí na feira do Ver-o-Peso…”/)
    expect(list.textContent).toMatch(/Lia Campos começou a seguir você/)
  })

  it('08b: sem identidade (ou sem nada), "Ainda só com você."', async () => {
    const onCompose = vi.fn()
    render(createElement(ActivityScreen, { onCompose }))
    expect(await screen.findByText('Ainda só com você.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Escrever um drift' }))
    expect(onCompose).toHaveBeenCalled()
  })

  it('contraprova: nenhuma consulta lê sinks e nenhum texto fala de sink', async () => {
    setIdentity(ELISA)
    const { container } = render(createElement(ActivityScreen, {}))
    await screen.findByTestId('activity-list')
    expect(sqlLog.length).toBeGreaterThan(0)
    expect(sqlLog.some(readsSinks)).toBe(false)
    expect(container.textContent).not.toMatch(/sink|afund/i)
    expect(container.textContent).not.toMatch(IARA)
  })
})
