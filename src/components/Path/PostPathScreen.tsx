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
import { FOCUS_RING, Segmented } from '../Map/ScreenShell'
import { hhmm } from '../../lib/map-view'
import { PathRings } from './PathRings'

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
  | { status: 'ready'; path: PostPath; text: string; names: Map<string, string> }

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
      const names = await loadNames(path.people.map((p) => p.pub)).catch(() => new Map<string, string>())
      if (!cancelled) setState({ status: 'ready', path, text: loaded.text, names })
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
        <PathBody path={state.path} text={state.text} nameOf={(p) => state.names.get(p) ?? fallbackName(p)} tab={tab} onTab={setTab} />
      )}
    </FullPageCard>
  )
}

export function PathBody({
  path, text, nameOf, tab, onTab,
}: {
  path: PostPath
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
      {tab === 'timeline' ? <PathTimeline path={path} nameOf={nameOf} /> : <PathRingsPanel path={path} />}
    </div>
  )
}

function PathTimeline({ path, nameOf }: { path: PostPath; nameOf: (pub: string) => string }) {
  const rows = pathTimelineRows(path, nameOf)
  return (
    <>
      <ol className="mx-4 mt-2.5" data-testid="path-timeline">
        {rows.map((r, i) => {
          const size = Math.max(6, 12 - Math.max(0, r.generation - 1) * 2)
          return (
            <li key={r.key} data-kind={r.kind} className={`grid grid-cols-[44px_22px_1fr] items-start gap-1.5 py-2 ${i ? 'border-t border-drift-line' : ''}`}>
              <span className="pt-0.5 font-mono text-[12px] font-medium text-drift-muted">{hhmm(r.at)}</span>
              <span className="flex justify-center pt-[3px]" aria-hidden="true">
                {r.kind === 'origin' ? (
                  <span className="h-3.5 w-3.5 rounded-full bg-drift-red shadow-[0_0_0_3px_var(--drift-bg),0_0_0_4.5px_var(--drift-red,var(--drift-accent))]" />
                ) : r.kind === 'talk' ? (
                  <span className="h-2.5 w-2.5 rounded-full border-[1.6px] border-drift-text bg-drift-bg" />
                ) : (
                  <span className="rounded-full bg-drift-text" style={{ width: size, height: size }} />
                )}
              </span>
              <div className="min-w-0">
                <div className="text-[14px] font-semibold text-drift-text">
                  {r.who}
                  {r.place && <span className="font-normal text-drift-body"> · {r.place.label}</span>}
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
    </>
  )
}

function PathRingsPanel({ path }: { path: PostPath }) {
  const [frac, setFrac] = useState(1)
  const T = Math.max(60, path.durationSec)
  const cursorSec = frac * T
  const endLabel = T < 3600 ? `${Math.max(1, Math.round(T / 60))} min` : `${Math.round(T / 3600)} h`
  return (
    <>
      <div className="mx-4 mt-2.5 flex justify-center rounded-[14px] border border-drift-line bg-drift-surface px-0.5 py-1">
        <PathRings path={path} cursorSec={cursorSec} />
      </div>
      <div className="mx-4 mt-3 text-[12px] font-semibold text-drift-muted" id="path-time-label">Tempo desde a publicação</div>
      <div className="mx-4 mt-1 flex items-center gap-2.5">
        <span className="font-mono text-[12px] font-medium text-drift-muted">0 h</span>
        <input
          type="range"
          min={0}
          max={1000}
          value={Math.round(frac * 1000)}
          onChange={(e) => setFrac(Number(e.target.value) / 1000)}
          aria-labelledby="path-time-label"
          aria-valuetext={formatDuration(cursorSec)}
          className={`drift-v31-range flex-1 ${FOCUS_RING}`}
          style={{ ['--fill' as string]: `${frac * 100}%` }}
        />
        <span className="font-mono text-[12px] font-medium text-drift-text">{endLabel}</span>
      </div>
      <p className="mx-4 mt-2.5 text-[12px] leading-[1.45] text-drift-muted">
        Origem: ponto vermelho com anel. Ponto vazado: conversou sem espalhar. Tamanho: quantas pessoas alcançou. Arraste a barra para ver o caminho no tempo.
      </p>
    </>
  )
}
