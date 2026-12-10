/**
 * Leva 1 v3.1 — feed e navegação (01a–01c, 01g–01i, 08b provisória).
 * Prova: o que o design pede está lá. Contraprova: o que não pode estar.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { activeSection, goHome } from '../src/lib/nav-sections'
import { cityKey, countReach, reachPeopleLabel, reachCitiesLabel } from '../src/lib/post-reach'
import { pickSuggestions, suggestionReason } from '../src/lib/follow-suggestions'
import { synthesizeTag, timeAgoCompact } from '../src/components/Post/SubpostLayout'
import type { Post } from '../src/types/drift'

const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const read = (p: string) => strip(readFileSync(p, 'utf8'))
const APP = read('src/App.tsx')
const NAV = read('src/components/UI/NavBar.tsx')
const TABS = read('src/components/Feed/FeedTabs.tsx')
const VIEWER = read('src/components/Post/PostViewer.tsx')
const LAYOUT = read('src/components/Post/SubpostLayout.tsx')
const PILL = read('src/components/Post/ReachPill.tsx')
const VIA = read('src/components/Post/ContagionViaChip.tsx')
const STATES = read('src/components/Feed/FeedStates.tsx')

describe('Barra de navegação (5 itens) — prova', () => {
  it('Início, Mapa, Novo, Atividade, Perfil, nessa ordem', () => {
    const order = ["label: 'Início'", "label: 'Mapa'", "label: 'Atividade'", "label: 'Perfil'"].map((k) => APP.indexOf(k))
    order.forEach((i) => expect(i).toBeGreaterThan(-1))
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    // Início e Mapa à esquerda, Atividade e Perfil à direita do Novo
    expect(APP.indexOf('right={[')).toBeGreaterThan(order[1]!)
    expect(APP.indexOf('right={[')).toBeLessThan(order[2]!)
    const nav = [NAV.indexOf('left.map'), NAV.indexOf('onClick={onCompose}'), NAV.indexOf('right.map')]
    expect([...nav].sort((a, b) => a - b)).toEqual(nav)
  })
  it('Novo é contornado (não vermelho) e tem nome acessível', () => {
    expect(NAV).toMatch(/shadow-\[inset_0_0_0_1\.5px_var\(--drift-text\)\]/)
    expect(APP).toMatch(/composeAriaLabel="Novo drift"/)
  })
  it('item ativo marcado com aria-current="page"', () => {
    expect(NAV).toMatch(/aria-current=\{action\.active \? 'page' : undefined\}/)
  })
  it('Mapa mantém o segurar para o explicador', () => {
    expect(APP).toMatch(/label: 'Mapa'[\s\S]{0,900}onLongPress/)
  })
  it('seção ativa vem da camada de baixo da pilha', () => {
    expect(activeSection([])).toBe('home')
    expect(activeSection([{ id: 'map' }, { id: 'map-explainer-default' }])).toBe('map')
    expect(activeSection([{ id: 'activity' }])).toBe('activity')
    expect(activeSection([{ id: 'settings' }])).toBe('home')
  })
})

describe('Barra de navegação — contraprova', () => {
  it('Novo nunca usa o vermelho (o vermelho é só do Drift)', () => {
    const nova = NAV.slice(NAV.indexOf('onCompose'), NAV.indexOf('onCompose') + 600)
    expect(nova).not.toMatch(/drift-red|drift-accent\b/)
  })
  it('o cabeçalho não tem mais um segundo "Perfil"', () => {
    const header = APP.slice(APP.indexOf('function HomeHeader'))
    expect(header.slice(0, header.indexOf('<FeedTabs'))).not.toMatch(/Perfil|UserIcon/)
  })
  it('Início fora do feed volta ao feed sem pular de post', () => {
    expect(goHome(0)).toBe(true)
  })
})

describe('Abas e cabeçalho — prova e contraprova', () => {
  it('marca "drift." no topo e abas Global/Seguindo/Em alta/Boca a boca', () => {
    expect(APP).toMatch(/<Wordmark size=\{26\} \/>/)
    for (const l of ["'Global'", "'Seguindo'", "'Em alta'", "'Boca a boca'"]) expect(TABS).toContain(l)
  })
  it('"Contágio" não aparece como rótulo de aba', () => {
    expect(TABS).not.toMatch(/label: 'Contágio'|label: 'contágio'/)
  })
  it('ponto de novidade some na aba ativa', () => {
    expect(TABS).toMatch(/unseen=\{tab === t\.id \? 0 :/)
  })
})

describe('Card do post (01a/01b) — prova', () => {
  it('trilho Drift / Sink / Conversa com rótulo, 50 px e aria-pressed', () => {
    const bar = VIEWER.slice(VIEWER.indexOf('data-testid="drift-sink-bar"'))
    expect(bar.indexOf('label="Drift"')).toBeLessThan(bar.indexOf('label="Sink"'))
    expect(bar.indexOf('label="Sink"')).toBeLessThan(bar.indexOf('label="Conversa"'))
    expect(VIEWER).toMatch(/h-\[50px\] w-\[50px\]/)
    expect(VIEWER).toMatch(/aria-pressed=\{pressed\}/)
  })
  it('menu "⋯" acessível (alternativa ao segurar)', () => {
    expect(VIEWER).toMatch(/aria-label=\{showActionsMenu \? 'fechar menu do post' : 'menu do post'\}/)
    expect(VIEWER).toMatch(/aria-expanded=\{showActionsMenu\}/)
  })
  it('pílula de alcance no card e "Chegou por" em caixa normal', () => {
    expect(LAYOUT).toMatch(/<ReachPill postId=\{post\.id\}/)
    expect(VIA).toMatch(/Chegou por/)
    expect(VIA).toMatch(/min-h-11/)
  })
  it('alcance: pessoas distintas e cidades distintas', () => {
    const rows = [
      { spreader_pub: 'a', location: JSON.stringify({ lat: -15.79, lng: -47.88, city: 'Brasília', country: 'BR' }) },
      { spreader_pub: 'b', location: JSON.stringify({ lat: -15.8, lng: -47.9, city: 'brasília', country: 'br' }) },
      { spreader_pub: 'c', location: JSON.stringify({ lat: -8.05, lng: -34.9 }) },
      { spreader_pub: 'd', location: null },
    ]
    expect(countReach(rows)).toEqual({ people: 4, cities: 2 })
    expect(reachPeopleLabel(1)).toBe('espalhou')
    expect(reachPeopleLabel(214)).toBe('espalharam')
    expect(reachCitiesLabel(1)).toBe('cidade')
  })
  it('categoria em caixa normal e "há 6 h"', () => {
    const post = { category: 'notícias', location: { lat: 0, lng: 0, city: 'recife' }, contentWarning: null } as unknown as Post
    expect(synthesizeTag(post)).toBe('Notícias · Recife')
    expect(timeAgoCompact(1000, 1000 + 6 * 3600)).toBe('6 h')
  })
  it('aviso de conteúdo no rótulo do post usa o nome em português ("⚠ Sensível", não "⚠ Nsfw")', () => {
    const post = { category: null, location: null, contentWarning: 'nsfw' } as unknown as Post
    expect(synthesizeTag(post)).toBe('⚠ Sensível')
    expect(synthesizeTag({ ...post, contentWarning: 'violence' } as Post)).toBe('⚠ Violência')
  })
})

describe('Card do post — contraprova', () => {
  it('a pílula de alcance não deixa o toque vazar para o gesto do card', () => {
    expect(PILL).toMatch(/onPointerDown=\{\(e\) => e\.stopPropagation\(\)\}/)
  })
  it('nenhum número de sink na pílula de alcance', () => {
    expect(PILL).not.toMatch(/buries|sink/i)
  })
  it('alcance ignora local inválido', () => {
    expect(cityKey('{"lat":"x"}')).toBeNull()
    expect(cityKey('não é json')).toBeNull()
    expect(cityKey(null)).toBeNull()
  })
  it('sem botões de mapa/comentário soltos sobre o card nem barra horizontal antiga', () => {
    expect(VIEWER).not.toMatch(/abrir mapa de spread|abrir comentários/)
    expect(VIEWER).not.toMatch(/'Drift dado' : 'Drift'\}\s*<\/button>/)
  })
  it('card de texto sem letra decorativa (colidia com o trilho)', () => {
    expect(LAYOUT).not.toMatch(/getDecorativeLetters/)
  })
})

describe('Estados do feed (01c, 01g, 01h, 01i) — prova', () => {
  it('Seguindo vazio sugere pessoas e "Ver Global"', () => {
    expect(APP).toMatch(/Você ainda não segue ninguém\./)
    expect(APP).toMatch(/<FollowSuggestions me=\{me\} \/>/)
    expect(APP).toMatch(/Ver Global ›/)
  })
  it('carregando usa esqueleto na forma do card', () => {
    expect(APP).toMatch(/!feedLoaded \? \(\s*<FeedCardSkeleton \/>/)
    expect(STATES).toMatch(/aria-busy="true"/)
  })
  it('fim da aba sugere a próxima e "Voltar ao topo"', () => {
    expect(APP).toMatch(/Você viu tudo de \$\{TAB_LABEL\[tab\]\}\./)
    expect(APP).toMatch(/Voltar ao topo/)
  })
  it('link para post que não chegou mostra a espera e vira "não achamos"', () => {
    expect(APP).toMatch(/pushLayer\(\{ id: 'deep-link-wait', component: DeepLinkWaiting/)
    expect(APP).toMatch(/status: 'missing'/)
    expect(STATES).toMatch(/Este post ainda não chegou aqui\./)
    expect(STATES).toMatch(/Abrir o feed enquanto isso/)
  })
  it('sugestões: sem você, sem quem já segue, no máximo 3', () => {
    const rows = [
      { spreader_pub: 'me', n: 9 },
      { spreader_pub: 'x', n: 5 },
      { spreader_pub: 'y', n: 7 },
      { spreader_pub: 'z', n: 2 },
      { spreader_pub: 'w', n: 1 },
    ]
    const out = pickSuggestions(rows, 'me', new Set(['z']))
    expect(out.map((s) => s.pub)).toEqual(['y', 'x', 'w'])
    expect(suggestionReason(1)).toBe('espalhou 1 post')
  })
})

describe('Estados do feed — contraprova', () => {
  it('fim de Boca a boca não sugere Boca a boca de novo', () => {
    expect(APP).toMatch(/const nextTab: FeedTab = tab === 'contagio' \? 'global' : 'contagio'/)
  })
  it('sem sugestões, a lista não aparece (nada de lista vazia)', () => {
    expect(STATES).toMatch(/if \(!list \|\| list\.length === 0\) return null/)
  })
  it('Atividade da barra é a tela da leva 5, como seção (barra visível)', () => {
    expect(APP).toMatch(/id: 'activity',\s*component: ActivityScreen,\s*props: \{ variant: 'section'/)
    expect(APP).not.toMatch(/function ActivityLayer/)
  })
})

describe('Camadas — contraprova', () => {
  it('<main> não cria contexto de empilhamento (prenderia a Conversa sob o cabeçalho)', () => {
    expect(APP).not.toMatch(/relative isolate min-h-0 flex-1/)
  })
  it('seção da barra fica entre o trilho do card (z-30) e as telas cheias (z-40)', () => {
    expect(readFileSync('src/components/UI/FullPageCard.tsx', 'utf8')).toMatch(/bottom-\[calc\(62px[^']*z-\[35\]/)
  })
})
