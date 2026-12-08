/**
 * Um comentário na Conversa (v3.1, 03a).
 *
 * Avatar com iniciais (ou a foto opt-in do perfil), nome · tempo, texto e
 * a linha de ações "Responder" (+ ocultar/mostrar respostas). Respostas
 * recuam 40 px. Comentário com aviso de conteúdo vira um selo "⚠ Spoiler ·
 * Mostrar"; comentário de alguém silenciado vira a linha "Comentário oculto
 * pela sua lista de silenciados · Ver"; moderado pela comunidade (score =
 * -999) idem (manifesto §17: o cliente esconde, não apaga).
 *
 * ARIA: `role="treeitem"`, `aria-level`, posinset/setsize.
 */

import { useState, useRef, useEffect, useCallback } from 'react'
import type { CommentNode } from '../../lib/thread-cursor'
import { applyContentFiltersComment } from '../../lib/feed'
import { usePrefsStore } from '../../lib/prefs'
import { useUserMetadata } from '../../lib/profiles'
import { timeAgo } from '../../lib/format'
import { Image } from '../UI/Image'
import { Icon } from '../Brand/Brand'
import { contentWarningLabel } from '../Create/ContentWarningChips'

export interface CommentCardProps {
  node: CommentNode
  /** Profundidade do nó na thread (0 = top-level). */
  depth: number
  /** Posição entre os irmãos (1-indexed). */
  posInSet: number
  /** Total de irmãos no nível atual. */
  setSize: number
  /** Quantidade de respostas diretas (filhos). */
  childCount: number
  /** ID do post raiz — só pra debug. */
  postId: string
  /** Chegou desde que a conversa abriu (ou desde o último "novos"). */
  isNew?: boolean
  /** Foco atual (aria-selected). */
  isFocused?: boolean
  /** `false` = respostas ocultas. Default `true`. */
  isExpanded?: boolean
  /** Ocultar/mostrar respostas. */
  onToggleExpand?: () => void
  /** "Responder" abre a folha com ESTE comentário como destino. */
  onTap?: () => void
}

/** Avatar só de origem segura (https/data:image), como o AuthorChip (§28). */
export function isSafeAvatarUrl(url: string): boolean {
  return /^https:\/\//i.test(url) || /^data:image\//i.test(url)
}

/** Nome visível: nome do perfil (opt-in) ou "anon…abc123". */
export function commentAuthorName(pub: string, alias?: string): string {
  const a = alias?.trim()
  if (a) return a
  if (pub.length <= 8) return `anon${pub}`
  return `anon…${pub.slice(-6)}`
}

/** Iniciais do avatar: "Carla Nunes" → "CN"; sem nome → 2 chars do pub. */
export function commentInitials(pub: string, alias?: string): string {
  const words = (alias ?? '').trim().split(/\s+/).filter(Boolean)
  if (words.length >= 2) return (words[0]![0]! + words[words.length - 1]![0]!).toUpperCase()
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase()
  return pub.slice(0, 2).toUpperCase()
}

/** Recuo das respostas: 40 px no 1º nível, +16 por nível até 88. */
export function commentIndentPx(depth: number): number {
  if (depth <= 0) return 0
  return Math.min(40 + (depth - 1) * 16, 88)
}

function Avatar({ pub, alias, picture, size }: { pub: string; alias?: string; picture?: string; size: number }) {
  const style = { width: size, height: size }
  if (picture && isSafeAvatarUrl(picture)) {
    return (
      <img
        src={picture}
        alt=""
        // §28: origem do avatar não colhe Referer; lazy em listas.
        referrerPolicy="no-referrer"
        loading="lazy"
        style={style}
        className="shrink-0 rounded-full object-cover ring-1 ring-inset ring-drift-line"
      />
    )
  }
  return (
    <span
      aria-hidden="true"
      style={{ ...style, fontSize: Math.round(size * 0.4) }}
      className="flex shrink-0 items-center justify-center rounded-full bg-drift-surf2 font-sans font-semibold text-drift-text ring-1 ring-inset ring-drift-line"
    >
      {commentInitials(pub, alias)}
    </span>
  )
}

export function CommentCard({
  node,
  depth,
  posInSet,
  setSize,
  childCount,
  postId,
  isNew = false,
  isFocused = false,
  isExpanded = true,
  onToggleExpand,
  onTap,
}: CommentCardProps) {
  // fix: CC-B2 — overrides separados pra moderação, aviso e desfoque.
  const [overrideMod, setOverrideMod] = useState(false)
  const [overrideCw, setOverrideCw] = useState(false)
  const [overrideBlur, setOverrideBlur] = useState(false)
  const isHidden = node.score <= -999 && !overrideMod

  // C.6.2 — mesmo filtro dos posts (block/mute > aviso > prefs). §7.
  const showNsfwDefault = usePrefsStore((s) => s.show_nsfw_default)
  const hideSpoilers = usePrefsStore((s) => s.hide_spoilers)
  const hideAds = usePrefsStore((s) => s.hide_ads)
  const cwHint = applyContentFiltersComment(
    { authorPub: node.author_pub, contentWarning: node.content_warning ?? null },
    {
      show_nsfw_default: showNsfwDefault,
      hide_spoilers: hideSpoilers,
      hide_ads: hideAds,
    } as Parameters<typeof applyContentFiltersComment>[1],
  )
  const cwHide = cwHint.hide && !overrideCw
  const cwBlur = cwHint.blur && !overrideBlur

  // Metadata opt-in do autor (§5.3): nome e foto, reativos ao kind 0.
  const authorMeta = useUserMetadata(node.author_pub)
  const authorAlias = authorMeta?.displayName ?? authorMeta?.name ?? undefined
  const authorPicture = authorMeta?.picture ?? undefined
  const name = commentAuthorName(node.author_pub, authorAlias)

  const ariaLabel = `comentário de ${name}, nível ${depth}, ${posInSet} de ${setSize}, ${childCount} ${childCount === 1 ? 'resposta' : 'respostas'}`
  // CC-T2: data-post-id só em DEV.
  const debugProps = import.meta.env.DEV ? { 'data-post-id': postId } : {}

  // "ver mais": mede se o line-clamp está cortando.
  const [expanded, setExpanded] = useState(false)
  const [isTruncated, setIsTruncated] = useState(false)
  const textRef = useRef<HTMLParagraphElement>(null)
  const checkTruncation = useCallback(() => {
    const el = textRef.current
    if (!el) return
    setIsTruncated(el.scrollHeight > el.clientHeight + 1)
  }, [])
  useEffect(() => {
    if (expanded || typeof ResizeObserver === 'undefined') return
    checkTruncation()
    const ro = new ResizeObserver(checkTruncation)
    if (textRef.current) ro.observe(textRef.current)
    return () => ro.disconnect()
  }, [expanded, checkTruncation, node.content])

  const indent = commentIndentPx(depth)

  // Oculto por moderação ou por silenciados: uma linha só, com "Ver".
  const hiddenLine = isHidden
    ? { text: 'Comentário oculto pela moderação da comunidade', reveal: () => setOverrideMod(true) }
    : cwHide && cwHint.modReason
      ? { text: 'Comentário oculto pela sua lista de silenciados', reveal: () => setOverrideCw(true) }
      : null

  if (hiddenLine) {
    return (
      <article
        role="treeitem"
        aria-level={depth + 1}
        aria-posinset={posInSet}
        aria-setsize={setSize}
        aria-label={hiddenLine.text}
        tabIndex={0}
        {...debugProps}
        style={{ paddingLeft: 16 + indent }}
        className={`flex items-center gap-2.5 py-1 pr-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-drift-text ${
          depth === 0 ? 'border-t border-drift-line' : ''
        }`}
      >
        <span className="text-drift-muted">
          <Icon name="olho" size={18} />
        </span>
        <span className="flex-1 font-sans text-[13px] text-drift-muted">{hiddenLine.text}</span>
        <button
          type="button"
          onClick={hiddenLine.reveal}
          className="min-h-11 px-1 font-sans text-[13px] font-bold text-drift-text focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text"
        >
          Ver
        </button>
      </article>
    )
  }

  return (
    <article
      role="treeitem"
      aria-level={depth + 1}
      aria-posinset={posInSet}
      aria-setsize={setSize}
      aria-label={ariaLabel}
      aria-expanded={childCount > 0 ? isExpanded : undefined}
      aria-selected={isFocused || undefined}
      tabIndex={0}
      data-new={isNew ? 'true' : undefined}
      {...debugProps}
      style={{ paddingLeft: 16 + indent }}
      className={`flex gap-2.5 py-3 pr-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-drift-text ${
        depth === 0 ? 'border-t border-drift-line' : ''
      } ${isFocused ? 'bg-drift-surf2/60' : ''}`}
    >
      <Avatar pub={node.author_pub} alias={authorAlias} picture={authorPicture} size={depth === 0 ? 32 : 26} />
      <div className="min-w-0 flex-1">
        <div className="font-sans text-[14px] font-semibold text-drift-text">
          {name}{' '}
          <span className="text-[12px] font-normal text-drift-muted">· {timeAgo(node.created_at)}</span>
          {isNew && <span className="sr-only"> (novo)</span>}
        </div>

        {cwHide ? (
          // Aviso do autor (§27): selo com "Mostrar".
          <button
            type="button"
            onClick={() => setOverrideCw(true)}
            className="mt-1 flex min-h-11 items-center focus:outline-none"
            aria-label={`aviso de conteúdo: ${contentWarningLabel(cwHint.reason ?? 'oculto')}. Mostrar`}
          >
            <span className="inline-flex items-center gap-2 rounded-[10px] bg-drift-surf2 px-2.5 py-2 font-sans text-[13px] text-drift-body">
              <span className="text-drift-warning">
                <Icon name="aviso" size={16} />
              </span>
              {contentWarningLabel(cwHint.reason ?? 'oculto')} · <b className="text-drift-text">Mostrar</b>
            </span>
          </button>
        ) : (
          <div className={onTap ? 'cursor-pointer' : undefined} onClick={onTap}>
            {node.meta && (
              <div
                className={cwBlur ? 'relative mt-2 cursor-pointer' : 'relative mt-2'}
                onClick={
                  cwBlur
                    ? (e) => {
                        e.stopPropagation()
                        setOverrideBlur(true)
                      }
                    : undefined
                }
              >
                <Image
                  src={node.meta.url ?? ''}
                  meta={node.meta}
                  alt={node.meta.alt ?? ''}
                  className={`max-h-[30vh] w-full rounded-xl object-contain ${cwBlur ? 'blur-xl' : ''}`}
                  aspect="auto"
                  fit="contain"
                />
                {cwBlur && (
                  <span
                    className="pointer-events-none absolute inset-0 flex items-center justify-center font-sans text-[13px] font-semibold text-white"
                    aria-hidden="true"
                  >
                    {contentWarningLabel(cwHint.reason ?? '')} · toque para ver
                  </span>
                )}
              </div>
            )}
            <p
              ref={textRef}
              className={`${expanded ? '' : 'line-clamp-6'} mt-0.5 whitespace-pre-wrap break-words font-sans text-[14px] leading-[1.45] text-drift-body ${
                cwBlur ? 'blur-sm' : ''
              }`}
              onClick={
                cwBlur
                  ? (e) => {
                      e.stopPropagation()
                      setOverrideBlur(true)
                    }
                  : undefined
              }
            >
              {node.content}
            </p>
            {(isTruncated || expanded) && !cwBlur && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  setExpanded((v) => !v)
                }}
                className="min-h-11 font-sans text-[13px] font-semibold text-drift-text focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text"
                aria-label={expanded ? 'ver menos do comentário' : 'ver mais do comentário'}
              >
                {expanded ? 'Ver menos' : 'Ver mais'}
              </button>
            )}
          </div>
        )}

        {/* Ações: Responder · ocultar/mostrar respostas. */}
        <div className="-mb-2.5 -ml-2 mt-0.5 flex gap-1 font-sans text-[13px] font-semibold text-drift-muted">
          {onTap && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onTap()
              }}
              className="min-h-11 px-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text"
              aria-label={`responder a ${name}`}
            >
              Responder
            </button>
          )}
          {childCount > 0 && onToggleExpand && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onToggleExpand()
              }}
              className="min-h-11 px-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text"
              aria-label={
                isExpanded
                  ? `ocultar ${childCount} ${childCount === 1 ? 'resposta' : 'respostas'}`
                  : `mostrar ${childCount} ${childCount === 1 ? 'resposta' : 'respostas'}`
              }
            >
              {isExpanded ? 'Ocultar' : 'Mostrar'} <span className="font-mono font-medium">{childCount}</span>{' '}
              {childCount === 1 ? 'resposta' : 'respostas'}
            </button>
          )}
        </div>
      </div>
    </article>
  )
}
