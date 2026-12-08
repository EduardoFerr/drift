/**
 * Estados do feed v3.1: 01c Seguindo vazio, 01g carregando, 01h fim da
 * aba, 01i link para post que ainda não chegou. Mesmo molde: símbolo,
 * título em Inter Tight, texto, uma ação principal e uma secundária.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { DriftSymbol } from '../Brand/Brand'
import { FullPageCard } from '../UI/FullPageCard'
import { follow, useFollowsStore } from '../../lib/follows'
import { loadFollowSuggestions, suggestionReason, type FollowSuggestion } from '../../lib/follow-suggestions'
import { PersonName } from '../Post/ContagionViaChip'
import type { FeedTab } from '../../types/drift'

export const TAB_LABEL: Record<FeedTab, string> = {
  global: 'Global',
  following: 'Seguindo',
  trending: 'Em alta',
  contagio: 'Boca a boca',
}

const PRIMARY =
  'flex min-h-12 w-full items-center justify-center rounded-[14px] bg-drift-surface px-4 text-[15px] font-semibold text-drift-text shadow-[inset_0_0_0_1.5px_var(--drift-line)] focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text disabled:opacity-60'
const SECONDARY =
  'flex min-h-11 items-center justify-center px-4 text-[15px] font-semibold text-drift-text focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text rounded-xl'

export function FeedState({
  title,
  text,
  children,
  testId,
  role,
}: {
  title: string
  text?: ReactNode
  children?: ReactNode
  testId?: string
  role?: 'alert' | 'status'
}) {
  return (
    <div
      className="flex h-full flex-col items-center justify-center px-6 text-center"
      data-testid={testId}
      role={role}
    >
      <DriftSymbol size={60} ink="var(--drift-text)" />
      <h2 className="tracking-head mt-5 max-w-[300px] font-display text-[24px] font-bold leading-[1.15] text-drift-text">
        {title}
      </h2>
      {text && <p className="mt-2 max-w-[310px] text-[15px] leading-[1.45] text-drift-body">{text}</p>}
      {children && <div className="mt-6 flex w-full max-w-[320px] flex-col items-center gap-2">{children}</div>}
    </div>
  )
}

export function PrimaryAction(props: { onClick: () => void; children: ReactNode; disabled?: boolean }) {
  return (
    <button type="button" className={PRIMARY} onClick={props.onClick} disabled={props.disabled}>
      {props.children}
    </button>
  )
}

export function SecondaryAction(props: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className={SECONDARY} onClick={props.onClick}>
      {props.children}
    </button>
  )
}

/** 01c: até 3 pessoas que já passaram posts para você, com "Seguir". */
export function FollowSuggestions({ me }: { me: string | null }) {
  const following = useFollowsStore((s) => s.following)
  const [list, setList] = useState<FollowSuggestion[] | null>(null)
  const [done, setDone] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => {
    let alive = true
    loadFollowSuggestions(me, following)
      .then((l) => alive && setList(l))
      .catch(() => alive && setList([]))
    return () => {
      alive = false
    }
    // a lista é tirada uma vez: seguir alguém não a reordena na sua frente
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me])
  if (!list || list.length === 0) return null
  return (
    <ul
      className="w-full divide-y divide-drift-line overflow-hidden rounded-[16px] bg-drift-surface text-left shadow-[inset_0_0_0_1px_var(--drift-line)]"
      data-testid="follow-suggestions"
    >
      {list.map((s) => {
        const followed = done.has(s.pub) || following.has(s.pub)
        return (
          <li key={s.pub} className="flex items-center gap-3 px-3.5 py-3">
            <span
              aria-hidden="true"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-drift-surf2 text-[13px] font-semibold text-drift-text"
            >
              {s.pub.slice(0, 2).toUpperCase()}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-semibold text-drift-text">
                <PersonName pub={s.pub} />
              </span>
              <span className="block truncate text-[13px] text-drift-muted">{suggestionReason(s.spreads)}</span>
            </span>
            <button
              type="button"
              disabled={followed}
              aria-pressed={followed}
              onClick={() => {
                setDone((d) => new Set(d).add(s.pub))
                void follow(s.pub)
              }}
              className="min-h-11 shrink-0 rounded-[12px] px-3.5 text-[14px] font-semibold text-drift-text shadow-[inset_0_0_0_1.5px_var(--drift-line)] focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text disabled:text-drift-muted"
            >
              {followed ? 'Seguindo' : 'Seguir'}
            </button>
          </li>
        )
      })}
    </ul>
  )
}

/** 01g: esqueleto na forma do card (texto embaixo, trilho à direita). */
export function FeedCardSkeleton() {
  return (
    <div
      className="relative h-full w-full overflow-hidden rounded-[20px] bg-drift-surface"
      data-testid="feed-card-skeleton"
      aria-busy="true"
      aria-label="Carregando posts"
      role="status"
    >
      <div className="absolute bottom-[22px] right-2.5 flex flex-col gap-[30px]" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <span key={i} className="h-[50px] w-[50px] animate-pulse rounded-full bg-drift-surf2" />
        ))}
      </div>
      <div className="absolute bottom-6 left-[18px] right-[88px] flex flex-col gap-2.5" aria-hidden="true">
        <span className="h-[22px] w-full animate-pulse rounded-md bg-drift-surf2" />
        <span className="h-[22px] w-[70%] animate-pulse rounded-md bg-drift-surf2" />
        <span className="mt-2 h-3 w-[50%] animate-pulse rounded bg-drift-surf2" />
      </div>
    </div>
  )
}

/**
 * 01i: link para um post que ainda não chegou. Tela cheia com voltar;
 * "Abrir o feed enquanto isso" fecha e a busca segue em segundo plano
 * (se o post chegar, ele abre sozinho).
 */
export function DeepLinkWaiting({
  status = 'waiting',
  onClose,
}: {
  status?: 'waiting' | 'missing'
  onClose: () => void
}) {
  const missing = status === 'missing'
  return (
    <FullPageCard
      title=""
      onClose={onClose}
      ariaLabel={missing ? 'Post não encontrado' : 'Procurando o post'}
    >
      <div data-testid="deep-link-waiting" className="flex flex-col items-center px-6 pt-8 text-center">
        <DriftSymbol size={56} ink="var(--drift-text)" />
        <h2 className="tracking-head mt-5 max-w-[300px] font-display text-[24px] font-bold leading-[1.15] text-drift-text">
          {missing ? 'Não achamos este post.' : 'Este post ainda não chegou aqui.'}
        </h2>
        <p className="mt-2 max-w-[310px] text-[15px] leading-[1.45] text-drift-body" role="status" aria-live="polite">
          {missing
            ? 'Nenhum relay respondeu com ele. Ele pode ter sido apagado pelo autor, ou chegar mais tarde.'
            : 'Estamos pedindo aos relays. Costuma levar alguns segundos.'}
        </p>
        {!missing && (
          <div className="mt-5 h-[3px] w-[140px] overflow-hidden rounded-full bg-drift-surf2" aria-hidden="true">
            <div className="h-full w-[45%] animate-pulse rounded-full bg-drift-text" />
          </div>
        )}
        <div className="mt-7 w-full max-w-[320px]">
          <PrimaryAction onClick={onClose}>{missing ? 'Voltar ao feed' : 'Abrir o feed enquanto isso'}</PrimaryAction>
        </div>
      </div>
    </FullPageCard>
  )
}
