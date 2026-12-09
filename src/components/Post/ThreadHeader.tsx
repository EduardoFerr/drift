/**
 * Topo da Conversa (v3.1, 03a): resumo do post (miniatura + texto ·
 * autora) e o aviso "1 comentário novo".
 *
 * O título "Conversa" e o voltar vêm do FullPageCard (ThreadView). O
 * aviso só existe com comentário novo guardado; tocar nele mostra os
 * novos sem tirar o leitor de onde está (ThreadView segura a posição).
 */

import type { Post } from '../../types/drift'
import { splitTitleBody, synthesizeTag } from './SubpostLayout'
import { Image } from '../UI/Image'
import { newCommentsLabel } from './thread-hold'

export interface ThreadHeaderProps {
  /** Post da conversa. Sem ele, o resumo não aparece. */
  post?: Post
  /** Total de comentários (visíveis + guardados). */
  total: number
  /** Comentários novos guardados atrás do aviso. */
  newCount: number
  /** Mostra os novos (sem pular a leitura). */
  onShowNew: () => void
}

/**
 * Título legível do post (determinístico, §7): título do primeiro subpost,
 * senão a tag sintetizada. Truncado em `maxLen` com elipse.
 */
export function deriveHeaderTitle(post: Post, maxLen = 40): string {
  const firstText = post.subposts[0]?.text ?? null
  const { title } = splitTitleBody(firstText)
  const candidate = title || synthesizeTag(post)
  if (candidate.length <= maxLen) return candidate
  return `${candidate.slice(0, maxLen - 1).trimEnd()}…`
}

/** Texto do resumo: primeiro texto do post (ou o título derivado). */
export function summaryText(post: Post): string {
  const t = post.subposts.find((s) => s.text && s.text.trim())?.text?.trim()
  return t || deriveHeaderTitle(post)
}

function authorName(post: Post): string {
  const a = post.authorAlias?.trim()
  if (a) return a
  const p = post.authorPub
  return p.length > 8 ? `anon…${p.slice(-6)}` : p
}

export function ThreadHeader({ post, total, newCount, onShowNew }: ThreadHeaderProps) {
  const thumb = post?.subposts.find((s) => s.imageUrl)?.imageUrl ?? null
  return (
    <div className="shrink-0">
      {post && (
        <div className="mx-4 mb-1.5 flex items-center gap-2.5 rounded-xl bg-drift-surface px-3 py-2.5 ring-1 ring-inset ring-drift-line">
          {thumb && (
            <span className="relative h-10 w-10 shrink-0 overflow-hidden rounded-lg">
              <Image src={thumb} alt="" className="absolute inset-0 h-full w-full object-cover" aspect="auto" fit="cover" />
            </span>
          )}
          <p className="line-clamp-2 min-w-0 flex-1 font-sans text-[13px] font-medium leading-[1.35] text-drift-body">
            {summaryText(post)} <span className="text-drift-muted">· {authorName(post)}</span>
          </p>
          {total > 0 && (
            <span
              className="shrink-0 font-mono text-[13px] font-medium text-drift-muted"
              aria-label={`${total} ${total === 1 ? 'comentário' : 'comentários'}`}
            >
              {total}
            </span>
          )}
        </div>
      )}
      {/* aria-live: leitor de tela ouve quando chega comentário novo. */}
      <div aria-live="polite" aria-atomic="true" className="flex justify-center">
        {newCount > 0 && (
          <button
            type="button"
            onClick={onShowNew}
            data-new-comments="true"
            className="group my-1 flex min-h-11 items-center rounded-full focus:outline-none"
          >
            <span className="inline-flex min-h-9 items-center rounded-full bg-drift-text px-3.5 font-sans text-[13px] font-semibold text-drift-bg ring-drift-text ring-offset-2 ring-offset-drift-bg group-focus-visible:ring-2">
              {newCommentsLabel(newCount)}
            </span>
          </button>
        )}
      </div>
    </div>
  )
}
