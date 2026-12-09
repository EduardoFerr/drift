/**
 * Conversa (v3.1, 03a/03b) — tela própria sobre o post.
 *
 * FullPageCard "Conversa" (voltar à esquerda, foco preso e devolvido ao
 * botão que abriu), resumo do post no topo, aviso "1 comentário novo",
 * lista de comentários e campo "Comentar…" fixo embaixo.
 *
 * Comentários de outras pessoas que chegam ao vivo ficam guardados atrás do
 * aviso (thread-hold.ts); tocar mostra os novos e a lista segura a posição
 * de leitura (âncora no primeiro comentário visível).
 *
 * Preservado: lista única (list-mode), ordem do buildThread (§22, sem
 * seletor de ordem), aviso de conteúdo por comentário (§27), sem recibo de
 * leitura (§28), lista virtualizada, snapshot do destino na resposta
 * (UX-3), Enter responde ao comentário em foco.
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useThread } from '../../hooks/useThread'
import type { CommentNode, ThreadCursor, ThreadIndex } from '../../lib/thread-cursor'
import { flattenForList } from '../../lib/thread-list'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useIdentitiesStore } from '../../lib/identities'
import { CommentCard } from './CommentCard'
import { ThreadHeader } from './ThreadHeader'
import { ReplySheet } from './ReplySheet'
import { holdBackNew, countComments } from './thread-hold'
import { DriftSkeleton } from '../UI/DriftSkeleton'
import { FullPageCard } from '../UI/FullPageCard'
import { Icon } from '../Brand/Brand'
import type { Post } from '../../types/drift'

export interface ThreadViewProps {
  postId: string
  /** Author do post root (P tag NIP-22). Repassa pra ReplySheet. */
  postAuthorPub: string
  /** Post root completo (resumo no topo). Opcional pra retrocompat. */
  post?: Post
  onClose: () => void
}

/**
 * Nova posição de rolagem que mantém o comentário-âncora no mesmo lugar
 * da tela depois que a lista muda. Puro, para testes.
 */
export function anchoredScrollTop(anchorOldStart: number, oldScrollTop: number, anchorNewStart: number): number {
  return Math.max(0, anchorNewStart + (oldScrollTop - anchorOldStart))
}

export function ThreadView({ postId, postAuthorPub, post, onClose }: ThreadViewProps) {
  const { forest, index, loading } = useThread(postId)

  // Comentários do próprio leitor nunca ficam guardados.
  const identities = useIdentitiesStore((s) => s.list)
  const mine = useMemo(() => new Set(identities.map((i) => i.npub)), [identities])
  // Base do "novo": quando a conversa abriu (ou o último "ver novos").
  const [since, setSince] = useState(() => Math.floor(Date.now() / 1000))
  const held = useMemo(() => holdBackNew(forest, since, mine), [forest, since, mine])
  const total = useMemo(() => countComments(forest), [forest])

  // Respostas colapsadas (efêmero por sessão).
  const [collapsedSet, setCollapsedSet] = useState<Set<string>>(() => new Set())
  const [focusedId, setFocusedId] = useState<string | null>(null)
  function toggleCollapsed(id: string): void {
    setCollapsedSet((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  // Cursor: começa no primeiro root quando a árvore chega.
  const [cursor, setCursor] = useState<ThreadCursor | null>(null)
  useEffect(() => {
    if (cursor === null && index.roots.length > 0) {
      setCursor({ path: [index.roots[0]!] })
    }
  }, [index.roots, cursor])

  // Se o cursor aponta pra nó que sumiu (race §5.5), trunca pro último válido.
  useEffect(() => {
    if (!cursor) return
    let lastValidIdx = -1
    for (let i = 0; i < cursor.path.length; i++) {
      if (index.byId.has(cursor.path[i]!)) lastValidIdx = i
    }
    if (lastValidIdx === cursor.path.length - 1) return
    if (lastValidIdx < 0) {
      // root sumiu — sai da conversa (comportamento anterior preservado)
      onClose()
      return
    }
    setCursor({ path: cursor.path.slice(0, lastValidIdx + 1) })
  }, [cursor, index.byId, onClose])

  const [replyOpen, setReplyOpen] = useState(false)
  // 'cursor' → resposta ao comentário em foco; 'topLevel' → no post.
  const [replyMode, setReplyMode] = useState<'cursor' | 'topLevel'>('cursor')

  function openReplyToCursor() {
    setReplyMode('cursor')
    setReplyOpen(true)
  }
  function openReplyTopLevel() {
    setReplyMode('topLevel')
    setReplyOpen(true)
  }

  // Enter responde ao comentário em foco (Esc: FullPageCard / ReplySheet).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const tgt = e.target as HTMLElement | null
      if (tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA' || tgt.tagName === 'BUTTON')) return
      if (e.key === 'Enter' && !replyOpen && focusedId) {
        e.preventDefault()
        openReplyToCursor()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [replyOpen, focusedId])

  const isEmpty = held.forest.length === 0

  // Campo fixo embaixo (03a): imagem + "Comentar…" abrem a folha no post.
  const composer = (
    <div className="flex items-center gap-2.5 bg-drift-bg px-3 pb-[26px] pt-2.5">
      <button
        type="button"
        onClick={openReplyTopLevel}
        aria-label="comentar com imagem"
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-drift-text focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text"
      >
        <Icon name="imagem" size={22} />
      </button>
      <button
        type="button"
        onClick={openReplyTopLevel}
        data-thread-composer="true"
        className="flex min-h-11 flex-1 items-center rounded-full bg-drift-surface px-4 text-left font-sans text-[15px] text-drift-muted ring-[1.5px] ring-inset ring-drift-line focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text"
      >
        Comentar…
      </button>
    </div>
  )

  // Destino da resposta (UX-9): topLevel → post; cursor → comentário atual.
  const currentNodeId = cursor?.path.at(-1) ?? null
  const currentNodeForReply = currentNodeId ? index.byId.get(currentNodeId) : null
  const useTopLevel = replyMode === 'topLevel' || !currentNodeForReply
  const replyTo = useTopLevel ? postId : currentNodeId!
  const replyToKind = useTopLevel ? 9078 : 1111
  const replyToAuthorPub = useTopLevel ? postAuthorPub : currentNodeForReply.author_pub

  return (
    <FullPageCard
      onClose={onClose}
      title="Conversa"
      ariaLabel="Conversa"
      footer={composer}
      // Com a folha de resposta aberta, Esc fecha só a folha.
      escDismissible={!replyOpen}
    >
      <div className="flex h-full flex-col">
        <ThreadHeader post={post} total={total} newCount={held.held} onShowNew={() => setSince(Math.floor(Date.now() / 1000))} />

        <div className="relative min-h-0 flex-1">
          {!loading && isEmpty && <EmptyState onReply={openReplyTopLevel} />}
          {loading && isEmpty && <LoadingState />}
          {!isEmpty && (
            <ListModeBody
              forest={held.forest}
              index={index}
              postId={postId}
              collapsedSet={collapsedSet}
              onToggleCollapsed={toggleCollapsed}
              focusedId={focusedId}
              onFocus={(id) => setFocusedId(id)}
              onTapReply={(id) => {
                setFocusedId(id)
                setReplyMode('cursor')
                setCursor({ path: [id] })
                setReplyOpen(true)
              }}
              openedAt={since}
            />
          )}
        </div>
      </div>

      <ReplySheet
        postId={postId}
        postAuthorPub={postAuthorPub}
        replyTo={replyTo}
        replyToKind={replyToKind}
        replyToAuthorPub={replyToAuthorPub}
        open={replyOpen}
        onClose={() => {
          setReplyOpen(false)
          setReplyMode('cursor')
        }}
      />
    </FullPageCard>
  )
}

// ─── Lista ───────────────────────────────────────────────────────────

interface ListModeBodyProps {
  forest: CommentNode[]
  index: ThreadIndex
  postId: string
  collapsedSet: Set<string>
  onToggleCollapsed: (id: string) => void
  focusedId: string | null
  onFocus: (id: string) => void
  onTapReply: (id: string) => void
  openedAt: number
}

/**
 * Lista virtualizada (@tanstack/react-virtual). Guarda o primeiro
 * comentário visível como âncora: quando a lista muda (ex.: "ver novos"),
 * a rolagem é ajustada para ele ficar no mesmo lugar da tela.
 */
function ListModeBody({
  forest,
  postId,
  collapsedSet,
  onToggleCollapsed,
  focusedId,
  onFocus,
  onTapReply,
  openedAt,
}: ListModeBodyProps) {
  const flat = useMemo(() => flattenForList(forest, collapsedSet), [forest, collapsedSet])

  const parentRef = useRef<HTMLDivElement | null>(null)
  const virtualizer = useVirtualizer({
    count: flat.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 88,
    overscan: 5,
    getItemKey: (i) => flat[i]?.node.id ?? i,
  })

  // Âncora de leitura: id do primeiro item visível + rolagem no momento.
  const anchorRef = useRef<{ id: string; start: number; scrollTop: number } | null>(null)
  function captureAnchor() {
    const el = parentRef.current
    if (!el) return
    const top = el.scrollTop
    if (top <= 0) {
      anchorRef.current = null
      return
    }
    const first = virtualizer.getVirtualItems().find((v) => v.end > top)
    const id = first ? flat[first.index]?.node.id : undefined
    anchorRef.current = first && id ? { id, start: first.start, scrollTop: top } : null
  }
  useLayoutEffect(() => {
    const a = anchorRef.current
    const el = parentRef.current
    if (!a || !el) return
    const idx = flat.findIndex((f) => f.node.id === a.id)
    if (idx < 0) return
    const off = virtualizer.getOffsetForIndex(idx, 'start')
    if (!off) return
    const next = anchoredScrollTop(a.start, a.scrollTop, off[0])
    if (Math.abs(next - el.scrollTop) > 1) virtualizer.scrollToOffset(next)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flat])

  return (
    <div
      ref={parentRef}
      role="tree"
      aria-label="comentários"
      onScroll={captureAnchor}
      className="h-full w-full overflow-y-auto pb-4"
    >
      <div style={{ height: `${virtualizer.getTotalSize()}px`, width: '100%', position: 'relative' }}>
        {virtualizer.getVirtualItems().map((virtualRow) => {
          const entry = flat[virtualRow.index]
          if (!entry) return null
          return (
            <div
              key={entry.node.id}
              data-index={virtualRow.index}
              data-comment-id={entry.node.id}
              ref={virtualizer.measureElement}
              onFocus={() => onFocus(entry.node.id)}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                transform: `translateY(${virtualRow.start}px)`,
              }}
            >
              <CommentCard
                node={entry.node}
                depth={entry.depth}
                posInSet={entry.posInSet}
                setSize={entry.setSize}
                childCount={entry.childCount}
                postId={postId}
                isNew={entry.node.created_at >= openedAt}
                isFocused={focusedId === entry.node.id}
                isExpanded={!collapsedSet.has(entry.node.id)}
                onToggleExpand={entry.childCount > 0 ? () => onToggleCollapsed(entry.node.id) : undefined}
                onTap={() => onTapReply(entry.node.id)}
              />
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** Sem comentários: estado vazio, sem aviso de novos. */
export function EmptyState({ onReply }: { onReply: () => void }) {
  return (
    <div
      className="flex h-full flex-col items-center justify-center gap-2 px-8 text-center"
      role="status"
      data-thread-empty="true"
    >
      <span className="text-drift-muted">
        <Icon name="conversa" size={34} />
      </span>
      <p className="tracking-head mt-2 font-display text-[20px] font-semibold text-drift-text">
        Ninguém comentou ainda.
      </p>
      <p className="font-sans text-[14px] leading-[1.5] text-drift-body">Comece a conversa.</p>
      <button
        type="button"
        onClick={onReply}
        className="mt-2 flex min-h-12 items-center justify-center rounded-[14px] bg-drift-surface px-4 font-sans text-[15px] font-semibold text-drift-text ring-[1.5px] ring-inset ring-drift-line focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text"
      >
        Comentar
      </button>
    </div>
  )
}

function LoadingState() {
  return (
    <div className="flex h-full flex-col gap-3 px-4 py-6">
      <DriftSkeleton variant="card" count={3} />
      <span className="sr-only">carregando comentários</span>
    </div>
  )
}
