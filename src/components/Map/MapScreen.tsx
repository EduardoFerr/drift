/**
 * Mapa v3.1 (telas 05a, 05b, 17d, 17e) — substitui o overlay "mapa · global"
 * (MapOverlay + SpreadMap/MapLibre).
 *
 * Três modos: Global · Este post · Sua rede. Cidades por lat/lon sobre uma
 * grade em SVG, tudo local (nenhum tile/recurso externo). Cidade com menos
 * de 3 pessoas com local aparece como o estado (k-anonimato, K ≥ 3).
 *
 * Abrir como layer:
 *   pushLayer({ id: 'map', component: MapScreen, props: { postId } })
 * `postId` (opcional) é o post em foco, para o modo "Este post".
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '../Brand/Brand'
import { useBootStore } from '../../lib/bootstrap'
import { pushLayer } from '../../lib/layer-stack'
import { getMapLegend } from '../Feed/MapExplainerCard'
import { DAY_SEC, deriveAreaMap, hhmm, postMapModel, type MapMode, type MapModel } from '../../lib/map-view'
import { derivePostPath, plural, reachFromPath, type PostPath } from '../../lib/post-path'
import { useFeedStore } from '../../lib/feed'
import { rolledUpNote } from '../../lib/map-places'
import { countFollows, fallbackName, loadAreaPosts, loadNames, loadPostPath } from './loaders'
import { CityMap } from './CityMap'
import { MapTimeline, usePlayCursor } from './MapTimeline'
import { FOCUS_RING, ScreenShell, Segmented, type SegmentedOption } from './ScreenShell'
import { PostPathScreen } from '../Path/PostPathScreen'

export interface MapScreenProps {
  onClose?: () => void
  /** Post em foco: habilita o conteúdo de "Este post". */
  postId?: string | null
  /** Modo inicial. Padrão: Global. */
  initialMode?: MapMode
  /** 'layer' (padrão, tela cheia) ou 'page' (aba da barra). */
  variant?: 'layer' | 'page' | 'section'
  /** Ícone de ajustes no topo (local deste aparelho). Sem ele, o ícone some. */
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

export function MapScreen({ onClose, postId = null, initialMode = 'global', variant = 'layer', onOpenLocationSettings }: MapScreenProps) {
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
          const names = await loadNames([loaded.input.post.authorPub])
          if (!cancelled) setState({
            status: 'ready', model: postMapModel(path), path, postText: loaded.text,
            authorName: names.get(loaded.input.post.authorPub) ?? fallbackName(loaded.input.post.authorPub),
          })
          return
        }
        if (mode === 'network') {
          if (!me) { if (!cancelled) setState({ status: 'none', reason: 'no-identity' }); return }
          const [follows, posts] = await Promise.all([countFollows(me), loadAreaPosts(now - DAY_SEC, me)])
          if (!cancelled) setState({ status: 'ready', model: deriveAreaMap(posts, now), follows })
          return
        }
        const posts = await loadAreaPosts(now - DAY_SEC)
        if (!cancelled) setState({ status: 'ready', model: deriveAreaMap(posts, now) })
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
    ) : onOpenLocationSettings ? (
      <button type="button" onClick={onOpenLocationSettings} aria-label="Local deste aparelho" className={`-mr-2.5 flex h-11 w-11 items-center justify-center rounded-full ${FOCUS_RING}`}>
        <Icon name="ajustes" size={22} />
      </button>
    ) : null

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
        caption={legend.caption}
        note={legend.note}
        onShowList={() => setView('list')}
        onSeeGlobal={() => { setMode('global'); setView('map') }}
        onOpenPath={(id) => pushLayer({ id: 'post-path', component: PostPathScreen, props: { postId: id } })}
      />
    </ScreenShell>
  )
}

function MapBody({
  mode, state, view, clock, caption, note, onShowList, onSeeGlobal, onOpenPath,
}: {
  mode: MapMode
  state: Loaded
  view: 'map' | 'list'
  clock: ReturnType<typeof usePlayCursor>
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
        <CityMap model={model} mode={mode} cursor={clock.cursor} label={summary} />
      </div>
      <MapTimeline
        cursor={clock.cursor}
        onCursor={clock.setCursor}
        playing={clock.playing}
        onToggle={clock.toggle}
        reduced={clock.reduced}
        sliderLabel={isPost ? 'Hora no caminho do post' : 'Tempo nas últimas 24 horas'}
        valueText={isPost ? hhmm(model.startAt + (model.endAt - model.startAt) * clock.cursor) : hoursAgo === 0 ? 'agora' : `há ${hoursAgo} h`}
        startLabel={isPost ? <span className="font-mono">{hhmm(model.startAt)}</span> : <>há <span className="font-mono">24</span> h</>}
        endLabel={isPost ? <span className="font-mono">{hhmm(model.endAt)}</span> : 'agora'}
      >
        {isPost && path ? (
          <span data-testid="map-caption">
            <b className="font-mono font-semibold text-drift-text">{reach!.people}</b> {plural(reach!.people, 'espalhou', 'espalharam')} ·{' '}
            <b className="font-mono font-semibold text-drift-text">{reach!.cities}</b> {plural(reach!.cities, 'cidade', 'cidades')} ·{' '}
            <button type="button" onClick={() => onOpenPath(path.postId)} className={`whitespace-nowrap rounded font-semibold text-drift-text ${FOCUS_RING}`}>
              Ver caminho ›
            </button>
          </span>
        ) : (
          <span data-testid="map-caption">{caption}</span>
        )}
      </MapTimeline>
      <p className="mx-4 mt-2.5 text-[12px] leading-[1.45] text-drift-muted">{note}</p>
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
  return (
    <section aria-label="Mapa como lista">
      <p className="tracking-head mx-4 mt-3 font-display text-[16px] font-semibold leading-snug text-drift-text">
        {isPost && path ? (
          <>
            <span className="font-mono">{path.spreaderCount}</span> {plural(path.spreaderCount, 'pessoa', 'pessoas')},{' '}
            <span className="font-mono">{rows.length}</span> {plural(rows.length, 'lugar', 'lugares')},{' '}
            <span className="font-mono">{Math.max(1, Math.round(path.durationSec / 3600))}</span> {plural(Math.max(1, Math.round(path.durationSec / 3600)), 'hora', 'horas')}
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
