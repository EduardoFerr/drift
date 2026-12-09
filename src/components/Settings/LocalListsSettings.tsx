/**
 * Pessoas e listas (v3.1 · tela 16b) — as listas locais:
 *
 *   - Fixados: posts que você fixou (protege de limpeza e reenvia aos relays)
 *   - Silenciados: os POSTS da pessoa somem; os drifts dela continuam
 *     contando na ordem pública (silenciar não mexe no score)
 *   - Bloqueados: some tudo da pessoa para você (posts, drifts, conversa)
 *   - Não trazem: os drifts da pessoa não trazem posts em Boca a boca;
 *     os posts dela continuam
 *
 * Grade 2×2 com contador (as 4 abas em fila não cabem abaixo de ~440 px
 * e "Não trazem" sumia). Manifesto §24: filtro local, não muda ranking;
 * §10: o cliente não apaga dados moderados, só esconde. Desfazer devolve
 * os posts ao feed (invalidateFeed).
 */

import { useEffect, useState } from 'react'
import { FullPageCard } from '../UI/FullPageCard'
import { listPinned, unpinPost } from '../../lib/cache'
import {
  listBlocked,
  listMuted,
  unblock,
  unmute,
  type ModLocalEntry,
} from '../../lib/moderation-local'
import { listNoBring, setNoBring } from '../../lib/contagion-data'
import { invalidateFeed } from '../../lib/feed'
import { db } from '../../lib/db'
import { useUserMetadata } from '../../lib/profiles'
import { keyMark } from '../Post/ContagionViaChip'
import { firstTextOf, initialsOf, profileName, timeAgoPt, toMs } from '../Profile/profile-utils'
import { Icon } from '../Brand/Brand'
import { Callout, FOCUS, Initials, Segmented } from './v31-ui'

export type ListsTab = 'pinned' | 'muted' | 'blocked' | 'nobring'

export interface LocalListsSettingsProps {
  onClose: () => void
  /** Aba aberta ao entrar (padrão: Fixados). */
  initialTab?: ListsTab
}

interface PinnedEntry {
  postId: string
  pinnedAt: number
  cid: string | null
}

const INTRO: Record<ListsTab, string> = {
  pinned: 'Os posts fixados ficam guardados neste aparelho e voltam aos relays quando faltarem lá.',
  muted: 'Os posts somem só para você. Os drifts dessas pessoas continuam contando na ordem pública.',
  blocked: 'Nada dessas pessoas aparece para você: posts, drifts e conversa. Os drifts delas continuam contando na ordem pública.',
  nobring: 'Os drifts dessas pessoas não trazem posts para você. Os posts delas continuam.',
}

const EMPTY: Record<ListsTab, string> = {
  pinned: 'Nenhum post fixado. No menu de um post, toque em Fixar.',
  muted: 'Ninguém silenciado.',
  blocked: 'Ninguém bloqueado.',
  nobring: 'Ninguém aqui. Em Boca a boca, toque em “chegou por” para parar de receber o que uma pessoa traz.',
}

export function LocalListsSettings({ onClose, initialTab = 'pinned' }: LocalListsSettingsProps) {
  const [tab, setTab] = useState<ListsTab>(initialTab)
  const [pinned, setPinned] = useState<PinnedEntry[]>([])
  const [blocked, setBlocked] = useState<ModLocalEntry[]>([])
  const [muted, setMuted] = useState<ModLocalEntry[]>([])
  const [noBring, setNoBringList] = useState<{ npub: string; at: number }[]>([])

  useEffect(() => {
    void reload()
  }, [])

  async function reload() {
    const [p, b, m, n] = await Promise.all([listPinned(), listBlocked(), listMuted(), listNoBring()])
    setPinned(p)
    setBlocked(b)
    setMuted(m)
    setNoBringList(n)
  }

  /** Desfazer devolve os posts: refaz a lista e o feed. */
  async function undo(action: () => Promise<void>) {
    await action()
    invalidateFeed()
    await reload()
  }

  return (
    <FullPageCard onClose={onClose} title="Pessoas e listas" ariaLabel="Pessoas e listas">
      <div className="pb-6 font-sans">
        <div className="px-4">
          <Segmented<ListsTab>
            ariaLabel="listas"
            columns={2}
            value={tab}
            onChange={setTab}
            items={[
              { value: 'pinned', label: 'Fixados', count: pinned.length },
              { value: 'muted', label: 'Silenciados', count: muted.length },
              { value: 'blocked', label: 'Bloqueados', count: blocked.length },
              { value: 'nobring', label: 'Não trazem', count: noBring.length },
            ]}
          />
        </div>

        <p className="mx-4 mt-3 text-[13px] leading-[1.45] text-drift-body">{INTRO[tab]}</p>

        <div role="tabpanel" aria-label={tab} className="mx-3 mt-2.5">
          {tab === 'pinned' &&
            (pinned.length === 0 ? (
              <Empty text={EMPTY.pinned} />
            ) : (
              <ListCard>
                {pinned.map((p) => (
                  <PinnedRow key={p.postId} entry={p} onUnpin={() => undo(() => unpinPost(p.postId))} />
                ))}
              </ListCard>
            ))}
          {tab === 'muted' &&
            (muted.length === 0 ? (
              <Empty text={EMPTY.muted} />
            ) : (
              <ListCard>
                {muted.map((e) => (
                  <PersonRow key={e.npub} pub={e.npub} at={e.at} onUndo={() => undo(() => unmute(e.npub))} />
                ))}
              </ListCard>
            ))}
          {tab === 'blocked' &&
            (blocked.length === 0 ? (
              <Empty text={EMPTY.blocked} />
            ) : (
              <ListCard>
                {blocked.map((e) => (
                  <PersonRow key={e.npub} pub={e.npub} at={e.at} onUndo={() => undo(() => unblock(e.npub))} />
                ))}
              </ListCard>
            ))}
          {tab === 'nobring' &&
            (noBring.length === 0 ? (
              <Empty text={EMPTY.nobring} />
            ) : (
              <ListCard testId="nobring-list">
                {noBring.map((e) => (
                  <PersonRow
                    key={e.npub}
                    pub={e.npub}
                    at={e.at}
                    withKey
                    actionLabel="Voltar a trazer"
                    onUndo={() => undo(() => setNoBring(e.npub, false))}
                  />
                ))}
              </ListCard>
            ))}
        </div>

        <Callout className="mx-4 mt-4">
          <b className="font-semibold text-drift-text">Silenciar</b>: some o post.{' '}
          <b className="font-semibold text-drift-text">Bloquear</b>: some tudo, drifts e conversa.{' '}
          <b className="font-semibold text-drift-text">Não trazem</b>: os drifts da pessoa não trazem posts em Boca
          a boca. Ninguém é avisado.
        </Callout>
      </div>
    </FullPageCard>
  )
}

function ListCard({ children, testId }: { children: React.ReactNode; testId?: string }) {
  return (
    <ul
      data-testid={testId}
      className="divide-y divide-drift-line overflow-hidden rounded-2xl bg-drift-surface ring-1 ring-inset ring-drift-line"
    >
      {children}
    </ul>
  )
}

function Empty({ text }: { text: string }) {
  return <p className="px-2 py-6 text-center text-[13px] leading-[1.5] text-drift-muted">{text}</p>
}

function UndoButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`min-h-11 shrink-0 rounded-lg px-1.5 text-[13px] font-semibold text-drift-text ${FOCUS}`}
    >
      {label}
    </button>
  )
}

function PersonRow({
  pub,
  at,
  onUndo,
  withKey = false,
  actionLabel = 'Desfazer',
}: {
  pub: string
  at: number
  onUndo: () => void
  withKey?: boolean
  actionLabel?: string
}) {
  const meta = useUserMetadata(pub)
  return (
    <li className="flex min-h-[60px] items-center gap-3 px-3.5 py-1.5" data-testid="person-row">
      <Initials text={initialsOf(meta, pub)} size={36} />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 text-[14px] font-semibold text-drift-text">
          <span className="truncate">{profileName(meta, pub)}</span>
          {/* a chave desambigua quem copia o nome de um amigo */}
          {withKey && <span className="shrink-0 font-normal text-drift-muted">&nbsp;{keyMark(pub)}</span>}
        </div>
        <div className="text-[12px] text-drift-muted">{timeAgoPt(toMs(at))}</div>
      </div>
      <UndoButton label={actionLabel} onClick={onUndo} />
    </li>
  )
}

function PinnedRow({ entry, onUnpin }: { entry: PinnedEntry; onUnpin: () => void }) {
  const [text, setText] = useState<string | null>(null)
  useEffect(() => {
    let cancelled = false
    void db
      .get<{ content: string }>(`SELECT content FROM posts WHERE id = ? LIMIT 1`, [entry.postId])
      .then((row) => {
        if (!cancelled) setText(firstTextOf(row?.content) || null)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [entry.postId])
  return (
    <li className="flex min-h-[60px] items-center gap-3 px-3.5 py-1.5">
      <Icon name="fixar" size={22} className="text-drift-text" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14px] font-semibold text-drift-text">
          {text ?? `Post ${entry.postId.slice(0, 8)}…`}
        </div>
        <div className="text-[12px] text-drift-muted">
          fixado {timeAgoPt(toMs(entry.pinnedAt))}
          {entry.cid ? ' · também no IPFS' : ''}
        </div>
      </div>
      <UndoButton label="Desafixar" onClick={onUnpin} />
    </li>
  )
}
