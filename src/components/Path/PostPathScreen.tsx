/**
 * Caminho deste post (v3.1 06a linha do tempo · 06b anéis). Novo.
 *
 * Aberto pela pílula de alcance do card do post e pela Atividade:
 *   pushLayer({ id: 'post-path', component: PostPathScreen, props: { postId } })
 *
 * Tudo vem dos dados locais (post 9078 + Drifts 9079 + conversa 1111).
 * Quem só conversou aparece vazado; Sink não aparece de jeito nenhum.
 */

import { useEffect, useState } from 'react'
import { FullPageCard } from '../UI/FullPageCard'
import { derivePostPath, formatDuration, pathHeadline, pathTimelineRows, type PostPath } from '../../lib/post-path'
import { fallbackName, loadNames, loadPostPath } from '../Map/loaders'
import { Segmented } from '../Map/ScreenShell'
import { dayParts } from '../../lib/map-view'
import { axisLabels, PathRings, ringsScaleSec } from './PathRings'

export interface PostPathScreenProps {
  onClose: () => void
  /** event.id do post (o mesmo `post.id` do card). */
  postId: string
  /** Aba inicial. Padrão: linha do tempo. */
  initialTab?: 'timeline' | 'rings'
}

type State =
  | { status: 'loading' }
  | { status: 'missing' }
  | { status: 'ready'; path: PostPath; drawPath: PostPath; text: string; names: Map<string, string> }

export function PostPathScreen({ onClose, postId, initialTab = 'timeline' }: PostPathScreenProps) {
  const [state, setState] = useState<State>({ status: 'loading' })
  const [tab, setTab] = useState<'timeline' | 'rings'>(initialTab)

  useEffect(() => {
    let cancelled = false
    setState({ status: 'loading' })
    void (async () => {
      const loaded = await loadPostPath(postId).catch(() => null)
      if (!loaded) { if (!cancelled) setState({ status: 'missing' }); return }
      const path = derivePostPath(loaded.input)
      // De-para 2026-12-11 (como no Mapa › Este post): o desenho inclui os
      // Drifts de conta nova, claros; números e escala ficam com `path`.
      const drawPath = loaded.newSpreads.length > 0
        ? derivePostPath({ ...loaded.input, spreads: [...loaded.input.spreads, ...loaded.newSpreads.map((s) => ({ ...s, faint: true }))] })
        : path
      const names = await loadNames(drawPath.people.map((p) => p.pub)).catch(() => new Map<string, string>())
      if (!cancelled) setState({ status: 'ready', path, drawPath, text: loaded.text, names })
    })()
    return () => { cancelled = true }
  }, [postId])

  return (
    <FullPageCard onClose={onClose} title="Caminho deste post">
      {state.status === 'loading' && (
        <div aria-busy="true" aria-label="carregando o caminho" className="mx-4 mt-3 h-40 animate-pulse rounded-xl bg-drift-surf2 motion-reduce:animate-none" />
      )}
      {state.status === 'missing' && (
        <p className="mx-4 mt-4 text-[15px] text-drift-body">Este post ainda não chegou a este aparelho.</p>
      )}
      {state.status === 'ready' && (
        <PathBody path={state.path} drawPath={state.drawPath} text={state.text} nameOf={(p) => state.names.get(p) ?? fallbackName(p)} tab={tab} onTab={setTab} />
      )}
    </FullPageCard>
  )
}

export function PathBody({
  path, drawPath, text, nameOf, tab, onTab,
}: {
  path: PostPath
  /** Caminho com os Drifts de conta nova (desenho). Padrão: `path`. */
  drawPath?: PostPath
  text: string
  nameOf: (pub: string) => string
  tab: 'timeline' | 'rings'
  onTab: (t: 'timeline' | 'rings') => void
}) {
  const headline = pathHeadline(path)
  const [lead, ...rest] = headline.split(' ')
  const numeric = /^\d+$/.test(lead ?? '')
  return (
    <div className="pb-6">
      {tab === 'timeline' && (
        <div className="mx-4 mt-0.5 rounded-xl border border-drift-line bg-drift-surface px-3 py-2.5 text-[13px] font-medium leading-snug text-drift-body">
          {text || 'Post sem texto'}
        </div>
      )}
      <p className="tracking-head mx-4 mt-3.5 font-display text-[21px] font-semibold leading-tight text-drift-text" data-testid="path-headline">
        {numeric ? <><span className="font-mono">{lead}</span> {rest.join(' ')}</> : headline}
      </p>
      <div className="mx-4 mt-3">
        <Segmented
          label="Como ver o caminho"
          value={tab}
          onChange={onTab}
          options={[{ value: 'timeline', label: 'Linha do tempo' }, { value: 'rings', label: 'Anéis' }]}
        />
      </div>
      {tab === 'timeline' ? <PathTimeline path={drawPath ?? path} nameOf={nameOf} /> : <PathRingsPanel path={path} drawPath={drawPath ?? path} />}
    </div>
  )
}

export function PathTimeline({ path, nameOf, nowSec }: { path: PostPath; nameOf: (pub: string) => string; nowSec?: number }) {
  const rows = pathTimelineRows(path, nameOf)
  // Exercício B7b: hora sem dia confundia ("21:24 publicou" de ontem antes
  // de "02:07" de hoje). Fora de hoje, o dia vem em cima da hora ("ontem",
  // "ter", "10 dez", "10 dez 2025"), e a coluna alarga só quando precisa.
  const [now] = useState(() => nowSec ?? Math.floor(Date.now() / 1000))
  const stamps = rows.map((r) => dayParts(r.at, now))
  const wide = stamps.some((s) => s.day !== null)
  return (
    <>
      <ol className="mx-4 mt-2.5" data-testid="path-timeline">
        {rows.map((r, i) => {
          const size = Math.max(6, 12 - Math.max(0, r.generation - 1) * 2)
          const { day, time } = stamps[i]!
          return (
            <li key={r.key} data-kind={r.kind} className={`grid ${wide ? 'grid-cols-[68px_22px_1fr]' : 'grid-cols-[44px_22px_1fr]'} items-start gap-1.5 py-2 ${i ? 'border-t border-drift-line' : ''}`}>
              <span className="pt-0.5 font-mono text-[12px] font-medium leading-tight text-drift-muted" data-testid="path-time">
                {day && <span className="block font-sans text-[11px]">{day}</span>}
                <time dateTime={new Date(r.at * 1000).toISOString()}>{time}</time>
              </span>
              <span className="flex justify-center pt-[3px]" aria-hidden="true">
                {r.kind === 'origin' ? (
                  <span className="h-3.5 w-3.5 rounded-full bg-drift-red shadow-[0_0_0_3px_var(--drift-bg),0_0_0_4.5px_var(--drift-red,var(--drift-accent))]" />
                ) : r.kind === 'talk' ? (
                  <span className="h-2.5 w-2.5 rounded-full border-[1.6px] border-drift-text bg-drift-bg" />
                ) : r.kind === 'faint' ? (
                  <span className="h-2 w-2 rounded-full bg-drift-text opacity-[0.35]" data-faint="true" />
                ) : (
                  <span className="rounded-full bg-drift-text" style={{ width: size, height: size }} />
                )}
              </span>
              <div className="min-w-0">
                <div className={`text-[14px] font-semibold ${r.kind === 'faint' ? 'text-drift-muted' : 'text-drift-text'}`}>
                  {r.who}
                  {r.place && <span className={`font-normal ${r.kind === 'faint' ? 'text-drift-muted' : 'text-drift-body'}`}> · {r.place.label}</span>}
                </div>
                <div className="mt-0.5 text-[12px] text-drift-muted">{r.detail}</div>
              </div>
            </li>
          )
        })}
      </ol>
      <p className="mx-4 mt-3 text-[12px] leading-[1.45] text-drift-muted">
        Quem passou para quem é estimado pela hora e pelo lugar: o drift não registra de quem cada um viu. Cidade com menos de 3 pessoas aparece como o estado.
      </p>
      {rows.some((r) => r.kind === 'faint') && (
        <p className="mx-4 mt-1 text-[12px] leading-[1.45] text-drift-muted" data-testid="path-faint-note">
          Ponto claro: conta nova, ainda não entra em “espalharam”.
        </p>
      )}
    </>
  )
}

function PathRingsPanel({ path, drawPath }: { path: PostPath; drawPath: PostPath }) {
  const [frac, setFrac] = useState(1)
  // Exercício B6: escala da publicação ao último acontecimento (com quem
  // só conversou) e, sem ninguém espalhando, até agora — não "0 min — 1 min".
  // `now` fixo na montagem: a escala não pula a cada re-render.
  const [now] = useState(() => Math.floor(Date.now() / 1000))
  const T = ringsScaleSec(path, now)
  const cursorSec = frac * T
  const [startLabel, endLabel] = axisLabels(T)
  return (
    <>
      <div className="mx-4 mt-2.5 flex justify-center rounded-[14px] border border-drift-line bg-drift-surface px-0.5 py-1">
        <PathRings path={path} drawPath={drawPath} cursorSec={cursorSec} spanSec={T} nowSec={now} />
      </div>
      <div className="mx-4 mt-3 text-[12px] font-semibold text-drift-muted" id="path-time-label">Tempo desde a publicação</div>
      <div className="mx-4 mt-1 flex items-center gap-2.5">
        <span className="font-mono text-[12px] font-medium text-drift-muted">{startLabel}</span>
        <input
          type="range"
          min={0}
          max={1000}
          value={Math.round(frac * 1000)}
          onChange={(e) => setFrac(Number(e.target.value) / 1000)}
          aria-labelledby="path-time-label"
          aria-valuetext={formatDuration(cursorSec)}
          className="drift-v31-range flex-1"
          style={{ ['--fill' as string]: String(frac) }}
        />
        <span className="font-mono text-[12px] font-medium text-drift-text">{endLabel}</span>
      </div>
      <p className="mx-4 mt-2.5 text-[12px] leading-[1.45] text-drift-muted">
        Origem: ponto vermelho com anel. Ponto vazado: conversou sem espalhar. Tamanho: quantas pessoas alcançou. Arraste a barra para ver o caminho no tempo.
      </p>
      {drawPath.people.some((p) => p.faint) && (
        <p className="mx-4 mt-1 text-[12px] leading-[1.45] text-drift-muted" data-testid="rings-faint-note">
          Ponto e linha claros: conta nova, ainda não entra em “espalharam”.
        </p>
      )}
    </>
  )
}
