/**
 * ReplySheet — folha "Responder" (v3.1, 03b). Publica kind 1111 (NIP-22).
 *
 * "Respondendo a Carla" + Cancelar; texto; avisos de conteúdo (os mesmos
 * do post); rodapé com imagem, contador e "Responder". Esc cancela;
 * ⌘/Ctrl+Enter publica. A folha (SlideUpOverlay) prende o foco e o
 * devolve a quem abriu.
 *
 * Publish flow:
 *  1. User digita → "Responder"
 *  2. Desabilita e mostra "Enviando…"
 *  3. `protocol.commentOnPost({...})`
 *  4. Sucesso: limpa, `onPublished?()`, `onClose()`
 *  5. Erro: mostra o erro e deixa tentar de novo (não fecha)
 *
 * Cliente NÃO escreve em SQLite: o evento volta pelo subscribe e
 * onNostrEvent persiste (invariante #1).
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { SlideUpOverlay } from '../UI/SlideUpOverlay'
import * as nip19 from 'nostr-tools/nip19'
import {
  commentOnPost,
  COMMENT_MAX_CHARS,
  COMMENT_IMAGE_ONLY_PLACEHOLDER,
} from '../../lib/protocol'
import { uploadBlob, BlobError } from '../../lib/blobs'
import { UploadError } from '../../lib/upload'
import type { BlobMeta } from '../../lib/nip94'
import { useUserMetadata } from '../../lib/profiles'
import type { ContentWarning } from '../../types/drift'
import { Image } from '../UI/Image'
import { Icon } from '../Brand/Brand'
import { ContentWarningChips } from '../Create/ContentWarningChips'

// ─── Helper puro (testável) ───────────────────────────────────────────

export interface ValidateCommentResult {
  ok: boolean
  /** Texto trimado pronto pra publish (só presente quando ok=true). */
  trimmed?: string
  /** Razão pra ok=false. Strings estáveis pra UI lookup. */
  reason?: 'empty' | 'whitespace' | 'too-long'
}

/**
 * Valida content de comment ANTES de chamar commentOnPost. Função pura
 * pra ser testável sem montar React + protocol mock.
 *
 *  - empty       → string vazia
 *  - whitespace  → só whitespace (após trim fica vazio)
 *  - too-long    → trimmed > COMMENT_MAX_CHARS
 *
 * Trim é aplicado: comentário "  oi  " vira "oi". Cap aplica em
 * cima do trim (consistente com `commentOnPost` que rejeita > cap).
 */
export function validateCommentText(raw: string): ValidateCommentResult {
  if (typeof raw !== 'string' || raw.length === 0) {
    return { ok: false, reason: 'empty' }
  }
  const trimmed = raw.trim()
  if (trimmed.length === 0) return { ok: false, reason: 'whitespace' }
  if (trimmed.length > COMMENT_MAX_CHARS) return { ok: false, reason: 'too-long' }
  return { ok: true, trimmed }
}

// ─── UX-3 helper (testável) ──────────────────────────────────────────

/**
 * Snapshot do destinatário do reply. Capturado ao **abrir** a sheet
 * (open false→true) e mantido até o **fechamento**, mesmo que o cursor
 * pai mude live (ex: comment moderado → cursor truncate; navegação
 * acidental do user). UX-3 (Robin audit 2026-05-08).
 */
export interface ReplyTargetSnapshot {
  replyTo: string
  replyToKind: number
  replyToAuthorPub: string
}

/**
 * Resolve qual target o `commentOnPost` vai usar.
 *
 * Regra (UX-3): se o snapshot existe (sheet está aberta com captura),
 * usa o snapshot. Senão (sheet fechada / nunca abriu / falha defensiva)
 * cai pros props live.
 *
 * Pura, sem React, sem effects. Test cobre o invariante: snapshot
 * vence sobre live mesmo quando os 3 campos divergem completamente.
 */
export function resolveReplyTarget(
  snapshot: ReplyTargetSnapshot | null,
  live: ReplyTargetSnapshot,
): ReplyTargetSnapshot {
  return snapshot ?? live
}


// ─── Component ────────────────────────────────────────────────────────

export interface ReplySheetProps {
  /** Post root (kind 9078) — passa pra commentOnPost.postId */
  postId: string
  /** Author do post root (P tag NIP-22). */
  postAuthorPub: string
  /** Direct parent (= postId se top-level reply, = comment.id se aninhado) */
  replyTo: string
  /** Kind do parent direto: 9078 (post) ou 1111 (comment). */
  replyToKind: number
  /** Author do parent direto (p tag NIP-22). */
  replyToAuthorPub: string
  /** Aberto/fechado (state local em ThreadView). */
  open: boolean
  onClose: () => void
  /** Callback após publish bem-sucedido. */
  onPublished?: () => void
}

function shortNpub(pubHex: string): string {
  try {
    const npub = nip19.npubEncode(pubHex)
    return `${npub.slice(0, 12)}…${npub.slice(-5)}`
  } catch {
    return pubHex.slice(0, 8) + '…' + pubHex.slice(-4)
  }
}

/** Primeiro nome do perfil (opt-in) ou npub curto: "Respondendo a Carla". */
export function replyTargetName(pubHex: string, displayName?: string | null): string {
  const first = displayName?.trim().split(/\s+/)[0]
  return first || shortNpub(pubHex)
}

const HEADER_ID = 'drift-reply-sheet-header'

export function ReplySheet(props: ReplySheetProps) {
  // open=false → não monta a folha (AnimatePresence do caller cobre saída).
  if (!props.open) return null
  return <ReplySheetOpen {...props} />
}

function ReplySheetOpen({
  postId,
  postAuthorPub,
  replyTo,
  replyToKind,
  replyToAuthorPub,
  onClose,
  onPublished,
}: ReplySheetProps) {
  const [text, setText] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // C.6.2 — aviso de conteúdo escolhido pelo autor (manifesto §27).
  const [contentWarning, setContentWarning] = useState<ContentWarning | null>(null)
  // C.6.3 — 1 imagem por comentário.
  const [blobMeta, setBlobMeta] = useState<BlobMeta | null>(null)
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState<string | null>(null)
  // RS-P3 — descrição da imagem (alt NIP-94).
  const [imageAlt, setImageAlt] = useState('')

  // UX-3 (Robin audit 2026-05-08) — snapshot do destinatário capturado ao
  // abrir (este componente monta ao abrir). Mudanças do cursor pai durante
  // a digitação não trocam o destinatário em silêncio.
  const [targetSnapshot] = useState<ReplyTargetSnapshot>(() => ({
    replyTo,
    replyToKind,
    replyToAuthorPub,
  }))
  const target = resolveReplyTarget(targetSnapshot, { replyTo, replyToKind, replyToAuthorPub })
  const targetMeta = useUserMetadata(target.replyToAuthorPub)
  const targetName = replyTargetName(target.replyToAuthorPub, targetMeta?.displayName ?? targetMeta?.name)

  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)
  // fix: RS-B2 — ignora upload que termina depois de fechar.
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // Foco no texto ao abrir (a folha devolve o foco a quem abriu ao fechar).
  useEffect(() => {
    const id = requestAnimationFrame(() => textareaRef.current?.focus())
    return () => cancelAnimationFrame(id)
  }, [])

  const handleFile = useCallback(async (file: File) => {
    setUploading(true)
    setUploadError(null)
    try {
      const meta = await uploadBlob(file)
      if (!mountedRef.current) return
      setBlobMeta(meta)
    } catch (err) {
      if (!mountedRef.current) return
      const msg =
        err instanceof UploadError || err instanceof BlobError
          ? `A imagem não subiu: ${err.message}`
          : err instanceof Error
            ? err.message
            : String(err)
      setUploadError(msg)
      setBlobMeta(null)
    } finally {
      if (mountedRef.current) setUploading(false)
    }
  }, [])

  const clearImage = useCallback(() => {
    setBlobMeta(null)
    setUploadError(null)
    setImageAlt('')
  }, [])

  const doPublish = useCallback(async () => {
    if (pending || uploading) return
    // Resposta só com imagem: texto vazio + blob usa o placeholder.
    const validated = validateCommentText(text)
    let publishText = ''
    if (validated.ok) {
      publishText = validated.trimmed!
    } else if (blobMeta && (validated.reason === 'empty' || validated.reason === 'whitespace')) {
      publishText = COMMENT_IMAGE_ONLY_PLACEHOLDER
    } else {
      if (validated.reason === 'empty' || validated.reason === 'whitespace') {
        setError('Escreva algo antes de responder.')
      } else if (validated.reason === 'too-long') {
        setError(`Máximo de ${COMMENT_MAX_CHARS} caracteres.`)
      }
      return
    }
    setPending(true)
    setError(null)
    try {
      const finalImeta = blobMeta
        ? { ...blobMeta, ...(imageAlt.trim() ? { alt: imageAlt.trim() } : {}) }
        : null
      await commentOnPost({
        postId,
        postAuthorPub,
        replyTo: target.replyTo,
        replyToKind: String(target.replyToKind),
        replyToAuthorPub: target.replyToAuthorPub,
        text: publishText,
        contentWarning: contentWarning ?? undefined,
        imetas: finalImeta ? [finalImeta] : undefined,
      })
      setText('')
      setContentWarning(null)
      setBlobMeta(null)
      setImageAlt('')
      onPublished?.()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao enviar a resposta.')
    } finally {
      if (mountedRef.current) setPending(false)
    }
  }, [pending, uploading, text, blobMeta, imageAlt, postId, postAuthorPub, target.replyTo, target.replyToKind, target.replyToAuthorPub, contentWarning, onPublished, onClose])

  // Esc fecha só a folha (não a Conversa); ⌘/Ctrl+Enter publica.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.stopPropagation()
        if (pending) return
        e.preventDefault()
        onClose()
      } else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault()
        void doPublish()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [pending, onClose, doPublish])

  const charCount = text.trim().length
  const overLimit = charCount > COMMENT_MAX_CHARS
  const canPublish = !pending && !uploading && !overLimit && (charCount > 0 || !!blobMeta)

  return (
    <SlideUpOverlay
      onClose={onClose}
      labelledBy={HEADER_ID}
      maxWidth="md"
      padded={false}
      // Publicando: não fecha por toque fora nem arrasto.
      backdropDismissible={!pending}
      variant="bottom-sheet"
      dragToDismiss
      dragHandleVisible
    >
      <div className="flex max-h-[85dvh] w-full flex-col overflow-hidden">
        <header className="flex items-center justify-between gap-3 px-4 pt-1">
          <h2 id={HEADER_ID} className="min-w-0 truncate font-sans text-[13px] font-medium text-drift-muted">
            Respondendo a <b className="font-semibold text-drift-text">{targetName}</b>
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={pending}
            aria-keyshortcuts="Escape"
            className="-mr-2 min-h-11 shrink-0 px-2 font-sans text-[14px] font-semibold text-drift-text focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text disabled:opacity-40"
          >
            Cancelar
          </button>
        </header>

        <div className="flex flex-1 flex-col gap-2 overflow-y-auto px-4 pb-1">
          <textarea
            ref={textareaRef}
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              if (error) setError(null)
            }}
            disabled={pending}
            placeholder="Sua resposta…"
            rows={4}
            aria-label="texto da resposta"
            aria-invalid={overLimit || !!error}
            className="mt-2 min-h-[110px] w-full resize-none bg-transparent font-sans text-[17px] leading-[1.45] text-drift-text placeholder:text-drift-muted focus:outline-none disabled:opacity-60"
          />

          {blobMeta && (
            <div className="flex items-center gap-2.5">
              <span className="relative h-[60px] w-[60px] shrink-0 overflow-hidden rounded-[10px]">
                <Image
                  src={blobMeta.url ?? ''}
                  meta={blobMeta}
                  alt={imageAlt}
                  className="absolute inset-0 h-full w-full object-cover"
                  aspect="auto"
                  fit="cover"
                />
                <button
                  type="button"
                  onClick={clearImage}
                  disabled={pending}
                  aria-label="tirar imagem"
                  className="absolute right-0 top-0 flex h-11 w-11 items-start justify-end p-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text"
                >
                  <span className="flex h-[22px] w-[22px] items-center justify-center rounded-full bg-black/55 text-white">
                    <Icon name="fechar" size={14} strokeWidth={2.5} />
                  </span>
                </button>
              </span>
              <input
                type="text"
                value={imageAlt}
                onChange={(e) => setImageAlt(e.target.value)}
                disabled={pending}
                maxLength={280}
                placeholder="Descrição da imagem, para quem não vê"
                aria-label="descrição da imagem para acessibilidade"
                className="min-h-11 flex-1 rounded-[10px] bg-transparent px-2.5 py-2 font-sans text-[13px] text-drift-text ring-[1.5px] ring-inset ring-drift-line placeholder:text-drift-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text"
              />
            </div>
          )}
          {uploading && (
            <p role="status" className="font-sans text-[13px] text-drift-muted">
              Enviando imagem…
            </p>
          )}
          {uploadError && (
            <p role="alert" className="font-sans text-[13px] text-drift-warning">
              {uploadError}
            </p>
          )}

          {/* C.6.2 — avisos de conteúdo (manifesto §27), os mesmos do post. */}
          <ContentWarningChips
            value={contentWarning}
            onChange={setContentWarning}
            disabled={pending}
            label="Aviso de conteúdo da resposta"
            showLabel={false}
          />

          {error && (
            <p role="alert" className="font-sans text-[13px] leading-[1.45] text-drift-danger">
              {error}
            </p>
          )}
        </div>

        <footer className="flex items-center gap-3 px-4 pb-[26px] pt-3">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={pending || uploading}
            aria-label="adicionar imagem à resposta"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-drift-text focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text disabled:opacity-40"
          >
            <Icon name="imagem" size={22} />
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            tabIndex={-1}
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void handleFile(file)
              e.target.value = ''
            }}
          />
          <span
            className={`flex-1 font-mono text-[13px] font-medium ${overLimit ? 'text-drift-warning' : 'text-drift-muted'}`}
            aria-live={overLimit ? 'assertive' : 'off'}
            aria-label={`${charCount} de ${COMMENT_MAX_CHARS} caracteres`}
          >
            {charCount} / {COMMENT_MAX_CHARS}
          </span>
          <button
            type="button"
            onClick={() => void doPublish()}
            disabled={!canPublish}
            aria-keyshortcuts="Meta+Enter Control+Enter"
            title="Responder (⌘/Ctrl + Enter)"
            className="flex min-h-12 min-w-[130px] items-center justify-center rounded-[14px] bg-drift-text px-3.5 font-sans text-[15px] font-semibold text-drift-bg focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text focus-visible:ring-offset-2 focus-visible:ring-offset-drift-surface disabled:bg-drift-surf2 disabled:text-drift-muted"
          >
            {pending ? 'Enviando…' : 'Responder'}
          </button>
        </footer>
      </div>
    </SlideUpOverlay>
  )
}
