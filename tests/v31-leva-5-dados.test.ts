/**
 * Redesign v3.1 — leva 5, derivações puras (mapa, caminho, atividade).
 *
 * Prova: lugares por lat/lon com nome local; "14 pessoas espalharam, em 7
 * cidades, em 9 horas." bate com os Drifts; "Iara levou seu post para
 * Salvador"; Global conta posts por lugar.
 * Contraprova: nenhuma cidade com menos de 3 pessoas é nomeada (sobe para o
 * estado, no centro do estado); quem só conversou não conta como quem
 * espalhou; Sink não gera item, número nem leitura de tabela.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { assignDisplayPlaces, resolvePlace, approxKm, K_ANON } from '../src/lib/map-places'
import { derivePostPath, pathHeadline, pathTimelineRows, formatDuration, fromPersonText } from '../src/lib/post-path'
import { deriveActivity, activityText, activityDetail, type ActivityEvent } from '../src/lib/activity'
import { deriveAreaMap, fitProjection, postMapModel } from '../src/lib/map-view'
import { COMMENTS, ELISA, H, IARA, LIA, BRUNO, NAMES, PLACES, POST_ID, SAVIO, SPREADS, T0 } from './v31-leva-5-fixture'

const nameOf = (p: string) => NAMES[p] ?? `anon…${p.slice(-6)}`

function scenario() {
  return derivePostPath({
    post: { id: POST_ID, authorPub: ELISA, createdAt: T0, location: PLACES.belem },
    spreads: SPREADS,
    comments: COMMENTS,
  })
}

describe('leva 5 · lugares — prova', () => {
  it('casa lat/lon com a cidade do gazetteer local', () => {
    expect(resolvePlace(PLACES.salvador).city?.label).toBe('Salvador')
    expect(resolvePlace(PLACES.salvador).region.label).toBe('Bahia')
    expect(resolvePlace({ lat: 38.7, lng: -9.1 }).city?.label).toBe('Lisboa')
  })
  it('ponto de granularidade "país" (inteiro) nunca ganha cidade', () => {
    const r = resolvePlace({ lat: -13, lng: -39 })
    expect(r.city).toBeNull()
    expect(r.region.label).toBe('Bahia')
  })
  it('3 pessoas na mesma cidade: a cidade é nomeada', () => {
    const items = ['a', 'b', 'c'].map((p) => ({ p, loc: PLACES.salvador }))
    const out = assignDisplayPlaces(items, (i) => i.loc, (i) => i.p)
    expect(out.every((x) => x?.label === 'Salvador')).toBe(true)
  })
})

describe('leva 5 · lugares — contraprova (K ≥ 3)', () => {
  it('cidade com 1 ou 2 pessoas sobe para o estado, no centro do estado', () => {
    const items = [{ p: 'a', loc: PLACES.fortaleza }, { p: 'b', loc: PLACES.saoPaulo }, { p: 'c', loc: PLACES.saoPaulo }]
    const out = assignDisplayPlaces(items, (i) => i.loc, (i) => i.p)
    expect(out.map((x) => x?.label)).toEqual(['Ceará', 'São Paulo (estado)', 'São Paulo (estado)'])
    // O ponto do estado não cai em cima da cidade (senão revelaria a cidade).
    expect(approxKm(out[0]!.lat, out[0]!.lng, -3.73, -38.52)).toBeGreaterThan(100)
    expect(approxKm(out[1]!.lat, out[1]!.lng, -23.55, -46.63)).toBeGreaterThan(100)
  })
  it('a mesma pessoa repetida não completa o K', () => {
    const items = [1, 2, 3, 4].map(() => ({ p: 'só-uma', loc: PLACES.recife }))
    const out = assignDisplayPlaces(items, (i) => i.loc, (i) => i.p)
    expect(out.every((x) => x?.level === 'region')).toBe(true)
  })
  it('K é 3', () => expect(K_ANON).toBe(3))
})

describe('leva 5 · Caminho deste post — prova', () => {
  it('"14 pessoas espalharam, em 7 cidades, em 9 horas." bate com os eventos', () => {
    const path = scenario()
    expect(path.spreaderCount).toBe(new Set(SPREADS.map((s) => s.pub)).size)
    expect(path.placeCount).toBe(7)
    expect(path.durationSec).toBe(9 * H)
    expect(pathHeadline(path)).toBe('14 pessoas espalharam, em 7 cidades, em 9 horas.')
  })
  it('origem primeiro, quem espalhou em ordem de hora; a autora espalhando o próprio post não conta', () => {
    const path = derivePostPath({
      post: { id: POST_ID, authorPub: ELISA, createdAt: T0, location: PLACES.belem },
      spreads: [...SPREADS, { pub: ELISA, createdAt: T0 + H, location: PLACES.belem }],
    })
    expect(path.spreaderCount).toBe(14)
    expect(path.people[0]!.role).toBe('origin')
    const ats = path.people.filter((p) => p.role === 'spread').map((p) => p.at)
    expect(ats).toEqual([...ats].sort((a, b) => a - b))
  })
  it('linha do tempo: origem "publicou", 1ª geração pelo nome, grupos "via"', () => {
    const rows = pathTimelineRows(scenario(), nameOf)
    expect(rows[0]).toMatchObject({ kind: 'origin', who: 'Elisa Moraes', detail: 'publicou' })
    const iara = rows.find((r) => r.who === 'Iara Souza')!
    expect(iara.place?.label).toBe('Salvador')
    expect(iara.detail).toMatch(/^espalhou/)
  })
  it('modelo do mapa "Este post": origem + arcos entre lugares', () => {
    const model = postMapModel(scenario())
    expect(model.points.find((p) => p.isOrigin)?.place.label).toBe('Pará')
    expect(model.arcs.length).toBeGreaterThan(0)
    for (const a of model.arcs) expect(a.from.key).not.toBe(a.to.key)
  })
  it('textos: duração e "a partir de"', () => {
    expect(formatDuration(40 * 60)).toBe('40 minutos')
    expect(formatDuration(3600)).toBe('1 hora')
    expect(fromPersonText(1, 'Iara')).toBe('1 pessoa a partir de Iara')
    expect(fromPersonText(0, 'Diego')).toBe('ninguém espalhou a partir de Diego ainda')
    expect(pathHeadline({ spreaderCount: 0, placeCount: 0, durationSec: 0 })).toBe('Ninguém espalhou ainda.')
  })
})

describe('leva 5 · Caminho deste post — contraprova', () => {
  it('quem só conversou aparece vazado (talk), não como quem espalhou', () => {
    const path = scenario()
    const lia = path.people.find((p) => p.pub === LIA)!
    expect(lia.role).toBe('talk')
    expect(lia.place).toBeNull()
    const row = pathTimelineRows(path, nameOf).find((r) => r.who === 'Lia Campos')!
    expect(row.kind).toBe('talk')
    expect(row.detail).toBe('conversou, sem espalhar')
    // Bruno espalhou E conversou: conta uma vez, como quem espalhou.
    expect(path.people.filter((p) => p.pub === BRUNO).map((p) => p.role)).toEqual(['spread'])
  })
  it('nenhuma cidade com menos de 3 pessoas é nomeada (mapa, lista, linha do tempo)', () => {
    const path = scenario()
    for (const pl of path.places) {
      if (pl.place.level === 'city') expect(pl.people).toBeGreaterThanOrEqual(3)
    }
    const labels = [
      ...path.places.map((p) => p.place.label),
      ...pathTimelineRows(path, nameOf).map((r) => r.place?.label ?? ''),
    ]
    for (const city of ['Fortaleza', 'São Paulo', 'Belém']) expect(labels).not.toContain(city)
    expect(labels).toContain('Ceará')
    expect(labels).toContain('São Paulo (estado)')
  })
  it('Sink não existe no Caminho: a entrada nem tem campo para ele', () => {
    const src = readFileSync('src/lib/post-path.ts', 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
    expect(src).not.toMatch(/\bburies\b|\bbury\b|9080/)
  })
})

describe('leva 5 · Global / Sua rede — derivação', () => {
  const now = T0 + 30 * H
  const posts = [
    ...['a', 'b', 'c'].map((p, i) => ({ id: `s${i}`, authorPub: p, createdAt: now - H * (i + 1), location: PLACES.salvador })),
    { id: 's3', authorPub: 'a', createdAt: now - 2 * H, location: PLACES.salvador },
    { id: 'f0', authorPub: 'x', createdAt: now - H, location: PLACES.fortaleza },
    { id: 'old', authorPub: 'y', createdAt: now - 30 * H, location: PLACES.recife },
    { id: 'nol', authorPub: 'z', createdAt: now - H, location: null },
  ]
  it('prova: posts das últimas 24 h por lugar; tamanho = posts', () => {
    const m = deriveAreaMap(posts, now)
    const sal = m.points.find((p) => p.place.label === 'Salvador')!
    expect(sal.count).toBe(4)
    expect(sal.people).toBe(3)
    expect(m.points.map((p) => p.place.label)).not.toContain('Recife') // fora das 24 h
  })
  it('contraprova: cidade com 1 autor aparece como o estado', () => {
    const labels = deriveAreaMap(posts, now).points.map((p) => p.place.label)
    expect(labels).toContain('Ceará')
    expect(labels).not.toContain('Fortaleza')
  })
  it('projeção cabe na caixa e a grade existe', () => {
    const pr = fitProjection([PLACES.belem, PLACES.portoAlegre], 336, 360)
    for (const p of [PLACES.belem, PLACES.portoAlegre]) {
      expect(pr.x(p.lng)).toBeGreaterThan(0); expect(pr.x(p.lng)).toBeLessThan(336)
      expect(pr.y(p.lat)).toBeGreaterThan(0); expect(pr.y(p.lat)).toBeLessThan(360)
    }
    expect(pr.gridLat.length).toBeGreaterThan(2)
  })
})

function activityEvents(): ActivityEvent[] {
  const ev: ActivityEvent[] = [
    { kind: 9078, id: POST_ID, postId: POST_ID, pubkey: ELISA, created_at: T0, location: PLACES.belem },
  ]
  SPREADS.forEach((s, i) => ev.push({ kind: 9079, id: `d${i}`, postId: POST_ID, pubkey: s.pub, created_at: s.createdAt, location: s.location }))
  ev.push({ kind: 1111, id: 'c1', postId: POST_ID, pubkey: LIA, created_at: T0 + 2 * H, content: 'Exato, por isso a previsão está tão alta.' })
  ev.push({ kind: 3, id: 'f1', pubkey: LIA, created_at: T0 + 3 * H, followed: ELISA })
  return ev
}

describe('leva 5 · Atividade — prova', () => {
  it('Drift de Iara num post seu gera "Iara levou seu post para Salvador"', () => {
    const feed = deriveActivity(ELISA, activityEvents())
    const iara = feed.items.find((i) => i.actor === IARA)!
    expect(activityText(iara, nameOf)).toBe('Iara Souza levou seu post para Salvador')
    expect(activityDetail(iara, nameOf)).toMatch(/a partir de Iara/)
  })
  it('resposta e novo seguidor viram itens; "Seu post pegou" com o caminho', () => {
    const feed = deriveActivity(ELISA, activityEvents())
    expect(feed.items.some((i) => i.type === 'reply' && activityText(i, nameOf).startsWith('Lia Campos respondeu: “Exato'))).toBe(true)
    expect(feed.items.some((i) => i.type === 'follow' && activityText(i, nameOf) === 'Lia Campos começou a seguir você')).toBe(true)
    expect(feed.hero?.path.spreaderCount).toBe(14)
    // mais recente primeiro
    const ats = feed.items.map((i) => i.at)
    expect(ats).toEqual([...ats].sort((a, b) => b - a))
  })
  it('pessoa sozinha numa cidade: o item diz o estado', () => {
    const feed = deriveActivity(ELISA, activityEvents())
    const sp = feed.items.find((i) => i.type === 'spread' && i.actor === SPREADS[13]!.pub)!
    expect(activityText(sp, nameOf)).toMatch(/para São Paulo \(estado\)$/)
  })
})

describe('leva 5 · Atividade — contraprova', () => {
  it('Sink nunca gera item, nem número', () => {
    const base = activityEvents()
    const withSinks = [
      ...base,
      { kind: 9080, id: 'k1', postId: POST_ID, pubkey: SAVIO, created_at: T0 + 4 * H },
      { kind: 9080, id: 'k2', postId: POST_ID, pubkey: IARA, created_at: T0 + 5 * H },
    ]
    const a = deriveActivity(ELISA, base)
    const b = deriveActivity(ELISA, withSinks)
    expect(b).toEqual(a)
    expect(b.items.some((i) => i.actor === SAVIO)).toBe(false)
    expect(JSON.stringify(b)).not.toMatch(/sink|9080/i)
  })
  it('seu próprio Drift e quem está bloqueado/silenciado não viram item', () => {
    const ev = [...activityEvents(), { kind: 9079, id: 'own', postId: POST_ID, pubkey: ELISA, created_at: T0 + H }]
    const feed = deriveActivity(ELISA, ev, { hidden: new Set([IARA]) })
    expect(feed.items.some((i) => i.actor === ELISA)).toBe(false)
    expect(feed.items.some((i) => i.actor === IARA)).toBe(false)
  })
  it('sem identidade: nada', () => {
    expect(deriveActivity(null, activityEvents())).toEqual({ hero: null, items: [] })
  })
  it('as telas e o carregador nunca leem a tabela de sinks', () => {
    const files = [
      'src/lib/activity.ts', 'src/lib/map-view.ts', 'src/lib/map-places.ts',
      ...['Map', 'Path', 'Activity'].flatMap((d) =>
        readdirSync(`src/components/${d}`).map((f) => `src/components/${d}/${f}`)),
    ]
    for (const f of files) {
      const src = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
      expect(src, f).not.toMatch(/\bburies\b|FROM\s+buries|burier_pub/i)
    }
  })
})
