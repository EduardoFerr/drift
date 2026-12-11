/**
 * PostViewer — tela cheia de leitura com gestos. Comporta-se como uma
 * **fila estilo Tinder**: ao espalhar (↑) ou enterrar (↓), o caller
 * avança pro próximo post — o componente apenas anima a saída na
 * direção certa e o React desmonta/remonta com `key={post.id}` dentro
 * do `<AnimatePresence>` do parent.
 *
 *   ↑ swipe up    → spread + avança (próximo post desliza pra cima)
 *   ↓ swipe down  → bury   + avança (próximo post desliza pra baixo)
 *   ← →           → navega entre subposts (não avança o post)
 *   ESC ou X      → fecha sem avançar
 *
 * Respeita filtros locais (manifesto §27): posts marcados `nsfw` /
 * `violence` aparecem com blur até o tap explícito do leitor; `spoiler`
 * fica oculto até revelar. Settings local controla o default.
 *
 * O próximo post (`nextPost`) é apenas um hint visual de "tem mais X
 * posts na fila" — não é pré-renderizado por baixo (PostViewer é
 * fullscreen). Como `useFeedStore` mantém todos os posts em memória,
 * a transição React é instantânea — sem fetch, sem flash.
 */

import { lazy, useEffect, useRef, useState } from 'react'
import { LazyBoundary } from '../UI/LazyBoundary'
import { DriftSkeleton } from '../UI/DriftSkeleton'
import { lazyWithPreload, preloadWhenIdle } from '../../lib/lazy-preload'
// Perf (entry ≤ 250 KB): as folhas do post só abrem por toque. Saem do
// chunk de entrada e são pré-carregadas em ocioso depois da 1ª pintura
// (e de novo na intenção: hover/pointerdown no "mais"), então o toque
// encontra o chunk pronto e o Suspense não mostra fallback.
const OrderSheet = lazyWithPreload(() =>
  import('./OrderSheet').then((m) => ({ default: m.OrderSheet })),
)
const PostMenuSheet = lazyWithPreload(() =>
  import('./PostMenuSheet').then((m) => ({ default: m.PostMenuSheet })),
)
const WhyHereSheet = lazyWithPreload(() =>
  import('./WhyHereSheet').then((m) => ({ default: m.WhyHereSheet })),
)
const preloadPostSheets = () =>
  Promise.all([PostMenuSheet.preload(), WhyHereSheet.preload(), OrderSheet.preload()])
preloadWhenIdle(preloadPostSheets)
import { ContentWarningGate } from './ContentWarningGate'
import { openPostPath } from './ReachPill'
import { buildPostMenu, firstName, reachMenuLine, DELETE_POST_CONSEQUENCE } from '../../lib/post-menu'
import { loadPostReach } from '../../lib/post-reach'
import { useUserMetadata } from '../../lib/profiles'
import { initialsOf } from '../Profile/profile-utils'
import { pushLayer } from '../../lib/layer-stack'
import { createHold, HOLD_CANCEL_FADE_MS, type Hold } from '../../lib/hold-gesture'
import { HoldRing, type HoldRingPhase } from './HoldRing'
import { CardModeContext } from './card-mode'
import { useStatusBandShown } from '../Feed/StatusBand'
// `m` é o primitive leve do framer-motion (LazyMotion). Features via main.tsx.
import { m, AnimatePresence, useReducedMotion } from 'framer-motion'
import { MOTION } from '../../lib/motion'
import {
  DRIFT_CARD_SHADOW_BACK_CLASS,
  DRIFT_CARD_SHADOW_MID_CLASS,
} from '../UI/DriftCard'
import type { Post, RenderHint, ReportReason } from '../../types/drift'
import { dialog } from '../../lib/dialog'
import { applyContentFilters, invalidateFeed } from '../../lib/feed'
import { usePrefsStore } from '../../lib/prefs'
import { reportPost } from '../../lib/protocol'
import { ContagionViaContext } from './ContagionViaChip'
import { pinPost, unpinPost } from '../../lib/cache'
import { block, mute, useModLocalStore } from '../../lib/moderation-local'
import { follow, unfollow, useFollowsStore } from '../../lib/follows'
import { db } from '../../lib/db'
import { SwipeHandler } from './SwipeHandler'
import { SubpostCarousel } from './SubpostCarousel'
// V9.26 — ThreadView lazy. Comments view só monta quando user
// abre o painel; carrega ~30 KB de código (CommentCard + react-virtual
// + thread-cursor) só nessa hora. Tira massa do entry chunk pra
// voltar abaixo do 300 KB hard ceiling (cwv-conformance test).
const ThreadView = lazy(() =>
  import('./ThreadView').then((m) => ({ default: m.ThreadView })),
)
import { useCommentCountsStore } from '../../lib/comment-counts'

// Round CWV-2 — lazy: ReportModal (raríssimo, gesto explícito).
const ContagionViaSheet = lazy(() =>
  import('./ContagionViaSheet').then((m) => ({ default: m.ContagionViaSheet })),
)
const ReportModal = lazy(() =>
  import('./ReportModal').then((m) => ({ default: m.ReportModal })),
)
// "Ajustar lente" (02c) abre a 16a sem carregar Configurações junto.
const SuaLenteCard = lazy(() =>
  import('../Settings/SuaLenteCard').then((m) => ({ default: m.SuaLenteCard })),
)
import { Icon } from '../Brand/Brand'
// V10.7 — `computeInitialFromExit` removido daqui (lógica inline em
// EmbeddedWrapper.variants.initial). Função pura preservada em
// `lib/post-viewer-motion.ts` por compatibilidade dos testes.

/** 'up' = espalhou; 'down' = enterrou. Sai sem direção (X/ESC) = undefined. */
export type QueueExitDir = 'up' | 'down'

export interface QueueContext {
  /** Posição na fila (0-indexed). */
  index: number
  /** Total de posts na fila. */
  total: number
  /** Próximo post — usado pra mostrar "próximo: anon…<id>" como hint. */
  next: Post | null
}

export interface PostViewerProps {
  post: Post
  isMine: boolean
  /** `'spread' | 'bury' | null` — null = nenhuma ação pendente. */
  pendingAction: 'spread' | 'bury' | null
  /**
   * Última ação confirmada do user neste post (lida do SQLite). Usado pra
   * destacar o botão correspondente (semântica "última ação vale" —
   * manifesto §23, Mudança de opinião). User PODE clicar na ação oposta
   * pra reverter; clicar na mesma é no-op silencioso (App.tsx).
   */
  /** Direção de saída (Tinder-like). Recebida via `custom` do AnimatePresence parent. */
  custom?: QueueExitDir
  /** Metadados de fila — opcional pra abrir um post avulso fora de fila. */
  queue?: QueueContext
  /** Toque no botão Drift (agenda com Desfazer — App.tsx). */
  onSpread: () => void
  /** Toque no botão Sink (agenda com Desfazer — App.tsx). */
  onBury: () => void
  /**
   * Ação do usuário neste post (pendente na janela de Desfazer ou já
   * confirmada). Liga o `aria-pressed` do botão. De-para v3.1 F25–F26.
   */
  myAction?: 'spread' | 'bury' | null
  /** Arrastar ↑ (ou seta ↓): próximo post. Arrastar só navega. */
  onNextPost?: () => void
  /** Arrastar ↓ (ou seta ↑): post anterior. */
  onPrevPost?: () => void
  onClose: () => void
  /**
   * Rodada 2 · D4: prévia do compositor. Mesmo card do feed, mas Drift,
   * Sink, Conversa, menu, segurar, autor e alcance ficam inertes (nada
   * publica nem navega). O carrossel de partes continua funcionando.
   */
  preview?: boolean
}

export function PostViewer({
  post,
  isMine,
  pendingAction,
  custom,
  queue,
  onSpread,
  onBury,
  myAction = null,
  onNextPost,
  onPrevPost,
  onClose,
  preview = false,
}: PostViewerProps) {
  const prefs = usePrefsStore()
  // Re-renderiza quando o autor é bloqueado/silenciado (applyContentFilters
  // lê a store de moderação local sem se inscrever nela).
  useModLocalStore((s) => s.blocked.has(post.authorPub) || s.muted.has(post.authorPub))
  const hint: RenderHint = applyContentFilters(post, prefs)
  // Anel do segurar: respeita prefers-reduced-motion (WCAG 2.3.3).
  const reducedMotion = useReducedMotion() ?? false

  // Flag local: leitor pode revelar mesmo se prefs mandam blur/hide.
  // Não mexe em prefs globais — é override por post.
  const [revealed, setRevealed] = useState(!hint.blur && !hint.hide)
  // Sempre que o post muda (já que componente é reutilizado), reset.
  useEffect(() => {
    setRevealed(!hint.blur && !hint.hide)
  }, [post.id, hint.blur, hint.hide])

  const [subpostIdx, setSubpostIdx] = useState(0)
  // v3.1 leva 2: o mini-mapa (MapLibre) saiu do card; "Ver caminho deste
  // post" no menu abre o Caminho (PostPathScreen, desenhado no app).
  const [showReport, setShowReport] = useState(false)
  // Denúncia muda o feed (o post pode sair da aba). Atualizar já desmontaria
  // este card — e com ele a 13c "Denúncia enviada" — antes de a pessoa ler.
  // O feed se atualiza ao fechar a folha (ou se o card sair por outro motivo).
  const reportDirtyRef = useRef(false)
  useEffect(() => () => {
    if (reportDirtyRef.current) invalidateFeed()
  }, [])
  function closeReport() {
    setShowReport(false)
    if (reportDirtyRef.current) {
      reportDirtyRef.current = false
      invalidateFeed()
    }
  }
  // Aba Contágio: quem a pílula "↪ chegou por" mostrava quando a denúncia
  // foi aberta — o modal cita e a denúncia pune exatamente estes.
  const [reportVias, setReportVias] = useState<readonly string[]>([])
  // Aba Contágio: folha "chegou por" (gesto "não trazer mais por X")
  const [viaSheet, setViaSheet] = useState<readonly string[] | null>(null)
  const [orderOpen, setOrderOpen] = useState(false)
  // v3.1 · 02c "Por que está aqui"
  const [whyOpen, setWhyOpen] = useState(false)
  // v3.1 · 02a "Copiar link" vira "Link copiado" por 2 s
  const [linkCopied, setLinkCopied] = useState(false)
  // Rodada 2 · D5: segurar 500 ms abre o menu do post (tela 02a). Um anel
  // de 64 px enche em volta do dedo e o card vai a 98 %. Mexer > 10 px ou
  // soltar antes cancela: o anel some em 120 ms. Sai a "gota" (filtro SVG
  // sobre o card a cada quadro). Máquina pura em lib/hold-gesture.ts.
  const [hold, setHold] = useState<{ x: number; y: number; phase: HoldRingPhase } | null>(null)
  const holdFadeRef = useRef<number | null>(null)
  const holdRef = useRef<Hold | null>(null)
  if (holdRef.current === null) {
    holdRef.current = createHold<number>({
      setTimer: (fn, ms) => window.setTimeout(fn, ms),
      clearTimer: (id) => window.clearTimeout(id),
      onComplete: () => {
        setHold(null)
        navigator.vibrate?.(20)
        setShowActionsMenu(true)
      },
      onCancel: () => {
        setHold((h) => (h ? { ...h, phase: 'cancel' } : null))
        if (holdFadeRef.current !== null) window.clearTimeout(holdFadeRef.current)
        holdFadeRef.current = window.setTimeout(() => {
          holdFadeRef.current = null
          setHold((h) => (h && h.phase === 'cancel' ? null : h))
        }, HOLD_CANCEL_FADE_MS)
      },
    })
  }
  function cancelHold(e: React.PointerEvent) {
    // Só o ponteiro que começou o gesto o interrompe.
    holdRef.current?.cancel(e.pointerId)
  }
  function handleCardPointerUp(e: React.PointerEvent) {
    holdRef.current?.up(e.pointerId)
  }
  function handleCardPointerDown(e: React.PointerEvent) {
    if (preview) return
    // Segundo dedo com o gesto em curso: cancela (o anel some), não reinicia.
    const current = holdRef.current
    if (current?.active) {
      current.down(e.clientX, e.clientY, e.pointerId)
      if (!current.active) return
    }
    // Botões de toque direto (⋯, trilho, autor, alcance, ver mais) e links
    // optam fora com `data-no-longpress`.
    const target = e.target as Element | null
    if (target && target.closest && (target.closest('a') || target.closest('[data-no-longpress]'))) return
    if (e.button !== undefined && e.button !== 0) return
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    if (holdFadeRef.current !== null) {
      window.clearTimeout(holdFadeRef.current)
      holdFadeRef.current = null
    }
    setHold({ x: e.clientX - rect.left, y: e.clientY - rect.top, phase: 'filling' })
    holdRef.current?.down(e.clientX, e.clientY, e.pointerId)
  }
  function handleCardPointerMove(e: React.PointerEvent) {
    holdRef.current?.move(e.clientX, e.clientY, e.pointerId)
  }
  useEffect(
    () => () => {
      holdRef.current?.cancel()
      if (holdFadeRef.current !== null) window.clearTimeout(holdFadeRef.current)
    },
    [],
  )
  const holding = hold?.phase === 'filling'
  const [reporting, setReporting] = useState(false)
  const [pinned, setPinned] = useState<boolean | null>(null) // null = loading
  // v3.1 · 02a/02d: menu do post (folha). Abre pelo "⋯" ou segurando 500 ms.
  const [showActionsMenu, setShowActionsMenu] = useState(false)
  // Track C.4.2 — ThreadView overlay (lazy mount, on-demand)
  const [showThread, setShowThread] = useState(false)
  // Track C.6.1 — count prefetch reativo. 0 default; reage a
  // `bumpCommentCount` em events.ts quando comments novos chegam.
  // v3.1: com foto, o card é escuro: trilho e ⋯ em vidro, texto branco.
  const overImage = !!post.subposts[subpostIdx]?.imageUrl
  const commentCount = useCommentCountsStore(
    (s) => s.countByPost[post.id] ?? 0,
  )
  const isFollowing = useFollowsStore((s) => s.following.has(post.authorPub))
  // A faixa de status flutua sobre o topo do card: o "⋯" desce enquanto ela aparece.
  const bandShown = useStatusBandShown((s) => s.shown)
  const total = post.subposts.length
  const authorMeta = useUserMetadata(post.authorPub)
  const authorName =
    authorMeta?.displayName?.trim() || authorMeta?.name?.trim() || post.authorAlias || `anon…${post.authorPub.slice(-6)}`
  const authorFirst = firstName(authorName)
  const viaPub = post.arrivedVia?.[0] ?? null
  const viaMeta = useUserMetadata(viaPub ?? '')
  const viaName = viaPub ? viaMeta?.displayName?.trim() || viaMeta?.name?.trim() || `anon…${viaPub.slice(-6)}` : null
  const viaFirst = viaName ? firstName(viaName) : null
  // Alcance para a linha "Ver caminho deste post" (só ao abrir o menu).
  const [reach, setReach] = useState<{ people: number; cities: number } | null>(null)
  useEffect(() => {
    if (!showActionsMenu) return
    let alive = true
    loadPostReach(post.id)
      .then((r) => alive && setReach({ people: r.people, cities: r.cities }))
      .catch(() => alive && setReach(null))
    return () => {
      alive = false
    }
  }, [showActionsMenu, post.id])

  // [cleanup 2026-05-20] Removidas variáveis displaySpreads/displayBuries
  // /spreadActive/buryActive — eram usadas apenas pelo footer/header
  // pré-V8 (branch !embedded) já deletado. O menu/SubpostCarousel
  // consomem post.spreads/buries direto. effectiveAction reduzido se
  // necessidade reaparecer.

  // Carrega estado de pin
  useEffect(() => {
    let cancelled = false
    void db
      .get<{ n: number }>(
        `SELECT 1 AS n FROM pinned WHERE post_id = ? LIMIT 1`,
        [post.id],
      )
      .then((row) => {
        if (!cancelled) setPinned(row !== null)
      })
      .catch(() => {
        if (!cancelled) setPinned(false)
      })
    return () => {
      cancelled = true
    }
  }, [post.id])

  // v3.1 leva 6: devolve true no sucesso; o modal mostra a 13c
  // ("Denúncia enviada") e só fecha pelo "Voltar ao feed".
  async function handleReport(reason: ReportReason): Promise<boolean> {
    if (reporting) return false
    setReporting(true)
    try {
      // Aba Contágio: a denúncia é experiência ruim com o autor e com quem a
      // pílula "↪ chegou por" mostrava quando a denúncia foi aberta
      // (`reportVias`, o mesmo nome que o modal exibiu). Registro local;
      // a aba se atualiza já, sem esperar o eco do relay. O módulo (fora do
      // chunk de entrada) carrega ANTES de publicar: se a carga falhar, a
      // denúncia não sai pela metade, sem o registro que o modal prometeu.
      const { recordReport } = await import('../../lib/contagion-data')
      await reportPost({ postId: post.id, authorPub: post.authorPub, reason })
      await recordReport(post.id, post.authorPub, reportVias)
      reportDirtyRef.current = true // o feed se atualiza ao fechar (closeReport)
      return true
    } catch (err) {
      console.error('report failed', err)
      await dialog.alert(
        `Falha ao denunciar: ${err instanceof Error ? err.message : String(err)}`,
        { title: 'erro' },
      )
      return false
    } finally {
      setReporting(false)
    }
  }

  async function handleTogglePin() {
    if (pinned === null) return
    const next = !pinned
    setPinned(next)
    try {
      if (next) await pinPost(post.id)
      else await unpinPost(post.id)
    } catch (err) {
      console.error('pin toggle failed', err)
      setPinned(!next) // revert
    }
  }

  async function handleBlock() {
    const ok = await dialog.confirm(
      `Nada de ${authorFirst} aparece para você, nem os drifts. ${authorFirst} não é avisada e a ordem não muda para ninguém.\nDá para desbloquear em Configurações › Pessoas e listas.`,
      { title: `Bloquear ${authorFirst}?`, dangerous: true, okLabel: 'Bloquear' },
    )
    if (!ok) return
    try {
      await block(post.authorPub)
      onClose()
    } catch (err) {
      await dialog.alert(
        `Falha ao bloquear: ${err instanceof Error ? err.message : String(err)}`,
        { title: 'erro' },
      )
    }
  }

  async function handleMute() {
    try {
      await mute(post.authorPub)
      onClose()
    } catch (err) {
      await dialog.alert(
        `Falha ao silenciar: ${err instanceof Error ? err.message : String(err)}`,
        { title: 'erro' },
      )
    }
  }

  // V9.18 (user pedido 2026-05-14): substituir as opções nativas do
  // browser que foram suprimidas (copiar/baixar/compartilhar imagem)
  // por handlers próprios. Compartilhar post via njump.me — gateway
  // público que resolve nevent1 em qualquer cliente Nostr. Imagem via
  // Web Share API com files (mobile moderno), fallback URL share, e
  // último fallback clipboard.
  // V9.20: URL no domínio do app com `?p=<nevent>` — quem clicar abre o
  // drift direto (App.tsx consome o param); outros clientes Nostr também
  // decodificam o nevent.
  async function postUrl(): Promise<string> {
    const { neventEncode } = await import('nostr-tools/nip19')
    const { activeWriteRelays } = await import('../../lib/relays')
    const nevent = neventEncode({
      id: post.id,
      author: post.authorPub,
      kind: 9078,
      relays: activeWriteRelays().slice(0, 3),
    })
    return `${window.location.origin}/?p=${nevent}`
  }

  async function handleCopyLink() {
    try {
      await navigator.clipboard.writeText(await postUrl())
      setLinkCopied(true)
      window.setTimeout(() => setLinkCopied(false), 2000)
    } catch (err) {
      console.warn('[copy-link] falhou:', err)
      await dialog.alert('Não deu para copiar o link neste navegador.', { title: 'Copiar link' })
    }
  }

  // v3.1 · 02d — apagar o próprio post. Confirma com a consequência;
  // só sai deste aparelho depois que o pedido chega a um relay.
  async function handleDelete() {
    const ok = await dialog.confirm(DELETE_POST_CONSEQUENCE, {
      title: 'Apagar este post?',
      dangerous: true,
      okLabel: 'Apagar',
    })
    if (!ok) return
    try {
      const { deleteOwnPost } = await import('../../lib/post-deletion')
      await deleteOwnPost(post.id, post.authorPub)
      onClose()
    } catch (err) {
      await dialog.alert(
        `O pedido de remoção não chegou a nenhum relay, então o post continua. Tente de novo com conexão.\n(${
          err instanceof Error ? err.message : String(err)
        })`,
        { title: 'Não deu para apagar' },
      )
    }
  }

  // v3.1 · 02a/02c — "Não trazer mais por X" (o mesmo gesto da folha
  // "Chegou por"): local, desfaz em Configurações › Pessoas e listas.
  async function handleNoBring() {
    if (!viaPub) return
    try {
      const { setNoBring } = await import('../../lib/contagion-data')
      await setNoBring(viaPub, true)
      invalidateFeed()
    } catch (err) {
      await dialog.alert(
        `Falha: ${err instanceof Error ? err.message : String(err)}`,
        { title: 'erro' },
      )
    }
  }

  function openLens() {
    pushLayer({ id: 'sua-lente', component: SuaLenteCard, props: {} })
  }

  async function handleSharePost() {
    try {
      const url = await postUrl()
      const firstText = post.subposts[0]?.text?.slice(0, 100) ?? ''
      if (navigator.share) {
        await navigator.share({ url, title: 'drift', text: firstText })
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(url)
        await dialog.alert(`Link copiado: ${url}`, { title: 'compartilhar' })
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return
      console.warn('[share-post] falhou:', err)
    }
  }

  async function handleShareImage() {
    const current = post.subposts[subpostIdx]
    if (!current?.imageUrl) return
    try {
      const res = await fetch(current.imageUrl)
      const blob = await res.blob()
      const ext = (blob.type.split('/')[1] ?? 'jpg').replace('+xml', '')
      const file = new File(
        [blob],
        `drift-${post.id.slice(0, 8)}.${ext}`,
        { type: blob.type },
      )
      const canShareFiles = !!navigator.canShare?.({ files: [file] })
      if (canShareFiles && navigator.share) {
        await navigator.share({ files: [file] })
      } else if (navigator.share) {
        await navigator.share({ url: current.imageUrl })
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(current.imageUrl)
        await dialog.alert(`Link da imagem copiado`, { title: 'compartilhar imagem' })
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return
      console.warn('[share-image] falhou:', err)
    }
  }

  async function handleFollowToggle() {
    try {
      if (isFollowing) await unfollow(post.authorPub)
      else await follow(post.authorPub)
    } catch (err) {
      await dialog.alert(
        `Falha ao ${isFollowing ? 'deixar de seguir' : 'seguir'}: ${
          err instanceof Error ? err.message : String(err)
        }`,
        { title: 'erro' },
      )
    }
  }

  // V9.9 (user report 2026-05-09: "com 2 subposts passar pro lado não
  // está passando"). Era clamp não-circular: em idx=0 swipe→prev ficava
  // em 0 (sem feedback); em idx=last swipe→next ficava em last. Com 2
  // subposts o user sempre está numa ponta, metade dos swipes parecia
  // morta. Agora circular via modulo — consistente com onTap
  // (tap-to-advance já usava `(i + 1) % total`). Total <= 0 não acontece
  // (SwipeHandler tem disableHorizontal nesse caso, esta func não dispara).
  function next() {
    setSubpostIdx((i) => (i + 1) % total)
  }
  function prev() {
    setSubpostIdx((i) => (i - 1 + total) % total)
  }

  // ESC fecha. (SwipeHandler já cuida das setas, mas registramos ESC
  // só aqui pra evitar fechar acidental num gesto.)
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // Animação direcional Tinder-style. Entrada vem "de baixo" com um
  // discreto scale-up — sensação de "card que estava na pilha subindo
  // pra frente". Saída voa pra cima (espalhou) ou pra baixo (enterrou)
  // conforme `custom` do AnimatePresence parent. Sem `custom` (X/ESC),
  // fade out simples. V10.7 — passamos `custom` direto pros wrappers;
  // EmbeddedWrapper usa variants pra ler o custom MAIS RECENTE no exit
  // (antes era exitVariant estático, congelado em snapshot antiga →
  // direção errada ao alternar swipes).

  // v3.1 · 02a/02d — menu do post. Os itens vêm de lib/post-menu.ts.
  function renderMenu() {
    const close = () => setShowActionsMenu(false)
    const { tiles, rows } = buildPostMenu({
      isMine,
      pinned,
      isFollowing,
      authorFirst,
      viaFirst,
      reachLine: reachMenuLine(reach?.people ?? post.spreads, reach?.cities ?? 0),
      currentHasImage: !!post.subposts[subpostIdx]?.imageUrl,
      linkCopied,
    })
    // Sem nome de perfil: '' → ícone de pessoa (não "A" de "anon…").
    const initials = initialsOf(
      authorMeta ?? (post.authorAlias?.trim() ? { displayName: post.authorAlias.trim(), name: null } : null),
      post.authorPub,
    )
    const first = post.subposts[0]
    const snippet = (first?.text || '').replace(/\s+/g, ' ').trim()
    return (
      <LazyBoundary fallback={null}>
        <PostMenuSheet
          heading={isMine ? 'Seu post' : authorName}
          initials={initials}
          snippet={snippet}
          tiles={tiles}
          rows={rows}
          onClose={close}
          onTile={(key) => {
            if (key === 'copy-link') {
              void handleCopyLink()
              return // fica aberto: o bloco vira "Link copiado"
            }
            close()
            if (key === 'share') void handleSharePost()
            else if (key === 'pin') void handleTogglePin()
            else if (key === 'follow') void handleFollowToggle()
          }}
          onRow={(key) => {
            close()
            switch (key) {
              case 'path':
                openPostPath(post.id)
                break
              case 'share-image':
                void handleShareImage()
                break
              case 'why':
                setWhyOpen(true)
                break
              case 'order':
                setOrderOpen(true)
                break
              case 'no-bring':
                void handleNoBring()
                break
              case 'mute':
                void handleMute()
                break
              case 'block':
                void handleBlock()
                break
              case 'report':
                // retrato de quem a pílula mostra AGORA: é quem o modal cita e
                // quem a denúncia pune, mesmo se a aba recalcular no meio
                setReportVias(post.arrivedVia ?? [])
                setShowReport(true)
                break
              case 'delete':
                void handleDelete()
                break
            }
          }}
        />
      </LazyBoundary>
    )
  }

  // V8 embedded mode: home view, sem fixed-inset / sem role=dialog /
  // sem backdrop. ModalWrapper foi removido em Round 12 (dead code
  // pós-V8); branches `!embedded` deletadas em [cleanup 2026-05-20]
  // junto com a `embedded` prop em si (sempre era true).
  const Wrapper = EmbeddedWrapper

  // Prévia (D4): mesmo DOM do feed; as ações só não fazem nada.
  const noop = () => {}
  const inert = preview ? { 'aria-disabled': true as const, tabIndex: -1 } : {}

  return (
    <CardModeContext.Provider value={preview ? PREVIEW_MODE : FEED_MODE}>
    <Wrapper custom={custom}>
      {/* Header bulky pré-V8 (modal mode com pin/follow/mute/block/report)
          removido em [PostViewer cleanup 2026-05-20] — branch !embedded
          era dead code desde V8 (todos call sites passam embedded=true).
          Ações secundárias ficam no menu do post (02a). */}

      {/* Conteúdo com gestos — V3.1 card stack: 2 cards atrás (próximos
          da fila). Aria-hidden — visual puro. */}
      <div
        className="relative flex-1"
        onPointerDown={handleCardPointerDown}
        onPointerMove={handleCardPointerMove}
        onPointerUp={handleCardPointerUp}
        onPointerCancel={cancelHold}
        onPointerLeave={cancelHold}
      >
        {/* Rodada 2 · D5: anel em volta do dedo (só transform, opacity e
            stroke-dashoffset). */}
        {hold && <HoldRing x={hold.x} y={hold.y} phase={hold.phase} reduced={reducedMotion} />}
        {/* Região viva sempre montada: só o texto muda (montar junto com o
            texto faz leitores de tela perderem o aviso). */}
        <span className="sr-only" aria-live="polite">
          {holding ? 'segure para abrir o menu do post' : ''}
        </span>
        {/* V11 — botões do header (⋮ ações + 💬 comments + 🗺 mapa).
            Absolute top-right do card area, z-30 pra ficar acima do
            SwipeHandler. onClick stopPropagation pra evitar conflito
            com swipe gesture.
            [PostViewer cleanup 2026-05-20] — wrap `{embedded && ...}`
            removido; embedded sempre true, render incondicional. */}
        <>
            {/* v3.1: "⋯" abre o menu do post (o mesmo do segurar 500 ms). */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                if (preview) return
                setShowActionsMenu((v) => !v)
              }}
              onPointerEnter={preloadPostSheets}
              onFocus={preloadPostSheets}
              {...inert}
              className={`absolute right-2.5 ${bandShown ? 'top-[56px]' : 'top-2.5'} z-30 flex h-11 w-11 items-center justify-center rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text ${
                overImage ? 'bg-black/40 text-white backdrop-blur-md' : 'text-drift-muted hover:text-drift-text'
              }`}
              aria-label={showActionsMenu ? 'fechar menu do post' : 'menu do post'}
              aria-expanded={showActionsMenu}
              data-no-longpress="true"
            >
              {showActionsMenu ? <Icon name="fechar" size={20} /> : <Icon name="mais" size={22} />}
            </button>
            {orderOpen && (
              <LazyBoundary fallback={null}>
                <OrderSheet
                  terms={{
                    spreads: post.spreads,
                    comments: commentCount,
                    createdAt: post.createdAt,
                    now: Math.floor(Date.now() / 1000),
                  }}
                  onClose={() => setOrderOpen(false)}
                />
              </LazyBoundary>
            )}
            {/* v3.1 (01a/01b): trilho à direita — Drift (vermelho, a única
                ação cheia), Sink e Conversa, 50 px com rótulo. O toque em
                Drift/Sink agenda com Desfazer de 5 s (UndoToast). */}
            <div
              className="absolute bottom-[22px] right-2.5 z-30 flex flex-col gap-3"
              data-no-longpress="true"
              data-testid="drift-sink-bar"
            >
              <RailButton
                label={myAction === 'spread' ? 'Drift dado' : 'Drift'}
                ariaLabel={myAction === 'spread' ? 'Drift dado' : 'Drift'}
                pressed={myAction === 'spread'}
                disabled={pendingAction !== null}
                overImage={overImage}
                tone="red"
                inert={preview}
                onClick={preview ? noop : onSpread}
              >
                <Icon name="drift" size={26} />
              </RailButton>
              <RailButton
                label="Sink"
                ariaLabel={myAction === 'bury' ? 'Sink dado' : 'Sink'}
                pressed={myAction === 'bury'}
                disabled={pendingAction !== null}
                overImage={overImage}
                inert={preview}
                onClick={preview ? noop : onBury}
              >
                <Icon name="sink" size={24} />
              </RailButton>
              <RailButton
                label="Conversa"
                ariaLabel={`Conversa${commentCount > 0 ? ` (${commentCount} ${commentCount === 1 ? 'comentário' : 'comentários'})` : ''}`}
                overImage={overImage}
                badge={commentCount > 0 ? commentCount : undefined}
                inert={preview}
                onClick={preview ? noop : () => setShowThread(true)}
              >
                <Icon name="conversa" size={22} />
              </RailButton>
            </div>
        </>
        {queue && queue.next && (
          <>
            {/* Shadow stack (Tinder-style fila). Round 4 Fase A: usa
                constants exported de DriftCard primitive (variant
                shadow-stack). Inset-x-4/top-4/bottom-4 preserva margem
                visual do PostViewer (DriftCard helpers usam inset-0
                puro; aqui há margem do header/footer). */}
            <div
              aria-hidden="true"
              className={`${DRIFT_CARD_SHADOW_BACK_CLASS} inset-x-4 top-4 bottom-4 inset-auto`.replace('inset-0', '')}
              style={{ transform: 'translateY(14px) scale(0.92)', opacity: 0.18 }}
            />
            <div
              aria-hidden="true"
              className={`${DRIFT_CARD_SHADOW_MID_CLASS} inset-x-4 top-4 bottom-4 inset-auto`.replace('inset-0', '')}
              style={{ transform: 'translateY(7px) scale(0.96)', opacity: 0.4 }}
            />
          </>
        )}
        <SwipeHandler
          // De-para v3.1 F25–F26: arrastar ↑ ↓ só navega entre posts.
          // Drift e Sink saem só pelos botões com rótulo (abaixo).
          // Prévia (D4): o compositor não passa onNextPost/onPrevPost.
          onUp={onNextPost}
          onDown={onPrevPost}
          onPrev={total > 1 ? prev : undefined}
          onNext={total > 1 ? next : undefined}
          // V9.13 (user feedback 2026-05-09: "swipe é o que avança, não
          // o click"): onTap não avança mais subpost. Antes ele empilhava
          // duas responsabilidades no mesmo gesto (advance + reveal CW)
          // e disputava com o onClick do Image button (lightbox), criando
          // bugs cruzados em cada tuning de swipe. Agora:
          //   - swipe horizontal → onPrev/onNext (Framer drag)
          //   - tap em segment da Instagram bar → onSelect(idx)
          //   - tap na imagem → double-tap counter abre lightbox
          //   - tap em área neutra com CW blurred → reveal
          // Sem tap-to-advance.
          onTap={
            !revealed
              ? () => setRevealed(true)
              : undefined
          }
          disableHorizontal={total <= 1}
        >
          {/* Rodada 2 · D5: enquanto segura, o card vai a 98 % (só
              transform). Com "menos movimento", não encolhe. */}
          <div
            data-testid="post-card-body"
            className="relative h-full w-full bg-drift-surface"
            style={{
              transform: holding && !reducedMotion ? 'scale(0.98)' : undefined,
              transition: reducedMotion ? undefined : `transform ${holding ? 500 : 120}ms linear`,
            }}
          >
            <div
              className={`h-full w-full transition-[filter] duration-200 ${
                !revealed ? 'pointer-events-none blur-xl' : ''
              }`}
              // Fechado pelo aviso: o borrão só esconde dos olhos. Sem isto o
              // leitor de tela lia o spoiler e o Tab entrava no conteúdo.
              aria-hidden={!revealed || undefined}
              // @ts-expect-error -- inert é atributo HTML válido; React 18 não tipa
              inert={!revealed ? '' : undefined}
            >
              {/* Bloqueado: nem renderiza o conteúdo (só borrar deixava o
                  texto no DOM até o feed se refazer). */}
              {hint.modReason !== 'blocked' && (
                <ContagionViaContext.Provider value={setViaSheet}>
                  <SubpostCarousel
                    subposts={post.subposts}
                    index={subpostIdx}
                    post={post}
                    onSelect={setSubpostIdx}
                  />
                </ContagionViaContext.Provider>
              )}
            </div>

            {!revealed && (
              <ContentWarningGate
                reason={hint.reason}
                {...(hint.modReason ? { modReason: hint.modReason } : {})}
                onShow={() => setRevealed(true)}
                {...(onNextPost ? { onSkip: onNextPost } : {})}
              />
            )}
          </div>
        </SwipeHandler>
      </div>

      {/* Footer pré-V8 (modal mode com botões ↑/↓ + comments + counts)
          removido em [PostViewer cleanup 2026-05-20] — branch !embedded
          era dead code desde V8 (swipe é único input no home view;
          o menu do post cobre as ações secundárias). */}

      {/* v3.1 · 02a/02d — menu do post (folha). */}
      <AnimatePresence>
        {showActionsMenu && !preview && renderMenu()}
      </AnimatePresence>

      {/* v3.1 · 02c — Por que está aqui */}
      <AnimatePresence>
        {whyOpen && (
          <LazyBoundary fallback={null}>
            <WhyHereSheet
              postId={post.id}
              authorPub={post.authorPub}
              authorFirst={authorFirst}
              viaPub={viaPub}
              viaName={viaFirst}
              onOpenLens={() => {
                setWhyOpen(false)
                openLens()
              }}
              onNoBring={() => {
                setWhyOpen(false)
                void handleNoBring()
              }}
              onClose={() => setWhyOpen(false)}
            />
          </LazyBoundary>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {viaSheet && (
          <LazyBoundary fallback={<DriftSkeleton variant="card" />}>
            <ContagionViaSheet vias={viaSheet} onClose={() => setViaSheet(null)} />
          </LazyBoundary>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showReport && (
          <LazyBoundary fallback={<DriftSkeleton variant="card" />}>
            <ReportModal
              post={post}
              vias={reportVias}
              pending={reporting}
              onSubmit={handleReport}
              onClose={closeReport}
            />
          </LazyBoundary>
        )}
      </AnimatePresence>

      {/* Track C.4.2 — ThreadView overlay (acima de tudo, z-60).
          Lazy mount: só renderiza quando showThread=true. Cleanup ao
          fechar libera subscribe (refcount em comments.ts). */}
      <AnimatePresence>
        {showThread && !preview && (
          <LazyBoundary fallback={<DriftSkeleton variant="card" />}>
            <ThreadView
              postId={post.id}
              postAuthorPub={post.authorPub}
              post={post}
              onClose={() => setShowThread(false)}
            />
          </LazyBoundary>
        )}
      </AnimatePresence>

    </Wrapper>
    </CardModeContext.Provider>
  )
}

const PREVIEW_MODE = { preview: true }
const FEED_MODE = { preview: false }


// ─── Wrapper (embedded mode) ─────────────────────────────────────────

interface WrapperProps {
  children: React.ReactNode
  // V10.7 — `custom` (direção da exit-action). Optional porque
  // PostViewerProps.custom também é optional (X/ESC close sem direção).
  // EmbeddedWrapper trata `undefined` como fade simples via variants.
  custom?: QueueExitDir
}

// ModalWrapper removido em [59741c6] (Round 12 2026-05-17): dead code
// pós-V8 home-view transition. Único call site (App.tsx PostViewer)
// passa `embedded` → branch ModalWrapper jamais executou em produção.
// Manter exit branches em render path por enquanto (cleanup separado
// se justificar); o que ia trigger conformance role="dialog" + fixed-
// inset-z-50 fora de allowlist sumiu junto. Allowlist OVERLAY_LEGACY
// ratchet: 2 → 1 entry restante (ThreadView tree exceção).

/**
 * V8 embedded mode: PostViewer como home view (não modal). Sem
 * fixed-inset (parent provê layout flex), sem role=dialog, sem
 * backdrop. Anima exit direcional (Tinder-style "voa pra cima/baixo")
 * quando custom='up'|'down'.
 *
 * V10.7 (user report 2026-05-15: "alternando up/down a animação buga,
 * sai rápido e às vezes na direção contrária"). Causa: `exit` era um
 * OBJETO ESTÁTICO computado em PostViewer render. Quando user alterna
 * direção, o PostViewer antigo já foi renderizado com a direção
 * ANTERIOR — seu exit prop ficou congelado nessa snapshot. Framer usa
 * o exit do snapshot durante exit, mesmo que a direção atual seja
 * outra → card sai pra direção errada. Fix: trocar pra `variants`
 * com funções que recebem `custom`. AnimatePresence passa o `custom`
 * MAIS RECENTE pra essas funções durante exit (mesmo que o motion.div
 * tenha sido renderizado com snapshot antigo). Pattern idêntico ao
 * SubpostCarousel slideVariants.
 */
function EmbeddedWrapper({ children, custom }: WrapperProps) {
  const reduced = useReducedMotion() ?? false
  // V9.6: emphasis 320ms percebido como "saindo muito rápido" pelo
  // user em swipe vertical (spread/bury). swap (500/750ms ease-out-
  // quart) dá sensação papel-no-deck. User feedback 2026-05-09.
  const transition = reduced ? { duration: 0 } : MOTION.swap
  // Variants com fechamento em `reduced`. Funções (não objetos) garantem
  // que Framer chama-as no momento do exit COM o custom da
  // AnimatePresence (não com o que estava congelado na snapshot).
  // V9.23 direção: exit ↑ (spread) → próximo entra de baixo (y=+20);
  // exit ↓ (bury) → próximo entra de cima (y=-20). `none` (X/ESC) só
  // fade. Lógica equivalente a computeInitialFromExit mas inline pra
  // variants pattern (não precisa converter dir → exit obj → initial).
  type Dir = 'up' | 'down' | undefined
  const variants = {
    initial: (c: Dir) => {
      if (reduced) return { opacity: 0 }
      const enterFromAbove = c === 'down' // bury → entry de cima
      return { opacity: 0, scale: 0.96, y: enterFromAbove ? -20 : 20 }
    },
    animate: reduced
      ? { opacity: 1 }
      : { opacity: 1, scale: 1, y: 0 },
    exit: (c: Dir) => {
      if (!c) return { opacity: 0 }
      return c === 'up'
        ? { y: '-110%', opacity: 0, scale: 0.95 }
        : { y: '110%', opacity: 0, scale: 0.95 }
    },
  }
  return (
    <m.div
      custom={custom}
      variants={variants}
      initial="initial"
      animate="animate"
      exit="exit"
      transition={transition}
      className="relative flex h-full w-full flex-col overflow-hidden"
    >
      {children}
    </m.div>
  )
}


/** Botão do trilho v3.1: círculo de 50 px + rótulo de 11 px embaixo. */
function RailButton({
  label,
  ariaLabel,
  pressed,
  disabled,
  overImage,
  tone,
  badge,
  inert,
  onClick,
  children,
}: {
  label: string
  ariaLabel: string
  pressed?: boolean
  disabled?: boolean
  overImage: boolean
  tone?: 'red'
  badge?: number
  /** Prévia (D4): mesmo visual, sem foco nem efeito. */
  inert?: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  // Drift dado (item 1 da revisão de UX): cores invertidas + selo de
  // check + rótulo "Drift dado", como o "Repostado" do Threads/X. Só o
  // anel em volta do vermelho passava despercebido.
  const doneRed = tone === 'red' && pressed
  const circle =
    tone === 'red'
      ? pressed
        ? 'bg-drift-surface text-drift-red shadow-[inset_0_0_0_2.5px_var(--drift-red)]'
        : 'bg-drift-red text-drift-on-red'
      : pressed
      ? 'bg-drift-text text-drift-bg'
      : overImage
      ? 'bg-black/40 text-white backdrop-blur-md'
      : 'bg-drift-surface text-drift-text shadow-[inset_0_0_0_1.5px_var(--drift-line)]'
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      disabled={disabled}
      aria-pressed={pressed}
      aria-label={ariaLabel}
      {...(inert ? { 'aria-disabled': true, tabIndex: -1 } : {})}
      className="group relative flex flex-col items-center gap-1 rounded-2xl focus:outline-none disabled:opacity-60"
      style={{ touchAction: 'manipulation' }}
    >
      <span
        className={`flex h-[50px] w-[50px] items-center justify-center rounded-full transition-transform group-active:scale-95 group-focus-visible:ring-2 group-focus-visible:ring-drift-text ${circle}`}
      >
        {children}
      </span>
      {doneRed && (
        <span
          aria-hidden="true"
          data-testid="drift-done-check"
          className="absolute -right-1 top-[30px] flex h-[22px] w-[22px] items-center justify-center rounded-full bg-drift-red text-drift-on-red ring-2 ring-drift-surface"
        >
          <Icon name="check" size={14} strokeWidth={3} />
        </span>
      )}
      {badge !== undefined && (
        <b className="absolute -right-1.5 -top-1 flex h-5 min-w-[22px] items-center justify-center rounded-[10px] bg-drift-text px-[5px] font-mono text-[11px] font-semibold text-drift-bg">
          {badge}
        </b>
      )}
      <span
        aria-hidden="true"
        className={`whitespace-nowrap text-[11px] font-semibold ${
          overImage
            ? 'text-white/90 [text-shadow:0_1px_3px_rgba(0,0,0,.5)]'
            : doneRed
            ? 'text-drift-text'
            : 'text-drift-muted'
        }`}
      >
        {label}
      </span>
    </button>
  )
}
