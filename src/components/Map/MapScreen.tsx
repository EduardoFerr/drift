/**
 * Mapa v3.1 (telas 05a, 05b, 17d, 17e) — substitui o overlay "mapa · global"
 * (MapOverlay + SpreadMap/MapLibre).
 *
 * Três modos: Global · Este post · Sua rede. A vista "mapa" é o mapa de
 * verdade (MapLibre GL + deck.gl, em SpreadMap.tsx, carregado sob demanda)
 * com a malha: arcos de quem espalhou, de onde para onde, que se desenham
 * pela linha do tempo. Cidade com menos de 3 pessoas com local aparece como
 * o estado (k-anonimato, K ≥ 3) — nos pontos e nas pontas dos arcos.
 *
 * O desenho local em SVG (CityMap) fica como alternativa, sem pedir nada a
 * servidor nenhum: quando o aparelho não tem WebGL, quando os tiles não
 * chegam (offline, servidor fora) ou quando a pessoa escolhe "Sem mapa
 * externo" em Ajustes › Mapa.
 *
 * Abrir como layer:
 *   pushLayer({ id: 'map', component: MapScreen, props: { postId } })
 * `postId` (opcional) é o post em foco, para o modo "Este post".
 */

import { Component, lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Icon } from '../Brand/Brand'
import { useBootStore } from '../../lib/bootstrap'
import { pushLayer } from '../../lib/layer-stack'
import { getMapLegend } from '../Feed/MapExplainerCard'
import { DAY_SEC, dayTime, deriveAreaMap, hhmm, postMapModel, type MapMode, type MapModel } from '../../lib/map-view'
import { derivePostPath, formatDuration, plural, reachFromPath, type PostPath } from '../../lib/post-path'
import { useFeedStore } from '../../lib/feed'
import { rolledUpNote } from '../../lib/map-places'
import { usePrefsStore } from '../../lib/prefs'
import { getLastFailureReason } from '../../lib/geolocation'
import { useMapExternalOff } from '../../lib/map-base-pref'
import { buildMapStyle, hasWebGL, OPENFREEMAP_ATTRIBUTION_URL, OSM_COPYRIGHT_URL, usesDefaultTiles, type MapStyle } from '../../lib/map-tiles'
import { countFollows, fallbackName, loadAreaPosts, loadAreaSpreads, loadNames, loadPostPath } from './loaders'
import { CityMap } from './CityMap'
import { MapTimeline, usePlayCursor } from './MapTimeline'
import { FOCUS_RING, ScreenShell, Segmented, type SegmentedOption } from './ScreenShell'
import { PostPathScreen } from '../Path/PostPathScreen'
import type { MapFailReason } from './useMapInstance'
import type { LocationGranularity } from '../../types/drift'

// Ajustes › Mapa › "Mapa de fundo" (SettingsCards carrega daqui, sob demanda).
export { MapBaseSettings } from './MapBaseSettings'

// MapLibre + deck.gl: chunk próprio, baixado só quando a vista mapa abre
// com mapa de fundo ligado. Nada deles é importado estaticamente aqui.
const SpreadMap = lazy(() => import('./SpreadMap').then((m) => ({ default: m.SpreadMap })))
const MapViewCard = lazy(() => import('../Settings/SettingsCards').then((m) => ({ default: m.MapViewCard })))
const LocationCard = lazy(() => import('../Settings/SettingsCards').then((m) => ({ default: m.LocationCard })))

/** Estado do "Local padrão" no chip do topo (mesmos nomes de Ajustes). */
export const LOCATION_CHIP_LABEL: Record<LocationGranularity, string> = {
  off: 'Desligado',
  country: 'País',
  city: 'Cidade',
  precise: 'Ponto exato',
}

/** Texto do chip: "Seu local: Desligado". */
export function locationChipText(g: LocationGranularity | undefined, denied = false): string {
  // Revisão B3: com o local ligado mas a permissão negada, o post sai sem
  // local — o chip diz isso em vez de "Cidade".
  if (denied && g && g !== 'off') return 'Seu local: Sem permissão'
  return `Seu local: ${(g && LOCATION_CHIP_LABEL[g]) || LOCATION_CHIP_LABEL.off}`
}

/** Permissão de local negada no navegador (ou a última captura falhou por isso). */
function useLocationDenied(): boolean {
  const [denied, setDenied] = useState(() => getLastFailureReason() === 'permission')
  useEffect(() => {
    let status: PermissionStatus | null = null
    let alive = true
    const update = () => {
      if (alive && status) setDenied(status.state === 'denied')
    }
    navigator.permissions
      ?.query({ name: 'geolocation' as PermissionName })
      .then((s) => {
        status = s
        update()
        s.addEventListener('change', update)
      })
      .catch(() => {})
    return () => {
      alive = false
      status?.removeEventListener('change', update)
    }
  }, [])
  return denied
}

/** Por que o Mapa está no desenho local, e não no mapa de fundo. */
export type MapBaseState = 'gl' | 'pending' | 'off' | 'no-webgl' | 'offline' | MapFailReason

/** Legenda da linha clara (de-para 2026-12-11), só quando há uma na tela. */
export const FAINT_NOTE = 'Linha clara: conta nova, ainda não entra em “espalharam”.'

/** Decide entre o mapa de fundo (MapLibre) e o desenho local (CityMap). */
export function mapBaseState(opts: { externalOff: boolean; prefLoaded: boolean; webgl: boolean; online: boolean; failed: MapFailReason | null }): MapBaseState {
  // Antes de saber a escolha, nenhum tile é pedido.
  if (!opts.prefLoaded) return 'pending'
  if (opts.externalOff) return 'off'
  if (!opts.webgl) return 'no-webgl'
  if (!opts.online) return 'offline'
  if (opts.failed) return opts.failed
  return 'gl'
}

/** Aviso discreto quando o desenho local entrou no lugar do mapa de fundo. */
export function fallbackNote(state: MapBaseState): string | null {
  switch (state) {
    case 'no-webgl': return 'Este aparelho não desenha o mapa de fundo. Mostrando o desenho local.'
    case 'offline': return 'Sem conexão: mostrando o desenho local, sem mapa de fundo.'
    case 'tiles': return 'O mapa de fundo não carregou. Mostrando o desenho local.'
    case 'webgl': return 'O mapa de fundo parou de desenhar. Mostrando o desenho local.'
    case 'init': return 'O mapa de fundo não baixou. Mostrando o desenho local.'
    default: return null
  }
}

/**
 * Tema resolvido, lido do `data-theme` que applyTheme põe no <html>
 * (acompanha "Sistema" quando o aparelho troca). Sem atributo: escuro.
 */
function useDarkTheme(): boolean {
  const read = () => typeof document === 'undefined' || document.documentElement.getAttribute('data-theme') !== 'claro'
  const [dark, setDark] = useState(read)
  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return
    const mo = new MutationObserver(() => setDark(read()))
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => mo.disconnect()
  }, [])
  return dark
}

function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false))
  useEffect(() => {
    const up = () => setOnline(true)
    const down = () => setOnline(false)
    window.addEventListener('online', up)
    window.addEventListener('offline', down)
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down) }
  }, [])
  return online
}

/** Se o chunk do mapa falhar ao baixar/montar, avisa e some (o CityMap entra). */
class MapChunkBoundary extends Component<{ onError: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch() { this.props.onError() }
  render() { return this.state.failed ? null : this.props.children }
}

export interface MapScreenProps {
  onClose?: () => void
  /** Post em foco: habilita o conteúdo de "Este post". */
  postId?: string | null
  /** Modo inicial. Padrão: Global. */
  initialMode?: MapMode
  /** 'layer' (padrão, tela cheia) ou 'page' (aba da barra). */
  variant?: 'layer' | 'page' | 'section'
  /**
   * @deprecated Sem efeito. O chip "Seu local" do topo abre direto a folha
   * "Local padrão" (Ajustes › Local padrão), não os Ajustes inteiros.
   */
  onOpenLocationSettings?: () => void
}

type Loaded =
  | { status: 'loading' }
  | { status: 'ready'; model: MapModel; path?: PostPath; postText?: string; authorName?: string; follows?: number }
  | { status: 'none'; reason: 'no-post' | 'no-identity' }

/** Título do modo — muda com o seletor. */
export function mapModeTitle(mode: MapMode): string {
  return mode === 'post' ? 'Este post' : mode === 'network' ? 'Sua rede' : 'Global'
}

export function MapScreen({ onClose, postId = null, initialMode = 'global', variant = 'layer' }: MapScreenProps) {
  const me = useBootStore((s) => s.identity?.npub ?? null)
  const [mode, setMode] = useState<MapMode>(initialMode === 'network' && !me ? 'global' : initialMode)
  const [view, setView] = useState<'map' | 'list'>('map')
  const [state, setState] = useState<Loaded>({ status: 'loading' })
  const clock = usePlayCursor(1)
  // Post novo chegou (o feed renovou): o mapa relê o banco, sem piscar.
  const feedTs = useFeedStore((s) => s.snapshotTs)
  const loadedFor = useRef<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const key = `${mode}|${postId ?? ''}|${me ?? ''}`
    // Recarga (mesmo modo/post/identidade; só o feed renovou): o que já
    // está na tela fica até a leitura nova chegar.
    const reload = loadedFor.current === key
    if (!reload) setState({ status: 'loading' })
    loadedFor.current = key
    const now = Math.floor(Date.now() / 1000)
    void (async () => {
      try {
        if (mode === 'post') {
          if (!postId) { if (!cancelled) setState({ status: 'none', reason: 'no-post' }); return }
          const loaded = await loadPostPath(postId)
          if (!loaded) { if (!cancelled) setState({ status: 'none', reason: 'no-post' }); return }
          const path = derivePostPath(loaded.input)
          // Conta nova: só no desenho, em linha clara (números seguem `path`).
          const drawPath = loaded.newSpreads.length > 0
            ? derivePostPath({ ...loaded.input, spreads: [...loaded.input.spreads, ...loaded.newSpreads.map((s) => ({ ...s, faint: true }))] })
            : undefined
          const names = await loadNames([loaded.input.post.authorPub])
          if (!cancelled) setState({
            status: 'ready', model: postMapModel(path, now, drawPath), path, postText: loaded.text,
            authorName: names.get(loaded.input.post.authorPub) ?? fallbackName(loaded.input.post.authorPub),
          })
          return
        }
        if (mode === 'network') {
          if (!me) { if (!cancelled) setState({ status: 'none', reason: 'no-identity' }); return }
          const [follows, posts, spreads] = await Promise.all([
            countFollows(me),
            loadAreaPosts(now - DAY_SEC, me),
            loadAreaSpreads(now - DAY_SEC, me).catch(() => []),
          ])
          if (!cancelled) setState({ status: 'ready', model: deriveAreaMap(posts, now, DAY_SEC, spreads), follows })
          return
        }
        const [posts, spreads] = await Promise.all([
          loadAreaPosts(now - DAY_SEC),
          loadAreaSpreads(now - DAY_SEC).catch(() => []),
        ])
        if (!cancelled) setState({ status: 'ready', model: deriveAreaMap(posts, now, DAY_SEC, spreads) })
      } catch {
        if (cancelled) return
        // Erro passageiro numa recarga não apaga o mapa já desenhado; na
        // primeira leitura (ou com chave nova), mapa vazio em vez de
        // "carregando" para sempre.
        const empty: Loaded = { status: 'ready', model: { points: [], arcs: [], startAt: now - DAY_SEC, endAt: now } }
        setState((prev) => (reload && prev.status !== 'loading' ? prev : empty))
      }
    })()
    return () => { cancelled = true }
  }, [mode, postId, me, feedTs])

  // Mapa de fundo (MapLibre) ou desenho local (CityMap).
  const { externalOff, loaded: prefLoaded } = useMapExternalOff()
  const tileTemplate = usePrefsStore((s) => s.map_tile_url_template)
  const locationGranularity = usePrefsStore((s) => s.location_granularity)
  const locationDenied = useLocationDenied()
  const framing = usePrefsStore((s) => s.map_view)
  const dark = useDarkTheme()
  const online = useOnline()
  const [webgl] = useState(hasWebGL)
  const [failed, setFailed] = useState<MapFailReason | null>(null)
  // Trocar de servidor de tiles (ou religar o mapa externo) tenta de novo.
  useEffect(() => { setFailed(null) }, [tileTemplate, externalOff])
  const mapStyle = useMemo(() => buildMapStyle(tileTemplate, dark), [tileTemplate, dark])
  const base: MapBaseInfo = {
    state: mapBaseState({ externalOff, prefLoaded, webgl, online, failed }),
    tileTemplate: tileTemplate ?? null,
    mapStyle,
    dark,
    framing,
    onFail: setFailed,
    onOpenTileSettings: () => pushLayer({ id: 'mapview', component: MapViewCard }),
  }

  // Ao trocar de modo, o mapa começa completo (cursor no fim).
  const { setCursor } = clock
  useEffect(() => { setCursor(1) }, [mode]) // eslint-disable-line react-hooks/exhaustive-deps

  const options: SegmentedOption<MapMode>[] = [
    { value: 'global', label: 'Global' },
    { value: 'post', label: 'Este post' },
    { value: 'network', label: 'Sua rede', disabled: !me, disabledReason: 'precisa de uma identidade' },
  ]
  const legend = getMapLegend(mode)

  const right =
    view === 'list' ? (
      <button type="button" onClick={() => setView('map')} className={`min-h-11 rounded-lg px-1 text-[14px] font-semibold text-drift-text ${FOCUS_RING}`}>
        Ver no mapa
      </button>
    ) : (
      // Chip com o estado (padrão Snap Map / Google Maps: o controle diz o
      // que está valendo e abre direto a escolha), não um ícone de ajustes.
      <button
        type="button"
        onClick={() => pushLayer({ id: 'location', component: LocationCard })}
        className={`-mr-1 flex min-h-11 flex-none items-center gap-1 rounded-full px-3 text-[13px] font-semibold text-drift-text shadow-[inset_0_0_0_1.5px_var(--drift-line,var(--drift-border))] ${FOCUS_RING}`}
        data-testid="map-location-chip"
      >
        <Icon name="local" size={16} />
        <span>{locationChipText(locationGranularity, locationDenied)}</span>
        <span aria-hidden="true">›</span>
      </button>
    )

  return (
    <ScreenShell title="Mapa" onClose={onClose} right={right} variant={variant}>
      <div className="mx-4">
        <Segmented label="O que o mapa mostra" options={options} value={mode} onChange={(m) => { setMode(m) }} />
      </div>
      <h2 className="sr-only" data-testid="map-mode-title">{`Mapa · ${mapModeTitle(mode)}`}</h2>

      {mode === 'post' && state.status === 'ready' && state.postText !== undefined && (
        <p className="mx-4 mt-2.5 truncate text-[13px] font-medium leading-snug text-drift-body">
          {state.postText || 'Post sem texto'} <span className="text-drift-muted">· {state.authorName}</span>
        </p>
      )}

      <MapBody
        mode={mode}
        state={state}
        view={view}
        clock={clock}
        base={base}
        caption={legend.caption}
        note={legend.note}
        onShowList={() => setView('list')}
        onSeeGlobal={() => { setMode('global'); setView('map') }}
        onOpenPath={(id) => pushLayer({ id: 'post-path', component: PostPathScreen, props: { postId: id } })}
      />
    </ScreenShell>
  )
}

interface MapBaseInfo {
  state: MapBaseState
  tileTemplate: string | null
  mapStyle: MapStyle
  dark: boolean
  framing: 'fit-bounds' | 'open'
  onFail: (reason: MapFailReason) => void
  onOpenTileSettings: () => void
}

function MapBody({
  mode, state, view, clock, base, caption, note, onShowList, onSeeGlobal, onOpenPath,
}: {
  mode: MapMode
  state: Loaded
  view: 'map' | 'list'
  clock: ReturnType<typeof usePlayCursor>
  base: MapBaseInfo
  caption: string
  note: string
  onShowList: () => void
  onSeeGlobal: () => void
  onOpenPath: (postId: string) => void
}) {
  if (state.status === 'loading') {
    return <div aria-busy="true" aria-label="carregando o mapa" className="mx-3 mt-2.5 aspect-[336/360] animate-pulse rounded-2xl bg-drift-surf2 motion-reduce:animate-none" />
  }
  const empty = emptyCopy(mode, state)
  if (empty) {
    return (
      <>
        <div className="mx-3 mt-2.5 flex flex-col items-center justify-center rounded-2xl bg-drift-surface px-7 py-14 text-center shadow-[inset_0_0_0_1px_var(--drift-line,var(--drift-border))]" data-testid="map-empty">
          <span className="text-drift-muted"><Icon name="local" size={34} /></span>
          <p className="tracking-head mt-3.5 font-display text-[20px] font-semibold leading-tight text-drift-text">{empty.title}</p>
          <p className="mt-2 text-[14px] leading-normal text-drift-body">{empty.body}</p>
        </div>
        {mode !== 'global' && (
          <div className="mx-4 mt-3">
            <button type="button" onClick={onSeeGlobal} className={`min-h-12 w-full rounded-xl bg-drift-surface text-[15px] font-semibold text-drift-text shadow-[inset_0_0_0_1.5px_var(--drift-line,var(--drift-border))] ${FOCUS_RING}`}>
              Ver Global
            </button>
          </div>
        )}
      </>
    )
  }
  if (state.status !== 'ready') return null
  const { model, path } = state

  if (view === 'list') return <MapList mode={mode} model={model} path={path} />

  const isPost = mode === 'post'
  const reach = path ? reachFromPath(path) : null
  const totalPosts = model.points.reduce((n, p) => n + p.count, 0)
  const summary = isPost && path
    ? `Mapa deste post: ${path.spreaderCount} ${plural(path.spreaderCount, 'pessoa espalhou', 'pessoas espalharam')}, ${model.points.length} ${plural(model.points.length, 'lugar', 'lugares')}.`
    : `Mapa: ${totalPosts} ${plural(totalPosts, 'post', 'posts')} em ${model.points.length} ${plural(model.points.length, 'lugar', 'lugares')}, nas últimas 24 horas.`
  const hoursAgo = Math.round((1 - clock.cursor) * 24)

  return (
    <>
      <div className="mx-3 mt-2.5 overflow-hidden rounded-2xl bg-drift-surface shadow-[inset_0_0_0_1px_var(--drift-line,var(--drift-border))]">
        {base.state === 'gl' ? (
          <MapChunkBoundary onError={() => base.onFail('init')}>
            {/* Enquanto o código do mapa baixa, o desenho local segura o lugar. */}
            <Suspense fallback={<CityMap model={model} mode={mode} cursor={clock.cursor} label={summary} />}>
              <SpreadMap
                model={model}
                mode={mode}
                cursor={clock.cursor}
                reduced={clock.reduced}
                label={summary}
                mapStyle={base.mapStyle}
                dark={base.dark}
                framing={base.framing}
                onFail={base.onFail}
              />
            </Suspense>
          </MapChunkBoundary>
        ) : (
          <CityMap model={model} mode={mode} cursor={clock.cursor} label={summary} />
        )}
      </div>
      <MapBaseNote base={base} />
      <MapTimeline
        cursor={clock.cursor}
        onCursor={clock.setCursor}
        playing={clock.playing}
        onToggle={clock.toggle}
        reduced={clock.reduced}
        sliderLabel={isPost ? 'Hora no caminho do post' : 'Tempo nas últimas 24 horas'}
        valueText={isPost ? dayTime(Math.round(model.startAt + (model.endAt - model.startAt) * clock.cursor)) : hoursAgo === 0 ? 'agora' : `há ${hoursAgo} h`}
        startLabel={isPost ? dayTime(model.startAt) : <>há <span className="font-mono">24</span> h</>}
        endLabel={isPost ? dayTime(model.endAt) : 'agora'}
      >
        {isPost && path ? (
          <span data-testid="map-caption">
            <b className="font-mono font-semibold text-drift-text">{reach!.people}</b> {plural(reach!.people, 'espalhou', 'espalharam')} ·{' '}
            <b className="font-mono font-semibold text-drift-text">{reach!.cities}</b> {plural(reach!.cities, 'cidade', 'cidades')} ·{' '}
            <button type="button" onClick={() => onOpenPath(path.postId)} className={`-my-3 inline-flex min-h-11 items-center whitespace-nowrap rounded font-semibold text-drift-text ${FOCUS_RING}`}>
              Ver caminho ›
            </button>
          </span>
        ) : (
          <span data-testid="map-caption">{caption}</span>
        )}
      </MapTimeline>
      <p className="mx-4 mt-2.5 text-[12px] leading-[1.45] text-drift-muted">{note}</p>
      {model.arcs.some((a) => a.faint) && (
        <p className="mx-4 mt-1 text-[12px] leading-[1.45] text-drift-muted" data-testid="map-faint-note">
          {FAINT_NOTE}
        </p>
      )}
      <button type="button" onClick={onShowList} className={`mx-4 flex min-h-11 items-center rounded text-[13px] font-semibold text-drift-text ${FOCUS_RING}`}>
        Ver como lista ›
      </button>
    </>
  )
}

function emptyCopy(mode: MapMode, state: Loaded): { title: string; body: string } | null {
  const purpose = 'O mapa só mostra quem escolheu dizer de onde posta. Isso é de propósito.'
  if (state.status === 'none') {
    if (state.reason === 'no-identity') return { title: 'Sua rede precisa de uma identidade.', body: purpose }
    return { title: 'Abra o mapa a partir de um post.', body: 'Toque no alcance de um post para ver por onde ele passou.' }
  }
  if (state.status !== 'ready' || state.model.points.length > 0) return null
  if (mode === 'network') {
    if (state.follows === 0) return { title: 'Você ainda não segue ninguém.', body: purpose }
    return { title: 'Ninguém da sua rede mostra o local ainda.', body: purpose }
  }
  if (mode === 'post') return { title: 'Ninguém deste post mostra o local.', body: purpose }
  return { title: 'Ninguém mostrou o local nas últimas 24 h.', body: purpose }
}

/** 17e — o mesmo conteúdo do mapa, como lista (leitor de tela, ou quem prefere ler). */
export function MapList({ mode, model, path }: { mode: MapMode; model: MapModel; path?: PostPath }) {
  const rows = useMemo(() => model.points, [model.points])
  const isPost = mode === 'post'
  const totalPosts = rows.reduce((n, p) => n + p.count, 0)
  // Exercício B6: com gente espalhando, as horas são as do Caminho
  // ("espalharam em 9 horas", `durationSec`, até o último Drift — revisão
  // do PR #17: antes contava até o último comentário e divergia). Sem
  // ninguém espalhando, é a idade do post (escala do mapa): um post de
  // 29 h não diz mais "1 hora".
  const postSpanSec = path && path.spreaderCount > 0 ? path.durationSec : model.endAt - model.startAt
  // Exercício 2 (N4): mesma conta dos Anéis — 17 min não vira "1 hora".
  const [postSpanN, ...postSpanUnit] = formatDuration(postSpanSec).split(' ')
  return (
    <section aria-label="Mapa como lista">
      <p className="tracking-head mx-4 mt-3 font-display text-[16px] font-semibold leading-snug text-drift-text">
        {isPost && path ? (
          <>
            <span className="font-mono">{path.spreaderCount}</span> {plural(path.spreaderCount, 'pessoa', 'pessoas')},{' '}
            <span className="font-mono">{rows.length}</span> {plural(rows.length, 'lugar', 'lugares')},{' '}
            <span className="font-mono">{postSpanN}</span> {postSpanUnit.join(' ')}
          </>
        ) : (
          <>
            <span className="font-mono">{totalPosts}</span> {plural(totalPosts, 'post', 'posts')},{' '}
            <span className="font-mono">{rows.length}</span> {plural(rows.length, 'lugar', 'lugares')}, <span className="font-mono">24</span> horas
          </>
        )}
      </p>
      <ul className="mx-3 mt-2.5 overflow-hidden rounded-2xl bg-drift-surface shadow-[inset_0_0_0_1px_var(--drift-line,var(--drift-border))]" data-testid="map-list">
        {rows.map((p, i) => {
          const rolled = rolledUpNote(p.place)
          const detail = p.isOrigin
            ? `origem · ${hhmm(p.firstAt)}`
            : rolled ?? (isPost ? `chegou às ${hhmm(p.firstAt)}${p.via ? ` · via ${p.via.label}` : ''}` : `${p.count} ${plural(p.count, 'post', 'posts')} · ${p.people} ${plural(p.people, 'pessoa', 'pessoas')}`)
          return (
            <li key={p.place.key} className={`flex min-h-[54px] items-center gap-3 px-3.5 py-1.5 ${i ? 'border-t border-drift-line' : ''}`}>
              <span aria-hidden="true" className={`h-2.5 w-2.5 flex-none rounded-full ${p.isOrigin ? 'bg-drift-red' : 'bg-drift-text'}`} />
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-semibold text-drift-text">{p.place.label}</div>
                <div className="text-[12px] text-drift-muted">{detail}</div>
              </div>
              {!p.isOrigin && (
                <b className="font-mono text-[14px] font-semibold text-drift-text" aria-label={isPost ? `${p.count} ${plural(p.count, 'pessoa', 'pessoas')}` : `${p.count} ${plural(p.count, 'post', 'posts')}`}>
                  {p.count}
                </b>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/**
 * Créditos do mapa de fundo (OSM/OpenFreeMap) e o aviso "tiles externos", que
 * leva a Ajustes › Mapa (servidor próprio ou "Sem mapa externo"). No
 * desenho local, diz por que o mapa de fundo não está ali.
 */
function MapBaseNote({ base }: { base: MapBaseInfo }) {
  if (base.state === 'off' || base.state === 'pending') return null
  const note = fallbackNote(base.state)
  if (note) {
    return (
      <p className="mx-4 mt-1.5 text-[12px] leading-[1.45] text-drift-muted" data-testid="map-fallback-note" role="status">
        {note}
      </p>
    )
  }
  const padrao = usesDefaultTiles(base.tileTemplate)
  return (
    <p className="mx-4 mt-0.5 flex flex-wrap items-center gap-x-1 text-[12px] leading-[1.45] text-drift-muted" data-testid="map-attribution">
      <a href={OSM_COPYRIGHT_URL} target="_blank" rel="noopener noreferrer" className={`inline-flex min-h-11 items-center rounded underline-offset-2 hover:underline ${FOCUS_RING}`}>
        © OpenStreetMap
      </a>
      {padrao && (
        <>
          <span aria-hidden="true">·</span>
          <a href={OPENFREEMAP_ATTRIBUTION_URL} target="_blank" rel="noopener noreferrer" className={`inline-flex min-h-11 items-center rounded underline-offset-2 hover:underline ${FOCUS_RING}`}>
            OpenFreeMap
          </a>
        </>
      )}
      <span aria-hidden="true">·</span>
      <button
        type="button"
        onClick={base.onOpenTileSettings}
        className={`inline-flex min-h-11 items-center rounded underline underline-offset-2 ${FOCUS_RING}`}
        aria-label={padrao ? 'Tiles externos: o mapa de fundo vem do OpenFreeMap. Abrir ajustes do mapa' : 'Tiles do seu servidor. Abrir ajustes do mapa'}
      >
        {padrao ? 'tiles externos' : 'tiles do seu servidor'}
      </button>
    </p>
  )
}
