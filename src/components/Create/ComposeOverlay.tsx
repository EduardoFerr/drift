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
 * foto". Revisão do PR #13: enquanto ela estiver lá, "Publicar" fica
 * bloqueado com aviso (a prévia não mostra a foto que não subiu); tirar a
 * foto libera o texto, que pode ir para a fila sem ela.
 *
 * Rodada 2 (pendência 2): o bloqueio fica, e muda o 17g. Um post no Nostr
 * não se edita e apagar não chega a todos os relays; sair sem a foto sem a
 * pessoa perceber é pior que um toque a mais. Em troca, o aviso ao lado de
 * "Publicar" (no Novo drift e na prévia) traz "Tentar de novo" e "Tirar
 * foto" (44 px), numa região de anúncio que já existe antes do erro, e
 * descreve o "Publicar" bloqueado. Foto que não pôde ser preparada (nada
 * saiu) só oferece "Tirar foto".
 *
 * Rodada 2 (D2–D4, itens 14 e 15): anexar abre "Ajustar foto"
 * (CropScreen); a foto volta regravada no aparelho, sem EXIF/GPS, e a
 * miniatura (blob: local) aparece antes do upload. GIF de verdade (GIF8)
 * e sem metadados vai como está, sem recorte; os outros são regravados. A prévia é o próprio card do feed (PostViewer em modo prévia).
 *
 * A casca é a mesma de FullPageCard (classe, animação e foco preso); o
 * cabeçalho é próprio porque o design põe "Cancelar" à esquerda.
 */

import { FEED_CARD_FRAME_CLASS } from '../Post/feed-card-frame'
import { useFeedCardSize } from '../Feed/FeedCardFrame'
import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { m, useReducedMotion } from 'framer-motion'
import {
  type Post,
  type Subpost,
  type ContentWarning,
  type LocationGranularity,
} from '../../types/drift'
import { inferLayout } from '../../lib/layout-inference'
import { uploadBlob, BlobError } from '../../lib/blobs'
import { UploadError } from '../../lib/upload'
import type { BlobMeta } from '../../lib/nip94'
import { CROP_LABEL, hasExifOrGps, hasGifSignature, type CropFormat } from '../../lib/image-crop'
import { CropScreen, type CropResult } from './CropScreen'
import { PostViewer } from '../Post/PostViewer'
import { useUserMetadata } from '../../lib/profiles'
import { Btn, FOCUS } from '../Settings/v31-ui'
import { DRIFT_LIMITS } from '../../config/constants'
import { MOTION } from '../../lib/motion'
import { Image } from '../UI/Image'
import {
  FULL_PAGE_CARD_CONTAINER_CLASS,
  fullPageCardMotionAnimate,
  fullPageCardMotionExit,
  fullPageCardMotionInitial,
} from '../UI/FullPageCard'
import { useFocusTrap } from '../UI/useFocusTrap'
import { Icon } from '../Brand/Brand'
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
  /**
   * Bytes que sobem: a foto já regravada no aparelho (sem EXIF/GPS) ou o
   * GIF como veio. Fica guardado depois de uma falha, para "Tentar de novo".
   */
  imageFile: Blob | null
  /** Tamanho da foto regravada (vira `dim` LxA no imeta). `null` = GIF. */
  imageSize: { width: number; height: number } | null
  /** Arquivo original escolhido, só em memória, para "Ajustar de novo". */
  sourceFile: File | null
  /** blob: local da foto regravada; miniatura e prévia aparecem na hora (item 15). */
  localPreviewUrl: string | null
  /** Formato escolhido em "Ajustar foto". */
  cropFormat: CropFormat | null
  /** Metadado NIP-94 do blob enviado (Track B.2). Vira tag `imeta`. */
  blobMeta: BlobMeta | null
  /** Descrição da imagem para quem não vê (vai em `alt` no imeta). */
  alt: string
  uploading: boolean
  uploadError: string | null
  /** A foto não pôde ser preparada: nada foi enviado (D3). */
  processFailed: boolean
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
    imageSize: null,
    sourceFile: null,
    localPreviewUrl: null,
    cropFormat: null,
    blobMeta: null,
    alt: '',
    uploading: false,
    uploadError: null,
    processFailed: false,
    uploadAttempts: 0,
  }
}

function revokeDraftUrl(d: DraftSubpost): void {
  if (d.localPreviewUrl) URL.revokeObjectURL(d.localPreviewUrl)
}

/** Foto anexada cujo envio falhou (rede ou preparo) e ainda está no rascunho. */
function hasFailedImage(d: DraftSubpost): boolean {
  return !!d.uploadError && !!d.imageFile && !d.uploading
}

/**
 * Aviso que acompanha o "Publicar" bloqueado por foto que não subiu. Se a
 * foto não pôde ser preparada (nada foi enviado), tentar de novo não
 * resolve: o aviso só pede para tirar ou trocar a foto.
 */
export function failedImageNotice(idx: number, processFailed = false): string {
  return processFailed
    ? `A foto da parte ${idx + 1} não pôde ser preparada e não foi enviada. Tire a foto ou escolha outra para publicar.`
    : `A foto da parte ${idx + 1} não subiu. Tente de novo ou tire a foto para publicar.`
}

/** Foto que não subiu e trava o "Publicar" (a primeira, em ordem). */
type BlockedImage = { idx: number; text: string; canRetry: boolean }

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

/**
 * imeta da parte com a descrição do usuário em `alt` (NIP-94). Espaço é
 * permitido (NIP-92); quebras de linha viram espaço para a tag não cair.
 */
export function imetaWithAlt(meta: BlobMeta, alt: string): BlobMeta {
  const a = alt.replace(/\s+/g, ' ').trim()
  return a ? { ...meta, alt: a } : meta
}

/** Rótulo curto do estado da foto anexada ("Retrato 4:5 · ajustada"). */
export function imageStateLabel(format: CropFormat | null): string {
  return format ? `${CROP_LABEL[format]} · ajustada` : 'GIF · vai como está'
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
  const hasAnyImage = drafts.some((d) => d.imageUrl !== null || d.imageFile !== null || d.localPreviewUrl !== null)
  // "Ajustar foto" aberta para uma parte (file = original, só em memória).
  const [cropping, setCropping] = useState<{ draftId: string; file: File; format: CropFormat | null; token: number } | null>(null)
  // Pedido de recorte vigente. "Usar" só vale se o pedido que o originou
  // ainda é o atual: cancelar (ou abrir outro) invalida o antigo, mesmo que
  // a regravação dele termine depois.
  const cropTokenRef = useRef(0)
  const cropSeqRef = useRef(0)
  function openCrop(draftId: string, file: File, format: CropFormat | null) {
    const token = ++cropSeqRef.current
    cropTokenRef.current = token
    setCropping({ draftId, file, format, token })
  }
  function closeCrop() {
    cropTokenRef.current = 0
    setCropping(null)
  }

  // Envio em curso por parte. Tirar a foto, trocar por outra, remover a
  // parte ou fechar o Novo drift aborta o envio; resultado de envio que já
  // não é o vigente é descartado (nunca publica a foto removida/antiga).
  const uploadsRef = useRef(new Map<string, AbortController>())
  function abortUpload(id: string) {
    const ctrl = uploadsRef.current.get(id)
    if (!ctrl) return
    uploadsRef.current.delete(id)
    ctrl.abort()
  }

  // Libera os blob: das miniaturas e aborta envios ao fechar o Novo drift.
  const draftsRef = useRef(drafts)
  draftsRef.current = drafts
  useEffect(() => {
    const uploads = uploadsRef.current
    return () => {
      draftsRef.current.forEach(revokeDraftUrl)
      for (const ctrl of uploads.values()) ctrl.abort()
      uploads.clear()
    }
  }, [])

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
    const gone = drafts[idx]
    if (gone) {
      abortUpload(gone.id)
      revokeDraftUrl(gone)
    }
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

  /**
   * Sobe os bytes já preparados. `size` presente = foto regravada pelo
   * recorte (uploadBlob só confere metadados e usa o tamanho como `dim`);
   * ausente = GIF, que vai como veio se não tiver metadados.
   */
  async function uploadFor(
    id: string,
    blob: Blob,
    size: { width: number; height: number } | null,
    attempts: number,
  ) {
    abortUpload(id)
    const ctrl = new AbortController()
    uploadsRef.current.set(id, ctrl)
    const current = () => uploadsRef.current.get(id) === ctrl
    updateById(id, {
      imageFile: blob,
      imageSize: size,
      uploading: true,
      uploadError: null,
      processFailed: false,
      uploadAttempts: attempts,
    })
    try {
      // Track B.2: uploadBlob retorna BlobMeta completo (url + hash + dim ...).
      const meta = await uploadBlob(blob, size ? { processed: size, signal: ctrl.signal } : { signal: ctrl.signal })
      if (!current()) return
      uploadsRef.current.delete(id)
      updateById(id, { imageUrl: meta.url, blobMeta: meta, uploading: false, uploadError: null })
    } catch (err) {
      // Envio abortado ou substituído: quem abortou já cuidou do rascunho.
      if (!current()) return
      uploadsRef.current.delete(id)
      // A foto não subiu: guarda os bytes para "Tentar de novo". "Publicar"
      // espera a pessoa tentar de novo ou tirar a foto; sem a foto, o texto
      // pode ir para a fila. Se a foto não pôde ser preparada, nada foi
      // enviado (D3).
      const processFailed = err instanceof BlobError && (err as BlobError).cause === 'process-failed'
      updateById(id, {
        uploading: false,
        uploadError: uploadErrorText(err),
        processFailed,
        imageUrl: null,
        blobMeta: null,
      })
    }
  }

  function handleFile(file: File) {
    const d = drafts[safeIdx]
    if (!d) return
    if (file.type === 'image/gif') {
      void handleGif(d.id, file)
      return
    }
    // Qualquer outra foto passa por "Ajustar foto" e é regravada no aparelho.
    openCrop(d.id, file, null)
  }

  /**
   * GIF perderia a animação no canvas: vai como está, sem recorte, mas só se
   * for GIF de verdade (assinatura GIF8, não só o MIME) e sem EXIF/XMP.
   * Senão abre "Ajustar foto" em Original e é regravado como imagem
   * estática (perde a animação, não o local).
   */
  async function handleGif(draftId: string, file: File) {
    let bytes: Uint8Array | null = null
    try {
      bytes = new Uint8Array(await file.arrayBuffer())
    } catch {
      bytes = null
    }
    const d = draftsRef.current.find((x) => x.id === draftId)
    if (!d) return
    if (!bytes || !hasGifSignature(bytes) || hasExifOrGps(bytes)) {
      openCrop(draftId, file, 'original')
      return
    }
    revokeDraftUrl(d)
    updateById(draftId, { sourceFile: null, cropFormat: null, localPreviewUrl: URL.createObjectURL(file) })
    void uploadFor(draftId, file, null, 1)
  }

  function reopenCrop(idx: number) {
    const d = drafts[idx]
    if (!d?.sourceFile) return
    openCrop(d.id, d.sourceFile, d.cropFormat)
  }

  function handleCropDone(c: { draftId: string; file: File; token: number }, r: CropResult) {
    // Pedido cancelado ou substituído: descarta (nada anexa, nada sobe).
    if (cropTokenRef.current !== c.token) return
    closeCrop()
    const d = draftsRef.current.find((x) => x.id === c.draftId)
    if (!d) return
    // Item 15: a miniatura aparece já, antes do upload terminar.
    revokeDraftUrl(d)
    updateById(d.id, {
      sourceFile: c.file,
      cropFormat: r.format,
      localPreviewUrl: URL.createObjectURL(r.blob),
      imageUrl: null,
      blobMeta: null,
    })
    void uploadFor(d.id, r.blob, { width: r.width, height: r.height }, 1)
  }

  function retryUpload(idx: number) {
    const d = drafts[idx]
    if (!d?.imageFile) return
    void uploadFor(d.id, d.imageFile, d.imageSize, d.uploadAttempts + 1)
  }

  function clearImage(idx: number) {
    const d = drafts[idx]
    if (d) {
      abortUpload(d.id)
      revokeDraftUrl(d)
    }
    updateAt(idx, {
      imageUrl: null,
      imageFile: null,
      imageSize: null,
      sourceFile: null,
      localPreviewUrl: null,
      cropFormat: null,
      blobMeta: null,
      alt: '',
      uploading: false,
      uploadError: null,
      processFailed: false,
      uploadAttempts: 0,
    })
  }

  // Validação agregada (todos os drafts).
  const anyUploading = drafts.some((d) => d.uploading)
  const anyOverLimit = drafts.some((d) => d.text.length > MAX)
  const allEmpty = drafts.every(isDraftEmpty)
  // Foto anexada que não subiu: "Publicar" espera a pessoa decidir (tentar
  // de novo ou tirar a foto). Sem isso a prévia e o post divergiam.
  const failedImageIdx = drafts.findIndex(hasFailedImage)
  const blocked = publishing || anyUploading || allEmpty || anyOverLimit || failedImageIdx >= 0
  const failedDraft = failedImageIdx >= 0 ? drafts[failedImageIdx]! : null
  const blockedImage: BlockedImage | null = failedDraft
    ? {
        idx: failedImageIdx,
        text: failedImageNotice(failedImageIdx, failedDraft.processFailed),
        canRetry: !failedDraft.processFailed,
      }
    : null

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
    drafts.forEach(revokeDraftUrl)
    setShowPreview(false)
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
  const cropOpen = cropping !== null
  useEffect(() => {
    if (publishing || showPreview || cropOpen) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [publishing, showPreview, cropOpen, onClose])
  const reduced = useReducedMotion()

  const fileInputRef = useRef<HTMLInputElement | null>(null)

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
              onAdjustImage={() => reopenCrop(i)}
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
      </div>

      <BlockedImageNotice
        id="drift-compose-blocked-image"
        blocked={blockedImage}
        disabled={publishing}
        onRetry={retryUpload}
        onRemove={clearImage}
      />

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
          aria-describedby={blockedImage ? 'drift-compose-blocked-image' : undefined}
          data-publish="true"
          className="flex min-h-12 min-w-[120px] max-w-[60%] items-center justify-center truncate rounded-[14px] bg-drift-text px-3.5 font-sans text-[15px] font-semibold text-drift-bg focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text focus-visible:ring-offset-2 focus-visible:ring-offset-drift-bg disabled:bg-drift-surf2 disabled:text-drift-muted"
        >
          {publishLabel}
        </button>
      </div>

      {showPreview && (
        <ComposePreview
          drafts={drafts}
          contentWarning={contentWarning}
          authorNpub={signWithNpub || activeNpub || ''}
          fallbackName={chosenIdentity?.label?.trim() || null}
          publishLabel={publishLabel}
          publishDisabled={blocked}
          blockedImage={blockedImage}
          publishing={publishing}
          onRetryImage={retryUpload}
          onRemoveImage={clearImage}
          onEdit={() => setShowPreview(false)}
          onPublish={() => void handlePublish()}
        />
      )}

      {cropping && (
        <CropScreen
          key={`${cropping.draftId}-${cropping.file.name}-${cropping.file.size}`}
          file={cropping.file}
          initialFormat={cropping.format ?? undefined}
          onCancel={closeCrop}
          onDone={(r) => handleCropDone(cropping, r)}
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

/**
 * Aviso de foto que não subiu, ao lado de "Publicar", com as duas saídas à
 * mão. A região de anúncio (aria-live assertive) fica sempre montada, vazia quando
 * não há aviso, para o leitor de tela anunciar a mudança; os botões ficam
 * fora dela. `id` é o texto que descreve o "Publicar" bloqueado.
 */
function BlockedImageNotice({
  id,
  blocked,
  disabled,
  onRetry,
  onRemove,
}: {
  id: string
  blocked: BlockedImage | null
  disabled: boolean
  onRetry: (idx: number) => void
  onRemove: (idx: number) => void
}) {
  const part = blocked ? blocked.idx + 1 : 0
  return (
    <div className={blocked ? 'mx-4 mb-2 shrink-0' : 'shrink-0'}>
      <div aria-live="assertive" aria-atomic="true" data-publish-blocked-live="true">
        {blocked && (
          <p
            id={id}
            data-publish-blocked-image="true"
            className="font-sans text-[13px] font-semibold leading-[1.4] text-drift-warning"
          >
            {blocked.text}
          </p>
        )}
      </div>
      {blocked && (
        <div className="mt-1.5 flex flex-wrap gap-2" data-publish-blocked-actions="true">
          {blocked.canRetry && (
            <Btn
              kind="line"
              onClick={() => onRetry(blocked.idx)}
              disabled={disabled}
              ariaLabel={`Tentar de novo a foto da parte ${part}`}
              className="min-w-11"
            >
              Tentar de novo
            </Btn>
          )}
          <Btn
            kind="line"
            onClick={() => onRemove(blocked.idx)}
            disabled={disabled}
            ariaLabel={`Tirar foto da parte ${part}`}
            className="min-w-11"
          >
            Tirar foto
          </Btn>
        </div>
      )}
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
  onAdjustImage,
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
  onAdjustImage: () => void
  onMoveExcess: () => void
}) {
  const used = draft.text.length
  const over = used > MAX
  const atLimit = used === MAX
  const label = `Parte ${index + 1} de ${total}`
  const failed = !!draft.uploadError && !!draft.imageFile && !draft.uploading
  // Item 15: miniatura local (blob:) já no retorno do recorte, antes do upload.
  const thumbSrc = draft.localPreviewUrl ?? draft.imageUrl
  const showThumb = !!thumbSrc && !(failed && draft.processFailed)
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

      {/* Foto anexada: miniatura + X + "Ajustar de novo" + descrição (`alt`). */}
      {showThumb && (
        <div className="mt-3 flex flex-col gap-2.5">
          <div className="flex items-center gap-2.5">
            <span className="relative h-[72px] w-[72px] shrink-0 overflow-hidden rounded-[10px] bg-drift-surf2">
              {draft.localPreviewUrl ? (
                <img
                  src={draft.localPreviewUrl}
                  alt={draft.alt}
                  data-thumb-local="true"
                  className="absolute inset-0 h-full w-full object-cover"
                />
              ) : (
                <Image
                  src={draft.imageUrl!}
                  // Track B.2 — blobMeta faz o preview resolver via blob: local
                  // (bypassa COEP estrito).
                  meta={draft.blobMeta ?? undefined}
                  alt={draft.alt}
                  className="absolute inset-0 h-full w-full object-cover"
                  aspect="auto"
                />
              )}
              <button
                type="button"
                onClick={onClearImage}
                disabled={disabled}
                aria-label={`tirar foto da parte ${index + 1}`}
                className="absolute right-0 top-0 flex h-11 w-11 items-start justify-end p-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text"
              >
                <span className="flex h-[22px] w-[22px] items-center justify-center rounded-full bg-black/55 text-white">
                  <Icon name="fechar" size={14} strokeWidth={2.5} />
                </span>
              </button>
            </span>
            <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
              {draft.sourceFile && (
                <Btn kind="line" onClick={onAdjustImage} disabled={disabled} ariaLabel={`ajustar de novo a foto da parte ${index + 1}`}>
                  Ajustar de novo
                </Btn>
              )}
              <span className="font-sans text-[12px] text-drift-muted" data-image-state="true">
                {imageStateLabel(draft.cropFormat)}
              </span>
            </div>
          </div>
          <input
            type="text"
            value={draft.alt}
            onChange={(e) => onAlt(e.target.value)}
            disabled={disabled}
            maxLength={280}
            placeholder="Descrição da imagem, para quem não vê"
            aria-label={`descrição da imagem da parte ${index + 1}`}
            className="min-h-11 w-full rounded-[10px] bg-transparent px-2.5 py-2 font-sans text-[13px] text-drift-text ring-[1.5px] ring-inset ring-drift-line placeholder:text-drift-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text"
          />
        </div>
      )}
      {draft.uploading && (
        <p role="status" className="mt-3 font-sans text-[13px] text-drift-muted">
          Enviando imagem…
        </p>
      )}
      {/* 17g: a foto não subiu. O anúncio sai pelo aviso ao lado de
          "Publicar" (BlockedImageNotice); aqui é o contexto da parte. */}
      {failed && (
        <div
          role="group"
          aria-label={`foto da parte ${index + 1} não subiu`}
          data-image-failed="true"
          className="mt-3 rounded-[14px] px-3 py-2.5 ring-[1.5px] ring-inset ring-drift-warning"
        >
          {draft.processFailed ? (
            // D3: a foto não pôde ser regravada sem metadados; nada saiu.
            <div className="font-sans text-[14px] font-semibold text-drift-text">{draft.uploadError}</div>
          ) : (
            <>
              <div className="font-sans text-[14px] font-semibold text-drift-text">A foto não subiu</div>
              <div className="font-sans text-[12px] leading-[1.4] text-drift-body">
                Tentamos <span className="font-mono">{draft.uploadAttempts}</span>{' '}
                {draft.uploadAttempts === 1 ? 'vez' : 'vezes'}
                {typeof navigator !== 'undefined' && !navigator.onLine ? ', sem conexão.' : `: ${draft.uploadError}`}
              </div>
            </>
          )}
          <div className="flex gap-3.5">
            {!draft.processFailed && (
              <button
                type="button"
                onClick={onRetryImage}
                disabled={disabled}
                className="min-h-11 font-sans text-[13px] font-semibold text-drift-text focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text"
              >
                Tentar de novo
              </button>
            )}
            <button
              type="button"
              onClick={onClearImage}
              disabled={disabled}
              className="min-h-11 font-sans text-[13px] font-semibold text-drift-text focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text"
            >
              Tirar foto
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
 * Parte que aparece na prévia: com texto ou com foto local/enviada. Foto
 * com erro de envio (rede ou preparo) não aparece: ela não seria publicada.
 */
function previewSubposts(drafts: DraftSubpost[]): Subpost[] {
  const showsImage = (d: DraftSubpost) => !!(d.localPreviewUrl || d.imageUrl) && !d.processFailed && !d.uploadError
  const filled = drafts.filter((d) => d.text.trim() || showsImage(d))
  if (filled.length === 0) {
    return [{ id: 'preview-empty', type: 'text', text: '(vazio)', imageUrl: null, order: 0, layout: 'text' }]
  }
  return filled.map((d, i) => {
    const imageUrl = showsImage(d) ? (d.localPreviewUrl ?? d.imageUrl) : null
    const dim = d.imageSize ? `${d.imageSize.width}x${d.imageSize.height}` : d.blobMeta?.dim
    const meta: BlobMeta | undefined = imageUrl && dim ? { dim } : undefined
    const text = d.text.trim() || null
    return {
      id: d.id,
      type: imageUrl ? (text ? 'text+image' : 'image') : 'text',
      text,
      imageUrl,
      order: i,
      layout: inferLayout(d.text, imageUrl, meta ?? d.blobMeta),
      ...(meta ? { meta } : {}),
    }
  })
}

const noop = () => {}

/**
 * "Publicar" da prévia: mesmo desenho do Btn ink (48 px), como botão próprio
 * para levar aria-describedby quando a foto não subiu.
 */
const PREVIEW_PUBLISH_CLASS = `flex min-h-12 items-center justify-center gap-2 whitespace-nowrap rounded-[14px] px-3.5 font-sans text-[15px] font-semibold transition-opacity disabled:cursor-not-allowed bg-drift-text text-drift-bg disabled:bg-drift-surf2 disabled:text-drift-muted ${FOCUS}`

/**
 * ComposePreview — D4: a prévia é o próprio card do feed (PostViewer em
 * modo prévia) na moldura da tela, com "Editar" e "Publicar". Drift, Sink e
 * Conversa não fazem nada aqui (handlers vazios + `preview`). A foto vem do
 * blob: local, então aparece mesmo antes do upload terminar.
 */
function ComposePreview({
  drafts,
  contentWarning,
  authorNpub,
  fallbackName,
  publishLabel,
  publishDisabled,
  blockedImage,
  publishing,
  onRetryImage,
  onRemoveImage,
  onEdit,
  onPublish,
}: {
  drafts: DraftSubpost[]
  contentWarning: ContentWarning | null
  authorNpub: string
  fallbackName: string | null
  publishLabel: string
  publishDisabled: boolean
  blockedImage: BlockedImage | null
  publishing: boolean
  onRetryImage: (idx: number) => void
  onRemoveImage: (idx: number) => void
  onEdit: () => void
  onPublish: () => void
}) {
  const metadata = useUserMetadata(authorNpub || null)
  const name = metadata?.displayName?.trim() || metadata?.name?.trim() || fallbackName || 'você'
  const createdAt = useRef(Math.floor(Date.now() / 1000)).current

  const mockPost: Post = {
    id: 'preview-mock',
    authorPub: authorNpub,
    content: '',
    subposts: previewSubposts(drafts),
    createdAt,
    category: null,
    location: null,
    client: 'drift-official',
    contentWarning,
    score: 0,
    spreads: 0,
    buries: 0,
    authorAlias: name,
  }

  const feedCardH = useFeedCardSize((s) => s.size?.h ?? null)
  const rootRef = useRef<HTMLDivElement | null>(null)
  useFocusTrap(rootRef)
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onEdit()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onEdit])

  return (
    <div
      className={`${FULL_PAGE_CARD_CONTAINER_CLASS} z-50`}
      role="dialog"
      aria-modal="true"
      aria-label="Prévia"
      data-compose-preview="true"
      ref={rootRef}
    >
      <p className="mx-3 mt-3 shrink-0 rounded-xl bg-drift-surface px-3.5 py-2.5 font-sans text-[14px] font-semibold text-drift-text ring-1 ring-inset ring-drift-line">
        Prévia · assim chega no feed
      </p>
      {/* Mesmas medidas do card do feed: margem lateral de <main> (px-4) e a
          altura da moldura do feed, se ela couber aqui. */}
      <div className="relative mx-4 mt-3 min-h-0 flex-1">
        <div
          className={FEED_CARD_FRAME_CLASS}
          data-feed-card-frame="true"
          style={feedCardH ? { height: feedCardH, maxHeight: '100%' } : undefined}
        >
          <PostViewer
            preview
            post={mockPost}
            isMine
            pendingAction={null}
            onSpread={noop}
            onBury={noop}
            onClose={noop}
          />
        </div>
      </div>
      {/* A prévia é modal (fundo inerte): tem o próprio aviso e as ações. Ela
          já mostra o post sem a foto que não subiu; tirar a foto não muda o
          que aparece, só libera "Publicar". */}
      <div className="mt-3">
        <BlockedImageNotice
          id="drift-preview-blocked-image"
          blocked={blockedImage}
          disabled={publishing}
          onRetry={onRetryImage}
          onRemove={onRemoveImage}
        />
      </div>
      <div className="flex shrink-0 items-center justify-end gap-2.5 px-3 pb-7 pt-3">
        <Btn kind="line" onClick={onEdit}>
          Editar
        </Btn>
        <button
          type="button"
          onClick={onPublish}
          disabled={publishDisabled}
          data-testid="preview-publish"
          aria-describedby={blockedImage ? 'drift-preview-blocked-image' : undefined}
          className={PREVIEW_PUBLISH_CLASS}
        >
          {publishLabel}
        </button>
      </div>
    </div>
  )
}
