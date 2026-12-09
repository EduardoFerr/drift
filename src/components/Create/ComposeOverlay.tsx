/**
 * ComposeOverlay — Novo drift (v3.1, telas 04a, 04b, 17c, 17g).
 *
 * Tela cheia com cabeçalho "Cancelar / Novo drift", pílulas no topo
 * (identidade "Ana ▾" quando há mais de uma, local "Sem local ▾"), as
 * partes empilhadas em cartões "Parte 1 de 2", "Adicionar parte" com o
 * contador "2 de 5 · seu peso", avisos de conteúdo em português e, no
 * rodapé, imagem / Prévia / Publicar (único botão cheio).
 *
 * Comportamento preservado (testes de conformidade travam):
 * - Layout de cada parte inferido no publish (`inferLayout`, §7).
 * - Local per-post (§28) e identidade per-post (§4) capturados de forma
 *   síncrona e passados explícitos ao `onPublish`.
 * - Confirmação dura quando outra identidade + local.
 * - Falha de publicação mantém o texto (QA-F1); o post assinado vai para a
 *   fila de reenvio no caller (App.tsx) e volta pelo eco.
 *
 * 17g: limite de 250 por parte (o campo para de aceitar em 250/250); a
 * imagem que não subiu fica num cartão com "Tentar de novo" / "Tirar
 * imagem" e NÃO bloqueia o texto, que pode ir para a fila sem ela.
 *
 * A casca é a mesma de FullPageCard (classe, animação e foco preso); o
 * cabeçalho é próprio porque o design põe "Cancelar" à esquerda.
 */

import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { m, useReducedMotion } from 'framer-motion'
import {
  type Subpost,
  type ContentWarning,
  type LocationGranularity,
} from '../../types/drift'
import { inferLayout } from '../../lib/layout-inference'
import { uploadBlob, BlobError } from '../../lib/blobs'
import { UploadError } from '../../lib/upload'
import type { BlobMeta } from '../../lib/nip94'
import { DRIFT_LIMITS } from '../../config/constants'
import { MOTION } from '../../lib/motion'
import { Image } from '../UI/Image'
import {
  FullPageCard,
  FULL_PAGE_CARD_CONTAINER_CLASS,
  fullPageCardMotionAnimate,
  fullPageCardMotionExit,
  fullPageCardMotionInitial,
} from '../UI/FullPageCard'
import { useFocusTrap } from '../UI/useFocusTrap'
import { Icon } from '../Brand/Brand'
import { SubpostLayout } from '../Post/SubpostLayout'
import { usePrefsStore, setPref } from '../../lib/prefs'
import { useIdentitiesStore } from '../../lib/identities'
import { dialog } from '../../lib/dialog'
import { GpsScopeButton } from './GpsScopeButton'
import { IdentityPickerButton } from './IdentityPickerButton'
import { ContentWarningChips } from './ContentWarningChips'

export interface ComposeOverlayProps {
  publishing: boolean
  capturingLocation?: boolean
  maxSubposts: number
  onClose: () => void
  onPublish: (input: {
    subposts: Subpost[]
    contentWarning: ContentWarning | null
    /** Metadados NIP-94 dos blobs uploaded (Track B.2). Ordem casa com
     *  a ordem dos subposts que têm imageUrl. Subposts sem imagem não
     *  contribuem entrada aqui. A descrição da imagem vai em `alt`. */
    imetas: BlobMeta[]
    /**
     * Escopo GPS escolhido per-post (manifesto §28). Pre-selecionado a
     * partir de `user_prefs.location_granularity` ("padrão pra novos
     * posts"); user pode trocar per-post pela pílula de local.
     */
    gpsScope: LocationGranularity
    /**
     * npub hex 64 da identidade que deve ASSINAR este post (manifesto §4
     * compartimentalização). Capturado SÍNCRONO no topo de `handlePublish`
     * (antes de qualquer await) e threaded como argumento explícito —
     * downstream (App.tsx → createPost) NUNCA re-lê o picker state.
     */
    signWithNpub: string
  }) => Promise<void> | void
}

interface DraftSubpost {
  id: string
  text: string
  imageUrl: string | null
  /** Arquivo escolhido. Fica guardado depois de uma falha, para "Tentar de novo". */
  imageFile: File | null
  /** Metadado NIP-94 do blob enviado (Track B.2). Vira tag `imeta`. */
  blobMeta: BlobMeta | null
  /** Descrição da imagem para quem não vê (vai em `alt` no imeta). */
  alt: string
  uploading: boolean
  uploadError: string | null
  /** Quantas vezes tentamos subir a imagem atual. */
  uploadAttempts: number
}

/**
 * Extrai host de URL com fallback seguro. Satoshi audit 2026-05-19:
 * usado pra exibir aviso de upload customizado — torna tampering
 * DETECTÁVEL antes do user publicar foto sensível.
 */
function safeHost(url: string | undefined): string | null {
  if (!url) return null
  try {
    return new URL(url).host
  } catch {
    return null
  }
}

function newDraft(text = ''): DraftSubpost {
  return {
    id: crypto.randomUUID(),
    text,
    imageUrl: null,
    imageFile: null,
    blobMeta: null,
    alt: '',
    uploading: false,
    uploadError: null,
    uploadAttempts: 0,
  }
}

function isDraftEmpty(d: DraftSubpost): boolean {
  return !d.text.trim() && !d.imageUrl
}

function draftToSubpost(d: DraftSubpost, order: number): Subpost {
  const text = d.text.trim() || null
  const type: Subpost['type'] = d.imageUrl
    ? text
      ? 'text+image'
      : 'image'
    : 'text'
  // V9.1: layout inferido automaticamente. Determinístico (§7).
  const layout = inferLayout(d.text, d.imageUrl, d.blobMeta)
  return {
    id: d.id,
    type,
    text,
    imageUrl: d.imageUrl,
    order,
    layout,
  }
}

/** imeta da parte com a descrição do usuário em `alt` (NIP-94). */
export function imetaWithAlt(meta: BlobMeta, alt: string): BlobMeta {
  const a = alt.trim()
  return a ? { ...meta, alt: a } : meta
}

/** Texto do contador de partes: "2 de 5 · seu peso". */
export function partsCounterText(n: number, max: number): string {
  return `${n} de ${max} · seu peso`
}

/** Motivo de não poder adicionar parte (peso). */
export function partsLimitReason(max: number): string {
  return `Seu peso permite até ${max} ${max === 1 ? 'parte' : 'partes'} por post.`
}

function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine))
  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [])
  return online
}

function uploadErrorText(err: unknown): string {
  return err instanceof UploadError
    ? err.message
    : err instanceof BlobError
      ? err.message
      : err instanceof Error
        ? err.message
        : String(err)
}

const MAX = DRIFT_LIMITS.TEXT_MAX_CHARS

export function ComposeOverlay({
  publishing,
  capturingLocation = false,
  maxSubposts,
  onClose,
  onPublish,
}: ComposeOverlayProps) {
  const [drafts, setDrafts] = useState<DraftSubpost[]>(() => [newDraft()])
  const [contentWarning, setContentWarning] = useState<ContentWarning | null>(
    null,
  )
  // Parte em foco: recebe a imagem do botão do rodapé.
  const [currentIdx, setCurrentIdx] = useState(0)
  const [showPreview, setShowPreview] = useState(false)
  const online = useOnline()
  // Manifesto §28: GPS é decisão per-post, pre-selecionada com o padrão.
  const defaultScope = usePrefsStore((s) => s.location_granularity)
  const [gpsScope, setGpsScope] = useState<LocationGranularity>(defaultScope)
  // Manifesto §4 (compartimentalização): per-post identity picker. Picker
  // só aparece quando há >1 identidade (1 id = comportamento atual).
  // Default = ativa, capturado UMA vez no mount. NUNCA persiste a escolha.
  const identities = useIdentitiesStore((s) => s.list)
  const activeNpub = useIdentitiesStore((s) => s.activeNpub)
  const showIdentityPicker = identities.length > 1 && !!activeNpub
  const [signWithNpub, setSignWithNpub] = useState<string>(() => activeNpub ?? '')
  // Regra 2 (chrome ambiente): postar como outra persona é glanceable.
  const postingAsOther = showIdentityPicker && !!activeNpub && signWithNpub !== activeNpub
  // §28 honestidade: nota one-time de correlação multi-identidade.
  const correlationNoticeDismissed = usePrefsStore(
    (s) => s.multi_id_correlation_notice_dismissed,
  )
  const showCorrelationNotice = postingAsOther && !correlationNoticeDismissed
  const chosenIdentity = identities.find((i) => i.npub === signWithNpub) ?? null
  // Nome user-facing da persona escolhida: label > npub…<last6> (público).
  const chosenPersonaName =
    chosenIdentity?.label?.trim() ||
    (chosenIdentity ? `npub…${chosenIdentity.npubBech32.slice(-6)}` : signWithNpub.slice(-6))
  // Satoshi audit 2026-05-19: upload_endpoint customizado fica visível.
  const customUploadEndpoint = usePrefsStore((s) => s.upload_endpoint)
  const customUploadHost = customUploadEndpoint ? safeHost(customUploadEndpoint) : null
  const hasAnyImage = drafts.some((d) => d.imageUrl !== null || d.imageFile !== null)

  const safeIdx = Math.max(0, Math.min(currentIdx, drafts.length - 1))

  function updateAt(idx: number, patch: Partial<DraftSubpost>) {
    setDrafts((arr) => arr.map((d, i) => (i === idx ? { ...d, ...patch } : d)))
  }
  function updateById(id: string, patch: Partial<DraftSubpost>) {
    setDrafts((arr) => arr.map((d) => (d.id === id ? { ...d, ...patch } : d)))
  }

  const canAddPart = drafts.length < maxSubposts

  function addSubpost(text = '') {
    if (drafts.length >= maxSubposts) return
    setDrafts((arr) => [...arr, newDraft(text)])
    setCurrentIdx(drafts.length)
  }

  function removeAt(idx: number) {
    if (drafts.length === 1) return
    setDrafts((arr) => arr.filter((_, i) => i !== idx))
    setCurrentIdx((i) => Math.max(0, i >= idx ? i - 1 : i))
  }

  /** 17g: move o que passou de 250 para a parte seguinte (ou uma nova). */
  function moveExcess(idx: number) {
    const d = drafts[idx]
    if (!d || d.text.length <= MAX) return
    const keep = d.text.slice(0, MAX)
    const excess = d.text.slice(MAX).trimStart()
    if (idx + 1 < drafts.length) {
      setDrafts((arr) =>
        arr.map((x, i) =>
          i === idx ? { ...x, text: keep } : i === idx + 1 ? { ...x, text: `${excess}${x.text ? ' ' + x.text : ''}` } : x,
        ),
      )
    } else if (canAddPart) {
      setDrafts((arr) => [...arr.map((x, i) => (i === idx ? { ...x, text: keep } : x)), newDraft(excess)])
    }
  }

  async function uploadFor(id: string, file: File, attempts: number) {
    updateById(id, { imageFile: file, uploading: true, uploadError: null, uploadAttempts: attempts })
    try {
      // Track B.2: uploadBlob retorna BlobMeta completo (url + hash + ...).
      const meta = await uploadBlob(file)
      updateById(id, { imageUrl: meta.url, blobMeta: meta, uploading: false, uploadError: null })
    } catch (err) {
      // A imagem não subiu: guarda o arquivo para "Tentar de novo". O texto
      // segue livre para publicar (e ir para a fila) sem ela.
      updateById(id, { uploading: false, uploadError: uploadErrorText(err), imageUrl: null, blobMeta: null })
    }
  }

  function handleFile(file: File) {
    const d = drafts[safeIdx]
    if (!d) return
    void uploadFor(d.id, file, 1)
  }

  function retryUpload(idx: number) {
    const d = drafts[idx]
    if (!d?.imageFile) return
    void uploadFor(d.id, d.imageFile, d.uploadAttempts + 1)
  }

  function clearImage(idx: number) {
    updateAt(idx, {
      imageUrl: null,
      imageFile: null,
      blobMeta: null,
      alt: '',
      uploadError: null,
      uploadAttempts: 0,
    })
  }

  // Validação agregada (todos os drafts).
  const anyUploading = drafts.some((d) => d.uploading)
  const anyOverLimit = drafts.some((d) => d.text.length > MAX)
  const allEmpty = drafts.every(isDraftEmpty)
  const blocked = publishing || anyUploading || allEmpty || anyOverLimit

  async function handlePublish() {
    if (blocked) return
    // ── Captura SÍNCRONA do npub assinante (regra 5, deanon-critical) ──
    // ANTES de qualquer await: congela a identidade escolhida num const
    // local. Threaded como argumento explícito até createPost.
    // Fallback pra activeNpub quando picker oculto (1 id) ou string vazia.
    const chosenNpub = signWithNpub || activeNpub || ''
    const isNonActive = !!activeNpub && chosenNpub !== '' && chosenNpub !== activeNpub

    const nonEmpty = drafts.filter((d) => !isDraftEmpty(d))
    const subposts: Subpost[] = nonEmpty.map((d, i) => draftToSubpost(d, i))
    if (subposts.length === 0) return

    // Confirmação dura [regra 6]: postar como OUTRA persona COM localização
    // pode ligar essa persona ao seu local físico (deanon cruzado GPS×id).
    if (gpsScope !== 'off' && isNonActive) {
      const ok = await dialog.confirm(
        `Postar como «${chosenPersonaName}» com localização? A posição pode ligar essa persona ao seu local.`,
        { title: 'Identidade e localização', dangerous: true, okLabel: 'Publicar mesmo assim', cancelLabel: 'Cancelar' },
      )
      if (!ok) return
    }

    // imetas na ordem dos subposts com imagem (RFC §3.5.3 — ordem = ordem),
    // com a descrição da imagem em `alt`.
    const imetas: BlobMeta[] = nonEmpty
      .filter((d) => d.blobMeta !== null)
      .map((d) => imetaWithAlt(d.blobMeta!, d.alt))

    try {
      await onPublish({ subposts, contentWarning, imetas, gpsScope, signWithNpub: chosenNpub })
    } catch {
      // Falha ao publicar (o caller já avisou): mantém os drafts para o
      // texto não se perder (QA-F1).
      return
    }
    // Reset interno (caller fecha o overlay).
    setDrafts([newDraft()])
    setCurrentIdx(0)
    setContentWarning(null)
  }

  // ── Casca (mesma de FullPageCard) ────────────────────────────────────
  const rootRef = useRef<HTMLDivElement | null>(null)
  useFocusTrap(rootRef)
  const firstFieldRef = useRef<HTMLTextAreaElement | null>(null)
  useEffect(() => {
    // O foco vai direto para o texto da primeira parte.
    const id = requestAnimationFrame(() => firstFieldRef.current?.focus())
    return () => cancelAnimationFrame(id)
  }, [])
  // Esc cancela (nunca publica). Folhas abertas por cima tratam o próprio
  // Esc e não deixam ele chegar aqui; a prévia fecha só a si mesma.
  useEffect(() => {
    if (publishing || showPreview) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [publishing, showPreview, onClose])
  const reduced = useReducedMotion()

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const firstFailed = drafts.find((d) => d.uploadError && d.imageFile)

  const publishLabel = publishing
    ? capturingLocation
      ? 'Pegando o local…'
      : 'Publicando…'
    : anyUploading
      ? 'Enviando imagem…'
      : postingAsOther
        ? `Publicar como «${chosenPersonaName}»`
        : 'Publicar'

  return (
    <m.div
      initial={reduced ? { opacity: 0.95 } : fullPageCardMotionInitial()}
      animate={fullPageCardMotionAnimate()}
      exit={reduced ? { opacity: 0 } : fullPageCardMotionExit()}
      transition={reduced ? { duration: 0 } : MOTION.base}
      className={FULL_PAGE_CARD_CONTAINER_CLASS}
      role="dialog"
      aria-modal="true"
      aria-labelledby="drift-compose-title"
      ref={rootRef}
    >
      {/* Cabeçalho 04a: Cancelar · Novo drift · (vazio) */}
      <header className="grid h-[52px] shrink-0 grid-cols-[1fr_auto_1fr] items-center px-4">
        <button
          type="button"
          onClick={onClose}
          disabled={publishing}
          aria-keyshortcuts="Escape"
          className="-ml-2 flex min-h-11 items-center justify-self-start rounded-lg px-2 font-sans text-[15px] font-semibold text-drift-text focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text disabled:opacity-40"
        >
          Cancelar
        </button>
        <h2
          id="drift-compose-title"
          className="tracking-head font-display text-[18px] font-bold text-drift-text"
        >
          Novo drift
        </h2>
        <span />
      </header>

      {/* Pílulas: identidade (só com >1) e local deste post. */}
      <div className="flex shrink-0 gap-2 px-4 pb-2.5 pt-0.5">
        {showIdentityPicker && (
          <IdentityPickerButton
            identities={identities}
            value={signWithNpub}
            activeNpub={activeNpub!}
            onChange={setSignWithNpub}
            disabled={publishing}
          />
        )}
        <GpsScopeButton value={gpsScope} onChange={setGpsScope} disabled={publishing} />
      </div>

      {/* Regra 2 (manifesto §4): estado AMBIENTE quando assina como outra
          persona — anel ocre no corpo inteiro durante a edição. */}
      <div
        className={`flex min-h-0 flex-1 flex-col overflow-y-auto pb-3 ${
          postingAsOther ? 'ring-2 ring-inset ring-drift-warning' : ''
        }`}
        data-posting-as-other={postingAsOther ? 'true' : 'false'}
      >
        {/* 17g: sem conexão — o texto vai para a fila; a imagem, não. */}
        {!online && (
          <Banner icon="rede" role="status">
            Sem conexão. O texto vai para a fila; imagem só sobe com rede.
          </Banner>
        )}
        {/* Texto explícito além da cor (WCAG): postando como «X». */}
        {postingAsOther && (
          <Banner icon="perfil" role="status">
            Postando como <b className="font-semibold">«{chosenPersonaName}»</b>, diferente da sua identidade ativa.
          </Banner>
        )}
        {/* §28 honestidade: postar identidades diferentes da MESMA sessão é
            ligável por quem observa a rede — limite do transporte WSS. Não
            bloqueia publicação; dismiss persiste via setPref. */}
        {showCorrelationNotice && (
          <div
            role="note"
            aria-label="aviso de correlação entre identidades"
            className="mx-3 mb-2.5 flex items-start gap-2.5 rounded-xl bg-drift-surf2 px-3 py-2.5 text-drift-body"
          >
            <p className="flex-1 font-sans text-[12px] leading-[1.45]">
              Postar com identidades diferentes da mesma sessão pode ligá-las
              pra quem observa a rede (mesmo IP, relays, horário).
              Compartimentalização forte (Tor) chega na Fase&nbsp;6.
            </p>
            <button
              type="button"
              onClick={() => {
                void setPref('multi_id_correlation_notice_dismissed', true)
              }}
              className="-my-2 min-h-11 shrink-0 px-1 font-sans text-[13px] font-semibold text-drift-text focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text"
              aria-label="entendi, não mostrar de novo"
            >
              Entendi
            </button>
          </div>
        )}
        {/* Satoshi audit 2026-05-19: upload customizado fica evidente. */}
        {customUploadHost && hasAnyImage && (
          <Banner icon="aviso" role="alert">
            Imagens vão para <code className="font-mono text-[12px]">{customUploadHost}</code> (definido em
            Configurações). Se não foi você, limpe o endereço de upload em Configurações.
          </Banner>
        )}

        {/* Partes em cartões "Parte 1 de 2". */}
        <ol className="flex flex-col gap-2 px-3" aria-label="partes do post">
          {drafts.map((d, i) => (
            <PartCard
              key={d.id}
              draft={d}
              index={i}
              total={drafts.length}
              disabled={publishing}
              fieldRef={i === 0 ? firstFieldRef : undefined}
              canMoveExcess={i + 1 < drafts.length || canAddPart}
              onFocus={() => setCurrentIdx(i)}
              onText={(text) => updateAt(i, { text })}
              onAlt={(alt) => updateAt(i, { alt })}
              onRemove={() => removeAt(i)}
              onClearImage={() => clearImage(i)}
              onRetryImage={() => retryUpload(i)}
              onMoveExcess={() => moveExcess(i)}
            />
          ))}
        </ol>

        {/* Adicionar parte · "2 de 5 · seu peso". Sem espaço: some e diz por quê. */}
        <div className="mx-4 mt-2 flex min-h-11 items-center gap-1.5">
          {canAddPart ? (
            <button
              type="button"
              onClick={() => addSubpost()}
              disabled={publishing}
              className="-ml-1 flex min-h-11 items-center gap-1.5 rounded-lg px-1 font-sans text-[14px] font-semibold text-drift-text focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text disabled:opacity-40"
            >
              <Icon name="criar" size={18} />
              Adicionar parte
            </button>
          ) : (
            <p role="note" data-parts-limit="true" className="font-sans text-[13px] text-drift-muted">
              {partsLimitReason(maxSubposts)}
            </p>
          )}
          <span className="ml-auto shrink-0 font-sans text-[12px] text-drift-muted">
            <span className="font-mono">{drafts.length}</span> de{' '}
            <span className="font-mono">{maxSubposts}</span> · seu peso
          </span>
        </div>

        {/* Avisos de conteúdo (compartilhado entre as partes, §27). */}
        <div className="mx-4 mt-1">
          <ContentWarningChips value={contentWarning} onChange={setContentWarning} disabled={publishing} />
        </div>

        {/* TM-3: imagem sem aviso — sugere, não bloqueia (§27). */}
        {!contentWarning && drafts.some((d) => !!d.imageUrl) && (
          <p
            role="note"
            aria-label="sugestão de aviso de conteúdo"
            className="mx-4 mt-1 font-sans text-[12px] leading-[1.45] text-drift-muted"
          >
            Post com imagem e sem aviso. Se for o caso, marque acima: ajuda quem filtra.
          </p>
        )}
        {firstFailed && (
          <span className="sr-only" role="status">
            A imagem não subiu. O texto pode ser publicado sem ela.
          </span>
        )}
      </div>

      {/* Rodapé: imagem · Prévia · Publicar (único botão cheio). */}
      <div className="flex shrink-0 items-center gap-2.5 border-t border-drift-line px-3 pb-7 pt-2.5">
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={publishing || drafts[safeIdx]?.uploading}
          aria-label={`adicionar imagem à parte ${safeIdx + 1}`}
          className="flex h-12 w-12 items-center justify-center rounded-xl text-drift-text focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text disabled:opacity-40"
        >
          <Icon name="imagem" />
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          tabIndex={-1}
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) handleFile(file)
            e.target.value = ''
          }}
        />
        <span className="flex-1" />
        <button
          type="button"
          onClick={() => setShowPreview(true)}
          disabled={allEmpty}
          className="flex min-h-12 items-center justify-center rounded-[14px] bg-drift-surface px-3.5 font-sans text-[15px] font-semibold text-drift-text ring-[1.5px] ring-inset ring-drift-line focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text disabled:text-drift-muted disabled:opacity-60"
        >
          Prévia
        </button>
        <button
          type="button"
          onClick={() => void handlePublish()}
          disabled={blocked}
          data-publish="true"
          className="flex min-h-12 min-w-[120px] max-w-[60%] items-center justify-center truncate rounded-[14px] bg-drift-text px-3.5 font-sans text-[15px] font-semibold text-drift-bg focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text focus-visible:ring-offset-2 focus-visible:ring-offset-drift-bg disabled:bg-drift-surf2 disabled:text-drift-muted"
        >
          {publishLabel}
        </button>
      </div>

      {showPreview && (
        <PreviewOverlay
          drafts={drafts}
          contentWarning={contentWarning}
          onClose={() => setShowPreview(false)}
        />
      )}
    </m.div>
  )
}

// ─── Peças ───────────────────────────────────────────────────────────

function Banner({
  icon,
  role,
  children,
}: {
  icon: 'rede' | 'aviso' | 'perfil'
  role: 'status' | 'alert'
  children: ReactNode
}) {
  return (
    <div
      role={role}
      className="mx-3 mb-2.5 flex min-h-11 items-center gap-2.5 rounded-xl bg-drift-surface px-3 py-2 font-sans text-[13px] font-medium leading-[1.4] text-drift-text ring-[1.5px] ring-inset ring-drift-warning"
    >
      <span className="text-drift-warning">
        <Icon name={icon} size={18} />
      </span>
      <span className="flex-1">{children}</span>
    </div>
  )
}

function PartCard({
  draft,
  index,
  total,
  disabled,
  fieldRef,
  canMoveExcess,
  onFocus,
  onText,
  onAlt,
  onRemove,
  onClearImage,
  onRetryImage,
  onMoveExcess,
}: {
  draft: DraftSubpost
  index: number
  total: number
  disabled: boolean
  fieldRef?: Ref<HTMLTextAreaElement>
  canMoveExcess: boolean
  onFocus: () => void
  onText: (t: string) => void
  onAlt: (a: string) => void
  onRemove: () => void
  onClearImage: () => void
  onRetryImage: () => void
  onMoveExcess: () => void
}) {
  const used = draft.text.length
  const over = used > MAX
  const atLimit = used === MAX
  const label = `Parte ${index + 1} de ${total}`
  const failed = !!draft.uploadError && !!draft.imageFile && !draft.uploading
  return (
    <li
      className={`rounded-2xl bg-drift-surface px-3.5 pb-2.5 pt-3.5 ring-inset ${
        over ? 'ring-[1.5px] ring-drift-warning' : 'ring-1 ring-drift-line'
      }`}
      onFocusCapture={onFocus}
    >
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="font-sans text-[12px] font-semibold text-drift-muted">{label}</span>
        {total > 1 && (
          <button
            type="button"
            onClick={onRemove}
            disabled={disabled}
            aria-label={`remover parte ${index + 1}`}
            className="-my-3 -mr-2 min-h-11 px-2 font-sans text-[12px] font-semibold text-drift-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text disabled:opacity-40"
          >
            Remover
          </button>
        )}
      </div>
      <textarea
        ref={fieldRef}
        value={draft.text}
        onChange={(e) => onText(e.target.value)}
        maxLength={MAX}
        disabled={disabled}
        placeholder={index === 0 ? 'O que você quer espalhar?' : 'Continue aqui…'}
        rows={index === 0 ? 3 : 1}
        aria-label={`texto da ${label.toLowerCase()}`}
        aria-invalid={over || undefined}
        className={`w-full resize-none bg-transparent font-sans leading-[1.4] text-drift-text placeholder:text-drift-muted focus:outline-none ${
          index === 0 ? 'min-h-[84px] text-[18px]' : 'min-h-[28px] text-[16px]'
        }`}
      />

      {/* Imagem que subiu: miniatura + X + descrição (vai em `alt`). */}
      {draft.imageUrl && (
        <div className="mt-3 flex items-center gap-2.5">
          <span className="relative h-[72px] w-[72px] shrink-0 overflow-hidden rounded-[10px]">
            <Image
              src={draft.imageUrl}
              // Track B.2 — blobMeta faz o preview resolver via blob: local
              // (bypassa COEP estrito).
              meta={draft.blobMeta ?? undefined}
              alt={draft.alt}
              className="absolute inset-0 h-full w-full object-cover"
              aspect="auto"
            />
            <button
              type="button"
              onClick={onClearImage}
              disabled={disabled}
              aria-label={`tirar imagem da parte ${index + 1}`}
              className="absolute right-0 top-0 flex h-11 w-11 items-start justify-end p-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text"
            >
              <span className="flex h-[22px] w-[22px] items-center justify-center rounded-full bg-black/55 text-white">
                <Icon name="fechar" size={14} strokeWidth={2.5} />
              </span>
            </button>
          </span>
          <input
            type="text"
            value={draft.alt}
            onChange={(e) => onAlt(e.target.value)}
            disabled={disabled}
            maxLength={280}
            placeholder="Descrição da imagem, para quem não vê"
            aria-label={`descrição da imagem da parte ${index + 1}`}
            className="min-h-11 flex-1 rounded-[10px] bg-transparent px-2.5 py-2 font-sans text-[13px] text-drift-text ring-[1.5px] ring-inset ring-drift-line placeholder:text-drift-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text"
          />
        </div>
      )}
      {draft.uploading && (
        <p role="status" className="mt-3 font-sans text-[13px] text-drift-muted">
          Enviando imagem…
        </p>
      )}
      {/* 17g: a imagem não subiu. O texto não depende dela. */}
      {failed && (
        <div
          role="alert"
          data-image-failed="true"
          className="mt-3 rounded-[14px] px-3 py-2.5 ring-[1.5px] ring-inset ring-drift-warning"
        >
          <div className="font-sans text-[14px] font-semibold text-drift-text">A imagem não subiu</div>
          <div className="font-sans text-[12px] leading-[1.4] text-drift-body">
            Tentamos <span className="font-mono">{draft.uploadAttempts}</span>{' '}
            {draft.uploadAttempts === 1 ? 'vez' : 'vezes'}
            {typeof navigator !== 'undefined' && !navigator.onLine ? ', sem conexão.' : `: ${draft.uploadError}`}
          </div>
          <div className="flex gap-3.5">
            <button
              type="button"
              onClick={onRetryImage}
              disabled={disabled}
              className="min-h-11 font-sans text-[13px] font-semibold text-drift-text focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text"
            >
              Tentar de novo
            </button>
            <button
              type="button"
              onClick={onClearImage}
              disabled={disabled}
              className="min-h-11 font-sans text-[13px] font-semibold text-drift-text focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text"
            >
              Tirar imagem
            </button>
          </div>
        </div>
      )}

      <div
        className={`mt-2.5 flex items-baseline gap-3 font-sans text-[13px] ${
          over || atLimit ? 'text-drift-warning' : 'text-drift-muted'
        }`}
      >
        {over && <span className="flex-1">Passou do limite. Corte ou mova o excesso.</span>}
        <span
          className="ml-auto whitespace-nowrap font-mono font-medium"
          aria-label={`${used} de ${MAX} caracteres`}
          data-char-counter="true"
        >
          {used} / {MAX}
        </span>
      </div>
      {over && canMoveExcess && (
        <button
          type="button"
          onClick={onMoveExcess}
          className="mt-1 flex min-h-11 items-center gap-1.5 font-sans text-[14px] font-semibold text-drift-text focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text"
        >
          <Icon name="criar" size={18} />
          Mover o excesso para a parte {index + 2}
        </button>
      )}
    </li>
  )
}

// ─── Prévia ──────────────────────────────────────────────────────────

/**
 * PreviewOverlay — renderiza o draft como o card apareceria no feed.
 * SubpostLayout cuida do render (mesmo componente do feed, §7).
 */
function PreviewOverlay({
  drafts,
  contentWarning,
  onClose,
}: {
  drafts: DraftSubpost[]
  contentWarning: ContentWarning | null
  onClose: () => void
}) {
  const filled = drafts.filter((d) => !isDraftEmpty(d))
  const subposts: Subpost[] = filled.length === 0
    ? [{ id: 'preview-empty', type: 'text', text: '(vazio)', imageUrl: null, order: 0, layout: 'text' }]
    : filled.map((d, i) => draftToSubpost(d, i))
  const [idx, setIdx] = useState(0)
  const safeIdx = Math.max(0, Math.min(idx, subposts.length - 1))
  const total = subposts.length

  const mockPost: import('../../types/drift').Post = {
    id: 'preview-mock',
    // hex reservado pra preview (AuthorChip identicon precisa de hex).
    authorPub: '0000000000000000000000000000000000000000000000000000000000000000',
    content: '',
    subposts,
    createdAt: Math.floor(Date.now() / 1000),
    category: null,
    location: null,
    client: 'drift-official',
    contentWarning,
    score: 0,
    spreads: 0,
    buries: 0,
    authorAlias: 'você',
  }

  return (
    <FullPageCard onClose={onClose} title="Prévia" ariaLabel="prévia do post">
      {/* h-full (não flex-1): o body do FullPageCard é block; SubpostLayout
          depende de altura herdada (B8 fix 2026-05-22). */}
      <div className="flex h-full min-h-[320px] flex-col px-4 py-4">
        <div className="relative flex-1 overflow-hidden rounded-2xl bg-drift-surface ring-1 ring-inset ring-drift-line">
          <SubpostLayout subpost={subposts[safeIdx]!} post={mockPost} subpostIdx={safeIdx} subpostsTotal={total} />
        </div>

        {total > 1 && (
          <div className="mt-3 flex shrink-0 items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => setIdx((i) => Math.max(0, i - 1))}
              disabled={safeIdx === 0}
              className="flex h-11 w-11 items-center justify-center rounded-full text-drift-text focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text disabled:opacity-30"
              aria-label="parte anterior"
            >
              <Icon name="voltar" size={20} />
            </button>
            <span className="font-sans text-[13px] text-drift-muted">
              Parte <span className="font-mono">{safeIdx + 1}</span> de <span className="font-mono">{total}</span>
            </span>
            <button
              type="button"
              onClick={() => setIdx((i) => Math.min(total - 1, i + 1))}
              disabled={safeIdx === total - 1}
              className="flex h-11 w-11 items-center justify-center rounded-full text-drift-text focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text disabled:opacity-30"
              aria-label="próxima parte"
            >
              <Icon name="seta" size={20} />
            </button>
          </div>
        )}
      </div>
    </FullPageCard>
  )
}
