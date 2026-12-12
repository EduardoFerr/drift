import { lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { OPEN_PROFILE_EVENT } from './lib/open-profile'
import { FeedCardFrame } from './components/Feed/FeedCardFrame'
import { AnimatePresence, m, useReducedMotion } from 'framer-motion'
import { OPTIMISTIC_TIMEOUT_MS, FEED_SNAPSHOT_STALE_MS } from './config/constants'
import {
  getCurrentLocation,
  getLastFailureReason,
  warmUpGpsLocation,
  type GeolocationFailureReason,
} from './lib/geolocation'
import { parseDeepLinkSearch, cleanDeepLinkParams, hasDeepLinkParams } from './lib/deep-link'
import { createPost, spreadPost, buryPost, PublishFailedError } from './lib/protocol'
import { getMyAction, markFeedSeen, refreshFeed, setFeedTab, useFeedStore } from './lib/feed'
import { useFollowsStore } from './lib/follows'
import {
  advanceCursor,
  retreatCursor,
  exitAtEnd,
  initialAnchor,
  resolveCursorIdx,
  setCursorByIndex,
  type FeedCursor,
} from './lib/feed-cursor'
import { FeedTabs, type FeedTab } from './components/Feed/FeedTabs'
import {
  startBoot,
  useBootStore,
} from './lib/bootstrap'
import { getPrefs, usePrefsStore } from './lib/prefs'
import {
  createDeferredAction,
  type DeferredAction,
  type DeferredKind,
  type PendingDeferred,
} from './lib/deferred-action'
import { decideShortcut, isTextField } from './lib/drift-shortcuts'
import { UndoToast, ShortcutConfirmPopover, DriftSentToast, type DriftSent } from './components/Feed/UndoToast'
import { driftCountsInReach } from './lib/vote-rules'
import { StatusBand } from './components/Feed/StatusBand'
import { useMyActions, dropSunkOverlay } from './components/Feed/useMyActions'
import { Icon, Wordmark } from './components/Brand/Brand'
import {
  DeepLinkWaiting,
  FeedCardSkeleton,
  FeedState,
  FollowSuggestions,
  PrimaryAction,
  SecondaryAction,
  TAB_LABEL,
} from './components/Feed/FeedStates'
import { useUserWeight } from './hooks/useUserWeight'
import { useInstallPrompt } from './hooks/useInstallPrompt'
import { setCompact, useViewModeStore } from './lib/view-mode'
import { PostViewer } from './components/Post/PostViewer'
// V10.10 — GpsErrorBanner lazy (Lighthouse unused-js audit). Banner só
// renderiza quando getCurrentLocation falha durante spread/bury. Boot
// não precisa do componente em memória. Economia: ~9 KB raw / ~2 KB gz
// no entry chunk.
const GpsErrorBanner = lazy(() =>
  import('./components/UI/GpsErrorBanner').then((m) => ({
    default: m.GpsErrorBanner,
  })),
)
import { MultiTabModal } from './components/UI/MultiTabModal'
// V10.11 — UpdatePrompt + DialogHost lazy (Lighthouse unused-js audit).
// UpdatePrompt só renderiza quando virtual:pwa-register sinaliza nova
// versão (raríssimo). DialogHost é singleton portal — só renderiza
// dentro de Suspense ao primeiro `dialog.show()`. Economia conjunta:
// ~9 KB raw / ~3 KB gz no entry chunk.
const UpdatePrompt = lazy(() =>
  import('./components/UI/UpdatePrompt').then((m) => ({
    default: m.UpdatePrompt,
  })),
)
const DialogHost = lazy(() =>
  import('./components/UI/DialogHost').then((m) => ({
    default: m.DialogHost,
  })),
)
// Aviso "Tempo acelerado ×N" (VITE_DRIFT_TIME_SCALE). Só existe em dev: no
// build de produção `DEV` é false e o import some do bundle.
const TimeScaleBadge = import.meta.env.DEV
  ? lazy(() =>
      import('./components/UI/TimeScaleBadge').then((m) => ({
        default: m.TimeScaleBadge,
      })),
    )
  : null
// v3.1 leva 3 (17b): uma sugestão por vez (instalar → relays → lente).
const SuggestionSlot = lazy(() =>
  import('./components/Suggest/SuggestionSlot').then((m) => ({
    default: m.SuggestionSlot,
  })),
)
const InstallSheet = lazy(() =>
  import('./components/Suggest/InstallSheet').then((m) => ({
    default: m.InstallSheet,
  })),
)
import { BootScreen } from './components/Boot/BootScreen'
import { openOutboxScreen } from './components/Outbox/outbox-layer'
import { QueuedNotice, type QueuedReason, type QueuedWhat } from './components/Outbox/QueuedNotice'
import { OPEN_PATH_EVENT } from './components/Post/ReachPill'
import { useOutboxStore } from './lib/outbox'
import { listenForTabTakeover } from './components/Boot/tab-takeover'
import { dialog } from './lib/dialog'
import { pushLayer, popLayer, replaceLayer, useLayerStack } from './lib/layer-stack'
import { activeSection, goHome, openSection } from './lib/nav-sections'
import { NavBar } from './components/UI/NavBar'
import { HintChip } from './components/UI/HintChip'
import { getHintRule } from './lib/guidance-hints'
import { LayerRenderer } from './components/UI/LayerRenderer'
import { LazyBoundary } from './components/UI/LazyBoundary'
import { DriftSkeleton } from './components/UI/DriftSkeleton'

// Round CWV-2 §3.2 — Lazy boundaries pra todos os modal/overlay roots
// que NÃO entram no first paint do feed. Reduz entry chunk em ~86 KB
// (Ted RFC §2.1 estimate). Cada um vira chunk próprio com hash dedicado;
// LazyBoundary (Suspense + ErrorBoundary) trata fetch failure.
//
// SettingsCards exporta 6 componentes — `lazy()` precisa default export
// shape, então wrapping individual via `.then(m => ({ default: m.X }))`.
const LocationCard = lazy(() =>
  import('./components/Settings/SettingsCards').then((m) => ({ default: m.LocationCard })),
)
const NetworkModeCard = lazy(() =>
  import('./components/Settings/SettingsCards').then((m) => ({ default: m.NetworkModeCard })),
)
const DiagnosticScreen = lazy(() => import('./components/Settings/DiagnosticScreen').then((m) => ({ default: m.DiagnosticScreen })))
const GuideCard = lazy(() =>
  import('./components/Settings/GuideCard').then((m) => ({ default: m.GuideCard })),
)
const OnboardingOverlay = lazy(() =>
  import('./components/Onboarding/OnboardingOverlay').then((m) => ({
    default: m.OnboardingOverlay,
  })),
)
const ProfileScreen = lazy(() =>
  import('./components/Profile/ProfileModal').then((m) => ({ default: m.ProfileScreen })),
)
const IdentityPanel = lazy(() =>
  import('./components/Identity/IdentityPanel').then((m) => ({ default: m.IdentityPanel })),
)
const ComposeOverlay = lazy(() =>
  import('./components/Create/ComposeOverlay').then((m) => ({ default: m.ComposeOverlay })),
)
import {
} from './components/UI/Icons'
// v3.1 leva 5: Mapa (SVG local, sem tiles), Atividade e Caminho do post.
const MapScreen = lazy(() => import('./components/Map/MapScreen').then((m) => ({ default: m.MapScreen })))
const SettingsHome = lazy(() =>
  import('./components/Settings/SettingsHome').then((m) => ({ default: m.SettingsHome })),
)
const ActivityScreen = lazy(() =>
  import('./components/Activity/ActivityScreen').then((m) => ({ default: m.ActivityScreen })),
)
const PostPathScreen = lazy(() =>
  import('./components/Path/PostPathScreen').then((m) => ({ default: m.PostPathScreen })),
)
// V_2026-05-22 — MapExplainerCard via long-press 3s no botão MAPA da NavBar.
// Perf (entry ≤ 250 KB): virou lazy — cresceu para ~11 KB com a legenda
// da leva 5. Pré-carregado em ocioso após a 1ª pintura, então os 3 s do
// long-press encontram o chunk pronto (a camada ainda tem esqueleto fixo
// no LayerRenderer como reserva, sem CLS).
const MapExplainerCard = lazyWithPreload(() =>
  import('./components/Feed/MapExplainerCard').then((m) => ({ default: m.MapExplainerCard })),
)
preloadWhenIdle(MapExplainerCard.preload)
import type { MapExplainerContext } from './components/Feed/MapExplainerCard'
import { lazyWithPreload, preloadWhenIdle } from './lib/lazy-preload'
import type {
  DriftIdentity,
  LocationGranularity,
  Post,
  Subpost,
  ContentWarning,
} from './types/drift'

// SlimModeHint removido 2026-05-29 (user: toast ruído). Gesto slim
// (long-press 2s) é auto-explicativo; o aria-live do PostViewer já
// anuncia "soltando para sair do modo slim" pro leitor de tela.

function App() {
  const boot = useBootStore()
  const allPosts = useFeedStore((s) => s.posts)
  // SINK session hide (Satoshi devsec fix 2026-05-20):
  // Posts que o user afundou (↓) nesta sessão são escondidos do stack
  // ATÉ a próxima reload. Pré-fix o post sumia do view atual via
  // advanceCursor mas reaparecia em jump-to-top/EndOfFeed.onBack
  // (porque continuava no `posts` array). Promessa do guia-do-usuario:
  // "Você não precisa ver de novo." — agora cumprida.
  //
  // Por que session-only (não persisted): bury já é evento Nostr 9080
  // público — SoT canônico está nos relays + SQLite. Estado "já vi e
  // afundei agora" é puramente UI ephemera; persistir seria schema
  // bump sem ganho real (refresh é "reset" intencional do user).
  // Manifesto §28 (privacy mínima) — sem dado novo gravado.
  const [sessionBuriedIds, setSessionBuriedIds] = useState<Set<string>>(
    () => new Set(),
  )
  const posts = useMemo(
    () => allPosts.filter((p) => !sessionBuriedIds.has(p.id)),
    [allPosts, sessionBuriedIds],
  )
  const feedLoaded = useFeedStore((s) => s.loaded)
  const userWeight = useUserWeight(boot.identity?.npub ?? null)
  const installPrompt = useInstallPrompt()
  // Slim mode (2026-05-17): toggled via long-press 5s no PostViewer.
  // Esconde NavBar bottom + HomeHeader top, card ocupa toda viewport.
  const slimMode = useViewModeStore((s) => s.slim)
  const compactMode = usePrefsStore((s) => s.compact_mode)
  useEffect(() => setCompact(compactMode), [compactMode])
  // V-6 (2026-05-29): reduced-motion pro fade do GpsErrorBanner flutuante
  // (WCAG 2.3.3 — suprime slide-y, mantém opacity curta).
  const gpsBannerReducedMotion = useReducedMotion() ?? false

  // v3.1 leva 3 (14b): "Abrir sem conexão" com banco e chave prontos.
  const [openedOffline, setOpenedOffline] = useState(false)

  const onboardingDone = usePrefsStore((s) => s.onboarding_done)
  const locationGranularity = usePrefsStore((s) => s.location_granularity)
  // B4 fix 2026-05-22: NavBar deve sumir quando QUALQUER overlay
  // fullscreen estiver aberto (Settings, LocationCard, MapView, etc.).
  // Antes só sumia em 'map' explicitamente — com Settings aberto, o user
  // ainda via os botões MAPA/CONFIG na bottom-nav (modal não cobre
  // 100% da altura visualmente?), e click ali navegava errado (passava
  // pelo modal pro NavBar embaixo? não — z-index ok, mas user
  // confundia itens internos do modal "location" com bottom-nav).
  // Tirar NavBar de cena quando overlay aberto remove a ambiguidade:
  // só há uma "lista de ações" visível por vez.
  // v3.1: uma seção da barra (Mapa/Atividade/Perfil) sozinha deixa a barra
  // visível; qualquer camada por cima dela (folha, tela cheia) esconde.
  const overlayOpen = useLayerStack(
    (s) => s.layers.length > 0 && !(s.layers.length === 1 && activeSection(s.layers) !== 'home'),
  )

  const [publishing, setPublishing] = useState(false)
  // UX v3.1 item 2: aviso discreto quando o post vai para a fila (sem modal).
  const [queuedReason, setQueuedReason] = useState<QueuedReason | null>(null)
  const [queuedWhat, setQueuedWhat] = useState<QueuedWhat>('post')
  const clearQueuedNotice = useCallback(() => setQueuedReason(null), [])
  const [pending, setPending] = useState<Record<string, 'spread' | 'bury'>>({})
  // Última ação confirmada do user atual por post — semântica "última ação
  // vale" (manifesto §23 — Mudança de opinião). Populado a partir do SQLite
  // sempre que `posts` ou identity mudam. UI usa pra:
  //   1. Destacar o botão correspondente (verde forte / vermelho forte)
  //   2. No-op silencioso se user clicar na ação que já fez (evita duplicar
  //      eventos no banco e nos relays)
  // Não impede ação oposta — user PODE mudar de opinião; scoring atualizado
  // (src/lib/scoring.ts) só considera a última ação líquida.
  // Mapa em useMyActions (abaixo de `deepLinkedPost`): inclui o post aberto
  // por cima do feed (bug B5).
  // De-para v3.1 F25–F26: Drift e Sink só por botão, com Desfazer de 5 s.
  // O toque agenda; a assinatura só sai depois da janela (deferred-action).
  const deferredPostsRef = useRef(new Map<string, Post>())
  const deferredRunRef = useRef<(kind: DeferredKind, postId: string) => void>(() => {})
  const [pendingDeferred, setPendingDeferred] = useState<PendingDeferred | null>(null)
  // Item 1 da revisão de UX: "Drift enviado" depois da janela de Desfazer.
  const [driftSent, setDriftSent] = useState<DriftSent | null>(null)
  const deferredRef = useRef<DeferredAction | null>(null)
  if (!deferredRef.current) {
    deferredRef.current = createDeferredAction({
      run: (kind, postId) => deferredRunRef.current(kind, postId),
      onUndo: (p) => deferredPostsRef.current.delete(p.postId),
      onChange: setPendingDeferred,
    })
  }
  // F113–F114: D/S abrem "Dar drift? Enter confirma · Esc cancela".
  const [shortcutConfirm, setShortcutConfirm] = useState<'spread' | 'bury' | null>(null)
  const keyboardShortcuts = usePrefsStore((s) => s.keyboard_shortcuts)
  const layerCount = useLayerStack((s) => s.layers.length)
  // v3.1 leva 6: Ajustes (09). Abre por cima do que estiver aberto.
  function openSettings(): void {
    pushLayer({
      id: 'settings',
      component: SettingsHome,
      props: {
        identity: boot.identity,
        onOpenOutbox: openOutboxScreen,
        onOpenInstall: () =>
          pushLayer({ id: 'install', component: InstallSheet, props: { install: installPrompt }, parent: 'settings' }),
        installAvailable: installPrompt.available,
      },
    })
  }
  // "Meu perfil": o botão Perfil da barra e o toque no próprio nome (card,
  // `?u=` com a própria chave) seguem este mesmo caminho — uma seção só,
  // nunca um segundo "meu perfil" empilhado.
  function openMyProfile(): void {
    if (!boot.identity) {
      openSettings()
      return
    }
    openSection({
      id: 'profile',
      component: ProfileScreen,
      props: {
        identity: boot.identity,
        variant: 'tab',
        onOpenSettings: openSettings,
        // Os posts da grade do próprio perfil abrem o post (antes: desativados).
        onOpenPost: (postId: string) => {
          void import('./lib/feed').then(async ({ getPostById }) => {
            const post = await getPostById(postId)
            if (!post) return
            // Revisão A4: fecha o Perfil (como no perfil de outra pessoa),
            // senão o post abre por baixo dele e nada muda na tela.
            popLayer({ id: 'profile' })
            setDeepLinkedPost(post)
          })
        },
      },
    })
  }
  const navSection = useLayerStack((s) => activeSection(s.layers))
  // GPS capture pode demorar até 8s (timeout de getCurrentLocation). Sem
  // feedback, parece travado. Trackeamos quais postIds estão capturando
  // pra UI mostrar "📍 capturando…" ao lado do ↑/↓ pendente. Set ao invés
  // de Record porque é só um boolean por id. publishing usa o mesmo
  // mecanismo via key especial '__publish__' (não colide com event.id hex).
  const [gpsCapturing, setGpsCapturing] = useState<Set<string>>(new Set())
  const [showCreate, setShowCreate] = useState(false)
  // Algum painel cobre o feed: camada (seção, folha, tela cheia) ou o Novo drift.
  const feedCovered = layerCount > 0 || showCreate

  // v3.1 leva 3 (14d): "Usar aqui" em outra aba pede para esta parar.
  useEffect(() => {
    if (boot.step !== 'ready') return
    return listenForTabTakeover()
  }, [boot.step])
  // V9.20 / V10.9 — post linkado via `?p=<nevent>`. Compartilhamento
  // (share menu → URL ?p=) faz user chegar nesse post como CARD ATUAL
  // do home view (V8 embedded UX). Antes (V9.20-V10.8) renderizava em
  // modal mode V7 sobre o feed — visualmente parecia "outro app".
  // V10.9: deepLinkedPost passa a OVERLAYAR o cursor do feed em
  // `currentPost`, com mesma UX (swipe, ⋮, fan, long-press, slide).
  // Quando user swipa (spread/bury), overlay é limpo e cursor do feed
  // continua intocado. Se o post já está no feed, dedup repositioning
  // cursor em vez de overlay (ver effect de boot).
  const [deepLinkedPost, setDeepLinkedPost] = useState<Post | null>(null)
  const [myActions, markMyAction] = useMyActions(posts, deepLinkedPost, boot.identity?.npub ?? null, getMyAction)
  // Rodada 2, item 3: id do post que você acabou de publicar, até ele
  // virar o card atual. Ver o efeito "foco no post publicado" abaixo.
  const [focusAfterPublish, setFocusAfterPublish] = useState<string | null>(null)
  const focusStartedAtRef = useRef(0)

  // Banner de erro GPS (Lily 29-04): user habilita location_granularity
  // mas browser bloqueia silenciosamente. Trackeamos timestamp da última
  // falha + motivo. Banner visível se < 60s, não-dismissed, granularity
  // ativo. sessionStorage persiste dismiss durante a sessão sem poluir
  // localStorage (some quando aba fecha).
  const [gpsFailedAt, setGpsFailedAt] = useState<number | null>(null)
  const [gpsFailReason, setGpsFailReason] =
    useState<Exclude<GeolocationFailureReason, null> | null>(null)
  const [gpsBannerDismissed, setGpsBannerDismissed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false
    return window.sessionStorage.getItem('drift:gps-banner-dismissed') === '1'
  })
  // Tick force-refresh do banner pra ele sumir após 60s sem precisar de
  // outro evento. setInterval barato; pode pausar quando banner não está
  // visível, mas custo é desprezível.
  const [, setBannerTick] = useState(0)
  useEffect(() => {
    if (gpsFailedAt === null) return
    const id = setInterval(() => setBannerTick((t) => t + 1), 5_000)
    return () => clearInterval(id)
  }, [gpsFailedAt])

  // Viewer-as-queue (Tinder-like): rastreamos o postId visível no viewer.
  // Ao espalhar/enterrar, avançamos pro próximo post da fila com animação
  // direcional. `viewerExitDir` informa pro PostViewer pra qual lado
  // animar a saída (up = espalhou, down = enterrou).
  // V8: modal viewer (viewerPostId/viewerExitDir) removido — home view
  // embedded substituiu o paradigma "tap to open" + "queue como modal".

  // Onboarding aparece se ainda não foi feito. `loadPrefs` em bootstrap
  // garante que o prefs store já reflete o estado real do SQLite quando
  // o boot fica ready.
  useEffect(() => {
    if (boot.step !== 'ready') return
    if (!onboardingDone) pushLayer({
      id: 'onboarding',
      component: OnboardingOverlay,
      dismiss: [],
      props: {
        onOpenIdentity: (tab?: 'backup' | 'import') => {
          popLayer({ id: 'onboarding' })
          // O painel precisa da identidade (sem ela, quebra em nsecBech32).
          // "Já tenho uma chave" abre direto a aba Importar (UX v3.1, item 9).
          const identity = useBootStore.getState().identity
          if (identity) pushLayer({ id: 'identity', component: IdentityPanel, props: { identity, initialTab: tab ?? 'backup' } })
        },
      },
    })
  }, [boot.step, onboardingDone])

  // Bootstrap: dispara o boot (idempotente). useBootStore re-renderiza
  // automaticamente em cada transição.
  useEffect(() => {
    void startBoot()
  }, [])

  // v3.1: telas internas (Atividade vazia, etc.) pedem o Novo drift por evento.
  useEffect(() => {
    const open = () => setShowCreate(true)
    window.addEventListener('drift:compose', open)
    return () => window.removeEventListener('drift:compose', open)
  }, [])

  // v3.1 leva 5: a pílula de alcance do card abre o Caminho deste post.
  useEffect(() => {
    const open = (e: Event) => {
      const postId = (e as CustomEvent<{ postId: string }>).detail?.postId
      if (postId) pushLayer({ id: 'post-path', component: PostPathScreen, props: { postId } })
    }
    window.addEventListener(OPEN_PATH_EVENT, open)
    return () => window.removeEventListener(OPEN_PATH_EVENT, open)
  }, [])

  // Rodada 2, item 4: abrir o perfil de outra pessoa (autor do card, link
  // `?u=`). Sem identidade não há com quem comparar (Seguir, posts que
  // chegaram a você): não abre nada. O perfil é uma tela empilhada com
  // id por chave, então tocar no mesmo autor duas vezes não empilha dois.
  // Ref para o listener (registrado uma vez) sempre ver a identidade atual.
  const openPersonProfileRef = useRef<(pub: string) => void>(() => {})
  openPersonProfileRef.current = (pub: string) => {
    const identity = boot.identity
    if (!identity || !/^[0-9a-f]{64}$/.test(pub)) return
    // O próprio nome: mesmo caminho do botão Perfil da barra.
    if (pub === identity.npub) {
      openMyProfile()
      return
    }
    const layerId = `profile-${pub.slice(0, 12)}`
    pushLayer({
      id: layerId,
      component: ProfileScreen,
      props: {
        identity,
        pubkey: pub,
        layerId,
        onOpenPost: (postId: string) => {
          void import('./lib/feed').then(async ({ getPostById }) => {
            const post = await getPostById(postId)
            if (!post) return
            popLayer({ id: layerId })
            setDeepLinkedPost(post)
          })
        },
      },
    })
  }
  const openPersonProfile = useCallback((pub: string) => openPersonProfileRef.current(pub), [])
  useEffect(() => {
    const onOpen = (e: Event) => {
      const pub = (e as CustomEvent<{ pub?: string }>).detail?.pub
      if (pub) openPersonProfile(pub)
    }
    window.addEventListener(OPEN_PROFILE_EVENT, onOpen)
    return () => window.removeEventListener(OPEN_PROFILE_EVENT, onOpen)
  }, [openPersonProfile])

  // PWA shortcuts: manifest declara `/?action=compose` e `/?action=settings`
  // (long-press no ícone do app). Lemos o param no mount e abrimos o estado
  // certo, depois limpamos a URL pra não disparar de novo num refresh.
  useEffect(() => {
    if (boot.step !== 'ready') return
    // V9.29 — parsing puro extraído pra lib/deep-link.ts (testes
    // em tests/deep-link.test.ts).
    const parsed = parseDeepLinkSearch(window.location.search)
    if (parsed.action === 'compose') {
      setShowCreate(true)
    } else if (parsed.action === 'settings') {
      openSettings()
    }
    // V9.20 / V10.9 — deep link `?p=<nevent>` gerado pelo share post.
    // Fluxo:
    //   1. parseDeepLinkSearch já decodificou pra eventId hex.
    //   2. Tenta SELECT local primeiro (getPostById) — instantâneo se
    //      já está no SQLite (re-share, mesma sessão).
    //   3. Senão, busca o evento via pool.get(relays, {ids:[id]}),
    //      passa por onNostrEvent que persiste no SQLite.
    //   4. Re-tenta getPostById → setDeepLinkedPost OU reposiciona
    //      cursor se o post já está no feed atual (V10.9 dedup —
    //      evita render duplicado overlay + feed item).
    if (parsed.postEventId) {
      const eventId = parsed.postEventId
      void (async () => {
        try {
          const { getPostById } = await import('./lib/feed')
          let post = await getPostById(eventId)
          if (!post) {
            // 01i: enquanto pede aos relays, diz isso em vez de nada.
            pushLayer({ id: 'deep-link-wait', component: DeepLinkWaiting, props: { status: 'waiting' } })
            const { pool } = await import('./lib/nostr')
            const { activeReadRelays } = await import('./lib/relays')
            const { onNostrEvent } = await import('./lib/events')
            const relays = [...new Set([...parsed.relayHints, ...activeReadRelays()])]
            const ev = await pool.get(relays, { ids: [eventId] })
            if (ev) {
              await onNostrEvent(ev)
              post = await getPostById(eventId)
            }
          }
          if (post) {
            popLayer({ id: 'deep-link-wait' })
            // V10.9 dedup: snapshot atual do feed pode já conter o post
            // (re-share na mesma sessão, ou autor é alguém que o user
            // segue). Reposicionar cursor evita overlay+feed showing
            // PostX duas vezes. Quando ainda não está no feed (caso
            // mais comum — link de stranger), overlay fica.
            const snapshot = useFeedStore.getState().posts
            const alreadyInFeed = snapshot.some((p) => p.id === post.id)
            if (alreadyInFeed) {
              setCursorByTab((prev) => ({
                ...prev,
                [feedTab]: { postId: post.id, atEnd: false },
              }))
            } else {
              setDeepLinkedPost(post)
            }
          } else {
            console.warn('[deep-link] evento não encontrado:', eventId)
            // Se a pessoa ainda está esperando, troca para "não achamos".
            replaceLayer('deep-link-wait', {
              id: 'deep-link-wait',
              component: DeepLinkWaiting,
              props: { status: 'missing' },
            })
          }
        } catch (err) {
          console.warn('[deep-link] falha ao resolver ?p=', err)
          replaceLayer('deep-link-wait', { id: 'deep-link-wait', component: DeepLinkWaiting, props: { status: 'missing' } })
        }
      })()
    }
    if (parsed.peerLink) {
      const peer = parsed.peerLink
      if (boot.identity && peer.npubHex === boot.identity.npub) {
        console.info('[peer-link] link é do próprio user — ignorando')
      } else {
        void import('./components/UI/PeerInterstitial').then(({ PeerInterstitial }) => {
          pushLayer({
            id: 'peer-interstitial',
            component: () => (
              <PeerInterstitial
                npubHex={peer.npubHex}
                relayHints={peer.relayHints}
                onConfirm={() => {
                  popLayer({ id: 'peer-interstitial' })
                  void import('./lib/transport/webrtc').then(({ connectTo }) => {
                    void connectTo(peer.npubHex).catch((err: unknown) => {
                      console.warn('[peer-link] connectTo falhou:', err)
                    })
                  })
                }}
                onCancel={() => popLayer({ id: 'peer-interstitial' })}
              />
            ),
          })
        })
      }
    }
    // Rodada 2, item 4: `?u=<npub|nprofile>` abre o perfil dessa pessoa.
    // (`?peer=` continua sendo pareamento P2P, acima.)
    if (parsed.profilePub) {
      openPersonProfile(parsed.profilePub)
    }
    // Pela presença, não pelo valor: `?u=lixo` (ou `?p=` quebrado) não abre
    // nada, mas também sai da URL.
    if (hasDeepLinkParams(window.location.search)) {
      cleanDeepLinkParams()
    }
  }, [boot.step])

  // Carregamento inicial do feed quando boot fica ready. A partir daí,
  // onNostrEvent chama invalidateFeed() automaticamente — sem poll.
  useEffect(() => {
    if (boot.step !== 'ready' || feedLoaded) return
    void refreshFeed()
  }, [boot.step, feedLoaded])

  // Warm-up GPS no idle: quando boot ready + user já optou por location +
  // permissão JÁ concedida → dispara fix em background pra próxima
  // chamada de spread/publish pegar cache fresco em ~50ms ao invés de
  // 1-3s de GPS lock. NÃO dispara se permission === 'prompt' (evita
  // prompt aparecer no boot — UX ruim, manifesto §28).
  useEffect(() => {
    if (boot.step !== 'ready') return
    if (locationGranularity === 'off') return
    if (typeof navigator === 'undefined' || !navigator.permissions) return
    let cancelled = false
    void navigator.permissions
      .query({ name: 'geolocation' as PermissionName })
      .then((status) => {
        if (cancelled) return
        if (status.state === 'granted') {
          warmUpGpsLocation(locationGranularity)
        }
      })
      .catch(() => {
        // Safari < 16 não suporta permissions.query pra geolocation.
        // Sem warm-up nesse caso — fallback é o cold path normal.
      })
    return () => {
      cancelled = true
    }
  }, [boot.step, locationGranularity])

  // Limpa pending quando a ação real chega no SQLite. Reage a mudanças
  // no array de posts (que vem da feed store, atualizada por
  // invalidateFeed em onNostrEvent).
  useEffect(() => {
    if (Object.keys(pending).length === 0 || !boot.identity) return
    const npub = boot.identity.npub

    let cancelled = false
    ;(async () => {
      const next: Record<string, 'spread' | 'bury'> = {}
      for (const [postId, action] of Object.entries(pending)) {
        const my = await getMyAction(postId, npub)
        if (my !== action) next[postId] = action
      }
      if (
        !cancelled &&
        Object.keys(next).length !== Object.keys(pending).length
      ) {
        setPending(next)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [posts, pending, boot.identity])

  // `myActions` (lista + post aberto por cima): ver useMyActions.

  // V8 paradigm shift: home view = embedded card stack (não lista
  // vertical). currentIdx aponta pro post atualmente exibido (não há
  // mais "viewer modal"). Auto-skip de posts hidden por filtro local.
  // Quando posts muda (entrada nova chega via subscribe), index 0
  // = post mais recente; usuário decide quando avançar via swipe.
  //
  // V8: viewer modal e queue legada deletados completamente.

  // V8 home stack — cursor por ID + currentPost + nextHomePost.
  //
  // V11 (bug 2026-05-08 "swipe pula 2 posts"): rastreamos o post pelo
  // ID em vez de índice. `posts` é re-ordenado em tempo real quando
  // `invalidateFeed()` dispara — score recalc, evento novo, moderação.
  // Trackear índice numérico → swipe + re-sort no mesmo tick fazia o
  // user pular 2 posts (idx avançava pra slot que já era outro post).
  // Trackear ID elimina a race: o post atual é estável até o user
  // explicitamente avançar; quando avança, calculamos o ID do PRÓXIMO
  // baseado num SNAPSHOT do array no momento do swipe.
  //
  // Estado por tab: `cursor.postId === null` = estado inicial (UI
  // renderiza posts[0]); `cursor.atEnd === true` = passou do último,
  // renderiza EndOfFeed. Lógica pura em src/lib/feed-cursor.ts pra
  // facilitar testes em Node sem React/DOM.
  const [exitDir, setExitDir] = useState<'up' | 'down'>('up')
  // Subscreve `tab` pra que cada tab tenha sua sequência independente —
  // user feedback 2026-05-08: "Global/Seguindo/Trending cada um deveria
  // ter sua própria sequência". `cursorByTab` persiste posição por tab;
  // trocar e voltar mantém onde parou. Manifesto §24 — feeds são views
  // distintas, navegação é local de cada view.
  const feedTab = useFeedStore((s) => s.tab)
  const [cursorByTab, setCursorByTab] = useState<Record<FeedTab, FeedCursor>>({
    global: { postId: null, atEnd: false },
    following: { postId: null, atEnd: false },
    trending: { postId: null, atEnd: false },
    contagio: { postId: null, atEnd: false },
  })
  // Último idx válido por tab — usado pra snap quando o post atual
  // some do feed (ex: moderação atinge threshold, score = -999 esconde).
  // Sem isso, `findIndex(id) === -1` deixaria o user em limbo. Snap pro
  // último idx conhecido (clampado contra posts.length atual) é o
  // comportamento mínimo coerente: mantém posição relativa, nunca
  // empurra pro topo nem pro fim.
  const lastKnownIdxByTabRef = useRef<Record<FeedTab, number>>({
    global: 0,
    following: 0,
    trending: 0,
    contagio: 0,
  })

  const cursor = cursorByTab[feedTab]
  const atEnd = cursor.atEnd && posts.length > 0
  // Deriva idx atual do cursor (postId-aware, com snap pra lastKnown
  // se o post sumiu). Lógica em feed-cursor.ts:resolveCursorIdx.
  const currentIdx = useMemo(
    () => resolveCursorIdx(cursor, posts, lastKnownIdxByTabRef.current[feedTab]),
    [cursor, posts, feedTab],
  )

  // Track lastKnown idx sempre que tivermos um idx válido (não atEnd,
  // não array vazio). Stale-safe: ref não causa re-render, só mantém
  // "memória" pra próximo snap.
  useEffect(() => {
    if (posts.length === 0 || atEnd) return
    lastKnownIdxByTabRef.current = {
      ...lastKnownIdxByTabRef.current,
      [feedTab]: currentIdx,
    }
  }, [currentIdx, posts.length, atEnd, feedTab])

  const { currentPost, nextHomePost } = useMemo(() => {
    // V10.9 deep-link overlay: quando user chega via ?p=<nevent>, o post
    // compartilhado vira o card atual do home view. Shadow cards atrás
    // mostram o que era o card atual do feed normal — depois do swipe,
    // o user "entra" no feed dele a partir dali.
    if (deepLinkedPost) {
      const safeIdx = Math.max(0, Math.min(currentIdx, posts.length - 1))
      return {
        currentPost: deepLinkedPost,
        nextHomePost: posts.length > 0 && !atEnd ? posts[safeIdx]! : null,
      }
    }
    if (posts.length === 0 || atEnd) return { currentPost: null, nextHomePost: null }
    const safeIdx = Math.max(0, Math.min(currentIdx, posts.length - 1))
    return {
      currentPost: posts[safeIdx]!,
      nextHomePost: safeIdx + 1 < posts.length ? posts[safeIdx + 1]! : null,
    }
  }, [currentIdx, posts, atEnd, deepLinkedPost])

  // Atalhos D/S (+ Enter). Re-registra a cada render para ler o estado atual.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const r = decideShortcut(
        e.key,
        {
          enabled: keyboardShortcuts,
          inTextField: isTextField(e.target),
          layerOpen: layerCount > 0 || showCreate,
          confirm: shortcutConfirm,
        },
        { ctrl: e.ctrlKey, meta: e.metaKey, alt: e.altKey },
      )
      if (r.type === 'none') return
      e.preventDefault()
      e.stopImmediatePropagation()
      if (r.type === 'ask') setShortcutConfirm(r.kind)
      else if (r.type === 'cancel') setShortcutConfirm(null)
      else {
        setShortcutConfirm(null)
        if (currentPost && !atEnd) requestDriftAction(r.kind, currentPost)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  // Página escondida: a ação pendente sai (o pedido não se perde).
  useEffect(() => {
    const flush = () => deferredRef.current?.flush()
    const onVis = () => {
      if (document.visibilityState === 'hidden') flush()
    }
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', onVis)
    return () => {
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [])
  // Inicialização lazy — quando posts carrega pela primeira vez E o
  // user ainda não tem post selecionado naquela tab, ancora em posts[0].
  // Ancorar em ID (em vez de deixar `null` permanente) é importante:
  // assim que novos posts chegarem, o user permanece no post que estava
  // vendo — o "topo" não se desloca embaixo dele.
  //
  // CRÍTICO: só dispara quando feedLoaded === true. Durante transição
  // de tab (setFeedTab → store loaded=false → refreshFeed async →
  // store loaded=true), posts contém RESIDUAL da tab anterior. Sem
  // esse guard, ancoraríamos a nova tab no post errado.
  // User feedback 2026-05-08: "ir pra tab vazia força outras tabs ao topo".
  useEffect(() => {
    if (!feedLoaded) return
    if (posts.length === 0) return
    const next = initialAnchor(cursor, posts)
    if (next === null) return
    setCursorByTab((prev) => ({ ...prev, [feedTab]: next }))
  }, [posts, feedLoaded, feedTab, cursor])

  // Rodada 2, item 3 — foco no post publicado. createPost já gravou o post
  // no banco local; assim que ele entra na lista desta aba, o cursor vai
  // para ele (por id, como o resto da navegação: feed-cursor.ts). Se em
  // ~3 s ele não aparecer (ex.: fora do limite da query), mostra o post
  // por cima do feed, como um link compartilhado. Swipe sai dali e volta
  // para onde o cursor estava.
  useEffect(() => {
    const id = focusAfterPublish
    if (!id) return
    if (feedLoaded && posts.some((p) => p.id === id)) {
      setCursorByTab((prev) => ({ ...prev, [feedTab]: { postId: id, atEnd: false } }))
      setDeepLinkedPost(null)
      setFocusAfterPublish(null)
      return
    }
    const left = Math.max(0, 3000 - (Date.now() - focusStartedAtRef.current))
    const timer = setTimeout(() => {
      void (async () => {
        const { getPostById } = await import('./lib/feed')
        const post = await getPostById(id).catch(() => null)
        if (post) setDeepLinkedPost(post)
        setFocusAfterPublish((cur) => (cur === id ? null : cur))
      })()
    }, left)
    return () => clearTimeout(timer)
  }, [focusAfterPublish, posts, feedLoaded, feedTab])

  /** Depois de publicar: o post é seu, então não entra em Seguindo nem em
   *  Boca a boca — vai para Global. Nas outras abas, só recarrega. */
  function showPublishedTab() {
    focusStartedAtRef.current = Date.now()
    const tab = useFeedStore.getState().tab
    if (tab === 'following' || tab === 'contagio') void setFeedTab('global')
    else void refreshFeed()
  }

  /** Helper: navega pro post de índice `targetIdx`. API compat pra
   *  call sites que ainda raciocinam em termos de índice
   *  (jumpToTop, onActiveTabTap). Snapshot da feed store no momento
   *  do call — não depende de re-render. */
  const setPostByIndex = useCallback(
    (targetIdx: number) => {
      const snapshot = useFeedStore.getState().posts
      setCursorByTab((prev) => ({
        ...prev,
        [feedTab]: setCursorByIndex(prev[feedTab], snapshot, targetIdx),
      }))
    },
    [feedTab],
  )

  // V8: openViewer + advanceViewer (modal viewer queue) deletados —
  // home view embedded substituiu o paradigma. viewerPostId/viewerExitDir
  // ainda existem mas não são setados em lugar nenhum (sempre null/'up'),
  // mantidos pra evitar break em código downstream que ainda referencia
  // (nenhum em V8). Track futura limpa o resíduo.

  /**
   * V8 home stack advance. Avança pro próximo post.
   *
   * V11: snapshot do array atual no momento do swipe — `advanceCursor`
   * (lib/feed-cursor.ts) decide o ID do próximo ANTES que
   * `invalidateFeed()` (score recalc do spread que acabou de publicar)
   * re-ordene `posts`. Isso elimina o bug "swipe pula 2 posts" (race
   * UI state vs feed re-sort).
   *
   * Última posição válida = `cursor.atEnd` (sentinel "fim do feed",
   * renderiza EndOfFeed em vez de travar no último post). User
   * feedback 2026-05-08: travar gera ambiguidade ("acabou? travou?").
   */
  /** Volta um post (arrastar ↓ / seta ↑). De-para v3.1: arrastar só navega. */
  function retreatHome() {
    setExitDir('down')
    if (deepLinkedPost) {
      setDeepLinkedPost(null)
      return
    }
    const snapshot = posts
    const idxAtSwipe = currentIdx
    setCursorByTab((prev) => ({
      ...prev,
      [feedTab]: retreatCursor(prev[feedTab], snapshot, idxAtSwipe),
    }))
  }

  function advanceHome(dir: 'up' | 'down') {
    setExitDir(dir)
    // V10.9: deep-link overlay tem cursor próprio. Swipe SÓ limpa o
    // overlay — cursor do feed permanece onde estava (no shadow card).
    // Próximo render mostra posts[currentIdx] naturalmente.
    if (deepLinkedPost) {
      setDeepLinkedPost(null)
      return
    }
    const snapshot = posts
    const idxAtSwipe = currentIdx
    setCursorByTab((prev) => ({
      ...prev,
      [feedTab]: advanceCursor(prev[feedTab], snapshot, idxAtSwipe),
    }))
  }

  // Ações ──────────────────────────────────────────────────────────────

  async function handlePublish(input: {
    subposts: Subpost[]
    contentWarning: ContentWarning | null
    imetas: import('./lib/nip94').BlobMeta[]
    /** Per-post scope decidido em ComposeOverlay (manifesto §28). Substitui
     *  leitura direta de `prefs.location_granularity` — pref agora é
     *  só "padrão pra novos posts" (pre-selecionado), não "vaza sempre". */
    gpsScope: import('./types/drift').LocationGranularity
    /** npub hex 64 da identidade que assina este post (manifesto §4).
     *  Capturado SÍNCRONO em ComposeOverlay.handlePublish (antes de qualquer
     *  await) e threaded como argumento explícito — App.tsx NUNCA re-lê o
     *  picker state; só repassa pra createPost. */
    signWithNpub: string
  }) {
    if (publishing || input.subposts.length === 0) return
    setPublishing(true)
    const granularity = input.gpsScope
    const willCapture = granularity !== 'off'
    if (willCapture) setGpsCapturing((s) => new Set(s).add('__publish__'))
    try {
      // Captura location se o user habilitou em settings (default: off).
      // Manifesto §28 — opt-in granular. getCurrentLocation respeita a
      // granularidade declarada (country/city/precise) e arredonda lat/lng.
      const location = await getCurrentLocation(granularity)
      if (willCapture)
        setGpsCapturing((s) => {
          const n = new Set(s)
          n.delete('__publish__')
          return n
        })

      // Diagnóstico (Lily peer review 29-04): se user habilitou GPS mas
      // captura falhou, log explícito ajuda debug via DevTools. Causas
      // comuns já logadas em geolocation.ts (PERMISSION_DENIED, TIMEOUT,
      // POSITION_UNAVAILABLE). Aqui adiciona contexto da action.
      if (willCapture && !location) {
        console.warn(
          `[publish] location_granularity='${granularity}' mas getCurrentLocation retornou null — ` +
            'post publicado SEM location. Ver warnings de [geolocation] acima pra motivo.',
        )
        const reason = getLastFailureReason()
        if (reason) {
          setGpsFailedAt(Date.now())
          setGpsFailReason(reason)
        }
      } else if (willCapture && location) {
        // Sucesso na captura — limpa state pra banner sumir.
        setGpsFailedAt(null)
        setGpsFailReason(null)
      }

      // Sem `postId` — protocol.ts gera o evento e o `event.id` resultante
      // é o identificador canônico do post. NIP-01: kind 9078 é regular
      // event, sem `d` tag. UUID local violava o formato hex 64 quando
      // referenciado por SPREAD/BURY/REPORT (tag `e`).
      const ev = await createPost({
        subposts: input.subposts,
        ...(input.contentWarning ? { contentWarning: input.contentWarning } : {}),
        ...(location ? { location } : {}),
        // Track B.2: tags `imeta` NIP-94 com hash + url + cid (best-effort).
        // Posts só-texto não passam imetas (array vazio é omitido).
        ...(input.imetas.length > 0 ? { imetas: input.imetas } : {}),
        // Manifesto §4: assina com a identidade escolhida per-post (sem
        // trocar a ativa, invariante #15). Threaded explícito do compose —
        // App.tsx não lê o picker state. createPost trata como no-op quando
        // coincide com a ativa. Omitido se vazio (sem multi-id / fallback).
        ...(input.signWithNpub ? { signWithNpub: input.signWithNpub } : {}),
      })
      // V7: success path fecha o modal. SubpostEditor reseta seus drafts
      // internos no próprio handleSubmit (já era assim antes do V7).
      setShowCreate(false)
      // Item 3 (rodada 2): o post novo vira o card atual, sem trocar de aba
      // à mão nem esperar o eco do relay.
      setFocusAfterPublish(ev.id)
      showPublishedTab()
    } catch (err) {
      if (err instanceof PublishFailedError) {
        // Nenhum relay aceitou (ou sem rede, ou ninguém respondeu no prazo):
        // o evento JÁ ASSINADO vai para a fila e é reenviado sozinho
        // (issue #5). O compose fecha — tentar de novo à mão criaria outro
        // post. O indicador "↻ pendente" no topo mostra a fila.
        console.warn('publish failed — post na fila de reenvio', err)
        try {
          const { enqueue } = await import('./lib/outbox')
          await enqueue(err.event, err.message)
          setShowCreate(false)
          // UX v3.1 item 2: aviso discreto (role=status), sem modal. O
          // compositor offline já tinha avisado que o texto iria para a fila.
          setQueuedWhat('post')
          setQueuedReason(err.reason ?? 'rejected')
          return
        } catch (queueErr) {
          // Fila indisponível: cai no caminho antigo (aviso + texto no compose).
          console.error('outbox enqueue failed', queueErr)
        }
      } else {
        console.error('publish failed', err)
      }
      await dialog.alert(
        err instanceof PublishFailedError
          ? `Seu post não foi publicado: ${err.message}. O texto continua no editor — tente de novo quando houver conexão.`
          : `Falha ao publicar: ${err instanceof Error ? err.message : String(err)}`,
        { title: 'erro' },
      )
      // Repassa ao compose para ele NÃO limpar os drafts (QA-F1).
      throw err
    } finally {
      setPublishing(false)
      // Garante limpeza mesmo se getCurrentLocation throw (não deveria —
      // ela retorna null em erro — mas defensivo).
      setGpsCapturing((s) => {
        if (!s.has('__publish__')) return s
        const n = new Set(s)
        n.delete('__publish__')
        return n
      })
    }
  }

  async function handleSpread(post: Post) {
    if (pending[post.id]) return
    // No-op silencioso se user já espalhou este post — evita duplicar
    // evento no SQLite/relays. "Última ação vale" não significa permitir
    // ação idêntica repetida. Pra reverter, user clica ↓ (ação oposta).
    if (myActions[post.id] === 'spread') return
    setPending((p) => ({ ...p, [post.id]: 'spread' }))

    // Timeout de safety: se o evento não voltar pelo subscribe em 15s
    // (alguns relays não echoam pro publisher; rede ruim; etc.), limpa
    // o pending pra UI não ficar com optimistic +1 eterno. Manifesto §10:
    // "optimistic state nunca persiste no SQLite" — e também não pode
    // mentir indefinidamente.
    const safetyTimeout = setTimeout(() => {
      setPending((p) => {
        if (p[post.id] !== 'spread') return p
        console.warn(
          `[spread] post ${post.id.slice(0, 8)}… não confirmou em ${OPTIMISTIC_TIMEOUT_MS / 1000}s — descartando optimistic`,
        )
        const { [post.id]: _omit, ...rest } = p
        return rest
      })
    }, OPTIMISTIC_TIMEOUT_MS)

    const granularity = getPrefs().location_granularity
    const willCapture = granularity !== 'off'
    if (willCapture) setGpsCapturing((s) => new Set(s).add(post.id))

    try {
      // Location opt-in — mesma regra de createPost (manifesto §28).
      // Spread propaga geograficamente: arcos no mapa só aparecem com
      // location nos spreads (origem do arc = primeiro spread, destino =
      // cada subsequente). Ver useSpreadMap.ts.
      const location = await getCurrentLocation(granularity)
      if (willCapture)
        setGpsCapturing((s) => {
          const n = new Set(s)
          n.delete(post.id)
          return n
        })

      // Diagnóstico (Lily peer review 29-04): user reportou "GPS não pega"
      // sem feedback. Log explícito ajuda debug — motivo da falha já vem
      // de geolocation.ts (PERMISSION_DENIED / TIMEOUT / POSITION_UNAVAILABLE).
      if (willCapture && !location) {
        console.warn(
          `[spread] location_granularity='${granularity}' mas getCurrentLocation retornou null — ` +
            'spread publicado SEM location (mapa não vai mostrar arco daqui). ' +
            'Ver warnings de [geolocation] acima pra motivo.',
        )
        const reason = getLastFailureReason()
        if (reason) {
          setGpsFailedAt(Date.now())
          setGpsFailReason(reason)
        }
      } else if (willCapture && location) {
        setGpsFailedAt(null)
        setGpsFailReason(null)
      }

      await spreadPost({
        postId: post.id,
        authorPub: post.authorPub,
        ...(location ? { location } : {}),
      })
      // Bug B5: marca já — o post aberto por cima do feed não está em
      // `posts`, e sem isso "Drift dado" voltava a "Drift".
      markMyAction(post.id, 'spread')
      // Saiu: confirma como um "Repostado". Conta nova é avisada de que o
      // "espalharam" ainda não sobe com o Drift dela (mesma regra do card).
      setDriftSent({ key: Date.now(), newAccount: !driftCountsInReach(userWeight) })
    } catch (err) {
      clearTimeout(safetyTimeout)
      // Revisão A1: sem rede/sem relay o Drift não "foi enviado". O evento
      // assinado vai para a fila de reenvio e o aviso diz isso.
      if (err instanceof PublishFailedError) {
        try {
          const { enqueue } = await import('./lib/outbox')
          await enqueue(err.event, err.message)
          setQueuedWhat('drift')
          setQueuedReason(err.reason ?? 'rejected')
        } catch (queueErr) {
          console.error('outbox enqueue failed', queueErr)
        }
      }
      console.error('spread failed', err)
      setPending((p) => {
        const { [post.id]: _omit, ...rest } = p
        return rest
      })
      setGpsCapturing((s) => {
        if (!s.has(post.id)) return s
        const n = new Set(s)
        n.delete(post.id)
        return n
      })
    }
  }

  async function handleBury(post: Post) {
    if (pending[post.id]) return
    // No-op silencioso se user já enterrou — ver handleSpread.
    if (myActions[post.id] === 'bury') return
    setPending((p) => ({ ...p, [post.id]: 'bury' }))
    // SINK session hide — adiciona ao set local IMEDIATAMENTE pra que o
    // próximo render do feed filtre o post fora. advanceCursor abaixo
    // (em advanceHome('down')) move pro próximo; sessionBuriedIds garante
    // que ele NÃO reapareça em jump-to-top / EndOfFeed.onBack até reload.
    // Aplica mesmo se buryPost() falhar — bury é "intenção visível" do
    // user; recuperar a opinião exige swipe ↑ explícito.
    setSessionBuriedIds((prev) => {
      const next = new Set(prev)
      next.add(post.id)
      return next
    })

    const safetyTimeout = setTimeout(() => {
      setPending((p) => {
        if (p[post.id] !== 'bury') return p
        console.warn(
          `[bury] post ${post.id.slice(0, 8)}… não confirmou em ${OPTIMISTIC_TIMEOUT_MS / 1000}s — descartando optimistic`,
        )
        const { [post.id]: _omit, ...rest } = p
        return rest
      })
    }, OPTIMISTIC_TIMEOUT_MS)

    // Bug B5: o post aberto por cima do feed (grade do perfil, link) não
    // está em `posts`; o filtro acima não o tira da tela. Sai como no feed.
    setDeepLinkedPost((cur) => dropSunkOverlay(cur, post.id))

    try {
      await buryPost({ postId: post.id })
      markMyAction(post.id, 'bury')
    } catch (err) {
      clearTimeout(safetyTimeout)
      // Sink sem rede também vai para a fila (sem aviso: o Sink é silencioso
      // e o post já saiu da tela).
      if (err instanceof PublishFailedError) {
        void import('./lib/outbox')
          .then((m) => m.enqueue(err.event, err.message))
          .catch((queueErr) => console.error('outbox enqueue failed', queueErr))
      }
      console.error('bury failed', err)
      setPending((p) => {
        const { [post.id]: _omit, ...rest } = p
        return rest
      })
    }
  }

  deferredRunRef.current = (kind, postId) => {
    const p = deferredPostsRef.current.get(postId)
    deferredPostsRef.current.delete(postId)
    if (!p) return
    if (kind === 'spread') void handleSpread(p)
    else void handleBury(p)
  }

  /** Toque em Drift/Sink (ou D/S + Enter): agenda com Desfazer de 5 s. */
  function requestDriftAction(kind: DeferredKind, post: Post) {
    if (pending[post.id]) return
    if (myActions[post.id] === kind) return
    // Já há um Drift/Sink deste post na fila de reenvio: não assina outro.
    const queuedKind = kind === 'spread' ? 9079 : 9080
    if (useOutboxStore.getState().items.some((i) => i.kind === queuedKind && i.targetId === post.id)) return
    const cur = deferredRef.current!.pending
    if (cur && cur.postId === post.id && cur.kind === kind) return
    deferredPostsRef.current.set(post.id, post)
    setDriftSent(null)
    deferredRef.current!.schedule(kind, post.id)
  }

  // Render ─────────────────────────────────────────────────────────────

  if (boot.step === 'error' && boot.error === 'MULTI_TAB_CONFLICT') {
    return <MultiTabModal />
  }

  if (boot.step !== 'ready' && !(openedOffline && boot.identity && boot.storage)) {
    return <BootScreen state={boot} onOpenOffline={() => setOpenedOffline(true)} />
  }

  // V8 paradigm shift: layout vertical h-screen flex column.
  // [Header (logo + DERIVA + tabs)] [Stack flex-1] [NavBar fixo bottom]
  // Stack mostra 1 card por vez (PostViewer embedded), navegação via swipe.
  return (
    // Drift é mobile-first PWA. Em telas largas (>448px), o app cap-eia
    // em max-w-md e centra. Sem isso, o card stack estica até 1920px+
    // ficando absurdo. NavBar e FullPageCard têm seus próprios
    // max-w-md mx-auto pra ficarem alinhados com o app centrado.
    // User feedback 2026-05-08.
    <div className="mx-auto flex h-[100dvh] max-w-md flex-col border-drift-border font-sans text-sm sm:border-x">
      <HomeHeader
        covered={feedCovered}
        identity={boot.identity}
        userWeight={userWeight}
        devSeedActive={boot.devSeedActive}
        currentScore={currentPost?.score ?? null}
        locationGranularity={locationGranularity}
        onOpenLocation={() => pushLayer({ id: 'location', component: LocationCard })}
        onOpenNetworkMode={() => pushLayer({ id: 'network', component: NetworkModeCard })}
        onOpenStatus={() => {
          // v3.1 leva 4: com itens na fila, o "Ver" da faixa abre a Fila.
          if (useOutboxStore.getState().items.length > 0) openOutboxScreen()
          else pushLayer({ id: 'status', component: DiagnosticScreen, props: { identity: boot.identity } })
        }}
        onOpenIdentity={() => {
          if (!boot.identity) return
          pushLayer({
            id: 'identity',
            component: IdentityPanel,
            props: { identity: boot.identity },
          })
        }}
        onOpenProfile={() => {
          if (!boot.identity) return
          pushLayer({ id: 'profile', component: ProfileScreen, props: { identity: boot.identity } })
        }}
        onOpenGuide={() => pushLayer({ id: 'guia', component: GuideCard })}
        onActiveTabTap={() => setPostByIndex(0)}
      />

      {/* Banners empilhados acima do stack. Layout flex-shrink-0 garante
          que stack pega o resto do espaço.

          V-6 (2026-05-29, Lily): GpsErrorBanner SAIU daqui. Renderizava
          neste sibling-no-fluxo ANTES de <main>, consumindo altura e
          empurrando o card pra baixo (reflow visível pós-publish com GPS
          negado). Agora flutua como overlay absolute DENTRO de <main>
          (ver abaixo) — sobrepõe o topo do card sem reflow. */}
      <div className="shrink-0 px-4">
        {/* V9.2e: DiagnosticPanel não renderiza mais inline aqui —
            agora é card próprio (StatusCard) acionado via SettingsRoot. */}

        {/* InstallBanner inline removido — agora vira modal/dialog
            (auto-abre 1x via showInstallModal) e item dedicado em
            SettingsRoot quando ainda instalável. */}
      </div>

      <LazyBoundary fallback={null}>
        <UpdatePrompt />
      </LazyBoundary>
      <LazyBoundary fallback={null}>
        <DialogHost />
      </LazyBoundary>
      {TimeScaleBadge && (
        <LazyBoundary fallback={null}>
          <TimeScaleBadge />
        </LazyBoundary>
      )}
      <LazyBoundary fallback={null}>
        <SuggestionSlot install={installPrompt} />
      </LazyBoundary>

      <LayerRenderer />

      {/* Stack — área central que contém o card atual. flex:1 expande
          até a navbar bottom. Card visual = PostViewer embedded.
          2 shadow cards atrás visíveis quando há nextHomePost. */}
      {/* Stack — área central que contém o card atual. flex:1 expande
          até a navbar bottom. NavBar é fixed (z-30, h-68px no primitive
          + padding); aplicamos pb-[88px] aqui (68 navbar + 20 folga)
          pra evitar cards renderizarem POR TRÁS da navbar fixed.
          Slim mode (2026-05-17): zera padding bottom + top + horizontal
          pra card ocupar TODA viewport.

          PERF (2026-05-29, user: "no celular não fica fluído"): NÃO animamos
          `padding`. Animar padding = reflow + repaint da árvore inteira do
          card (PostViewer + mapa/canvas) a cada frame, 60fps × 300ms ≈ 18
          reflows → jank em mobile. Agora o padding SNAPA (1 reflow só); o
          movimento fluido vem 100% de transform GPU: o chrome (NavBar/header)
          desliza via spring (translateY, composited) revelando o card, e o
          card faz um "settle" sutil (transform+opacity, ver abaixo) sem nunca
          redimensionar/repintar. Zero reflow animado. */}
      <main
        className={`relative min-h-0 flex-1 overflow-hidden ${
          slimMode ? 'p-0' : 'px-4 pt-3 pb-[88px]'
        }`}
        // Painel por cima (Mapa, Atividade, Perfil, folhas, Novo drift):
        // o feed sai da árvore de acessibilidade e do Tab (a11y N3).
        aria-hidden={feedCovered || undefined}
        // @ts-expect-error -- inert é atributo HTML válido; React 18 não tipa
        inert={feedCovered ? '' : undefined}
      >
        {/* V-6 (2026-05-29, Lily): GPS-error banner FLUTUANTE. Overlay
            absolute (não reflow) ancorado ao topo de <main> — como <main>
            fica ABAIXO do header/tabs, top-3 aqui = logo abaixo das tabs,
            sem cobri-las. pointer-events-none no wrapper deixa swipes do
            card passarem; só o banner em si captura toque. Escondido em
            slim (card fullscreen, banner transiente não deve atrapalhar).
            Fade in/out via m.div keyed direto sob AnimatePresence (driver
            único de animação; reduced-motion suprime o slide-y). Todas as
            condições da IIFE original preservadas. */}
        <MemoryStorageBanner />

        <AnimatePresence>
          {!slimMode &&
          locationGranularity !== 'off' &&
          !gpsBannerDismissed &&
          gpsFailedAt !== null &&
          gpsFailReason !== null &&
          Date.now() - gpsFailedAt <= 60_000 ? (
            <m.div
              key="gps-error-banner"
              initial={
                gpsBannerReducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, y: -8 }
              }
              animate={{ opacity: 1, y: 0 }}
              exit={
                gpsBannerReducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, y: -8 }
              }
              transition={{
                duration: gpsBannerReducedMotion ? 0.15 : 0.25,
                ease: 'easeOut',
              }}
              className="pointer-events-none absolute inset-x-0 top-3 z-20 px-4"
            >
              <div className="pointer-events-auto">
                <LazyBoundary fallback={null}>
                  <GpsErrorBanner
                    reason={gpsFailReason}
                    onDismiss={() => {
                      setGpsBannerDismissed(true)
                      if (typeof window !== 'undefined') {
                        window.sessionStorage.setItem(
                          'drift:gps-banner-dismissed',
                          '1',
                        )
                      }
                    }}
                  />
                </LazyBoundary>
              </div>
            </m.div>
          ) : null}
        </AnimatePresence>

        {posts.length === 0 ? (
          // Barney+Robin Hyp #2 fix 2026-05-20: durante first-load, posts=[]
          // E feedLoaded=false simultaneamente. Sem este branch, mostrava
          // "nenhum post" mesmo carregando — UX parecia bugada ('app travou
          // sem mostrar nada'). DriftSkeleton card-shaped comunica
          // "carregando" enquanto sync inicial roda. Feed vazio REAL
          // (sem posts após boot ready) cai no HomeEmpty.
          !feedLoaded ? (
            <FeedCardSkeleton />
          ) : (
            <HomeEmpty tab={useFeedStore.getState().tab} me={boot.identity?.npub ?? null} />
          )
        ) : atEnd ? (
          <EndOfFeed
            tab={feedTab}
            onBack={() => {
              // V11: voltar do EndOfFeed → último post visto. ID já
              // está preservado no cursor (o "último" no momento que
              // entrou em atEnd). Se aquele post sumiu, o memo
              // currentIdx faz snap pro nearest. exitAtEnd só desliga
              // a flag atEnd preservando postId.
              setCursorByTab((prev) => ({
                ...prev,
                [feedTab]: exitAtEnd(prev[feedTab]),
              }))
            }}
            onJumpToTop={() => setPostByIndex(0)}
          />
        ) : currentPost ? (
          <>
            {/* Shadow stack legacy removido 2026-05-17 — `inset-x-4 top-3
                bottom-2` colidia com `<main>` padding `px-4 pt-3 pb-[88px]`
                (duplo recuo) + sem -z-index pra ficar atrás + main
                `overflow-hidden` cortava translateY. PostViewer já mostra
                "fila X/N" + "próximo: anon…XXX" textualmente via prop
                `queue` (PostViewer.tsx:778-790). Shadow visual era
                redundante. Pra restaurar pattern Tinder-like correto:
                seguir DRIFT_CARD_SHADOW_BACK_CLASS em UI/DriftCard.tsx. */}
            {/* No modo slim o header (e a faixa) saem da tela: sem recuo. */}
            <FeedCardFrame bandVisible={!slimMode}>
              <AnimatePresence mode="wait" custom={exitDir}>
                <PostViewer
                  key={currentPost.id}
                  custom={exitDir}
                  // "↪ chegou por" só existe na própria aba Contágio: um
                  // post residual da aba anterior (troca em andamento) não
                  // mostra a pílula nem pune quem trouxe
                  post={feedTab === 'contagio' || !currentPost.arrivedVia ? currentPost : { ...currentPost, arrivedVia: undefined }}
                  isMine={currentPost.authorPub === boot.identity?.npub}
                  pendingAction={pending[currentPost.id] ?? null}
                  queue={{
                    index: currentIdx,
                    total: posts.length,
                    next: nextHomePost,
                  }}
                  myAction={
                    // Janela de Desfazer → enviando → confirmado: o botão
                    // fica "dado" o tempo todo (sem piscar de volta enquanto
                    // o evento não volta dos relays).
                    pendingDeferred?.postId === currentPost.id
                      ? pendingDeferred.kind
                      : (pending[currentPost.id] ?? myActions[currentPost.id] ?? null)
                  }
                  onSpread={() => requestDriftAction('spread', currentPost)}
                  onBury={() => requestDriftAction('bury', currentPost)}
                  onNextPost={() => advanceHome('up')}
                  onPrevPost={() => retreatHome()}
                  onClose={() => {
                    /* home view — não há "fechar" (modal removido em V8) */
                  }}
                />
              </AnimatePresence>
            </FeedCardFrame>
          </>
        ) : null}
      </main>
      <UndoToast pending={pendingDeferred} onUndo={() => deferredRef.current?.undo()} />
      <QueuedNotice reason={queuedReason} what={queuedWhat} onOpenQueue={openOutboxScreen} onDone={clearQueuedNotice} />
      <DriftSentToast
        sent={pendingDeferred ? null : driftSent}
        onDone={() => setDriftSent(null)}
        onExplain={() => {
          setDriftSent(null)
          pushLayer({ id: 'guia', component: GuideCard, props: { initialSection: 'algos' } })
        }}
      />
      <ShortcutConfirmPopover kind={shortcutConfirm} />

      {/* V9 — Compose overlay full-page (substitui o modal V7).
          Mockup v0.7: header "novo drift" + CANCELAR, csub dots
          numerados, layout chips, drop area condicional, footer btn-del
          + DRIFT ↑. */}
      <AnimatePresence>
        {showCreate && (
          <LazyBoundary fallback={<DriftSkeleton variant="card" />}>
            <ComposeOverlay
              publishing={publishing}
              capturingLocation={gpsCapturing.has('__publish__')}
              maxSubposts={userWeight.maxSubposts}
              onClose={() => setShowCreate(false)}
              onPublish={handlePublish}
            />
          </LazyBoundary>
        )}
      </AnimatePresence>

      {/* V8 — NavBar fixed bottom com plus central (mockup v0.7).
          3 slots: [MAPA, +(compose), CONFIG]. Mapa abre overlay
          fullscreen mostrando propagação dos posts (eventos rede); +
          abre compose page; CONFIG abre Settings tabbed (sub-overlays
          futuro V10).
          Hidden quando showCreate ou showMap em vôo (não competir com
          modais fullscreen). */}
      {!showCreate && !overlayOpen && (
        <NavBar
          // v3.1: barra de 5 — Início, Mapa, Novo, Atividade, Perfil.
          // Mapa/Atividade/Perfil são seções (src/lib/nav-sections.ts).
          left={[
            {
              icon: <Icon name="inicio" size={22} />,
              label: 'Início',
              active: navSection === 'home',
              // No feed, tocar em Início volta ao primeiro post da aba.
              onClick: () => {
                if (goHome(layerCount)) setPostByIndex(0)
              },
              ariaLabel: 'Início',
            },
            {
              icon: <Icon name="mapa" size={22} />,
              label: 'Mapa',
              active: navSection === 'map',
              onClick: () =>
                openSection({
                  id: 'map',
                  component: MapScreen,
                  props: {
                    postId: currentPost?.id ?? null,
                    variant: 'section',
                    onOpenLocationSettings: () => openSettings(),
                  },
                }),
              // V_2026-05-22: long-press abre o explicador (vira legenda na leva 5).
              onLongPress: () =>
                pushLayer({
                  id: 'map-explainer-default',
                  component: MapExplainerCard,
                  props: { context: 'overlay-default' as MapExplainerContext },
                }),
              ariaLabel: 'Mapa',
            },
          ]}
          right={[
            {
              icon: <Icon name="atividade" size={22} />,
              label: 'Atividade',
              active: navSection === 'activity',
              onClick: () =>
                openSection({
                  id: 'activity',
                  component: ActivityScreen,
                  props: { variant: 'section', onCompose: () => setShowCreate(true) },
                }),
              ariaLabel: 'Atividade',
            },
            {
              icon: <Icon name="perfil" size={22} />,
              label: 'Perfil',
              active: navSection === 'profile',
              onClick: openMyProfile,
              ariaLabel: 'Perfil',
            },
          ]}
          onCompose={() => setShowCreate(true)}
          composeAriaLabel="Novo drift"
          slim={slimMode}
        />
      )}

      {/* V8: modal viewer overlay deletado — home view embedded
          substituiu o paradigma "tap to open". */}

      {/* V10.9 — deep-link modal removido. Post compartilhado agora
          renderiza como `currentPost` do home view (overlay sobre o
          cursor do feed) usando o mesmo PostViewer embedded. Spread/
          bury limpam o overlay e o feed continua a partir do cursor
          intocado. Lógica vive em `currentPost` useMemo + advanceHome
          gate em deepLinkedPost. */}

      {/* Overlays managed by LayerStack — see <LayerRenderer /> above */}
    </div>
  )
}

// ─── HomeHeader (V8) ─────────────────────────────────────────────────

/**
 * V8 home header — alinhado ao mockup v0.7. Layout:
 *
 *   [dri<em>ft</em>]                    deriva 3.241
 *   ─────────────────────────────────────────────
 *   GLOBAL          SEGUINDO          TRENDING
 *
 * - Logo Syne 800 25px com "ft" em chartreuse italic
 * - DERIVA stat = events count via syncStore (proxy de "atividade da rede")
 * - FeedTabs com indicator slide elastic (V3.2)
 *
 * NOTA: O Header pré-V8 tinha 8 botões (chave/identidades/relays/listas/
 * settings/status/limpar local + indicators 📍🌐). Esses migram pra
 * NavBar [⚙ CONFIG] em V8.5; até consolidação completa em V10 (Settings
 * tabbed sub-overlays), as ações ficam acessíveis via long-press menu
 * futuro OU via SettingsRoot existente (acionado pelo CONFIG da NavBar).
 *
 * Props ainda recebidos (identity/onOpenIdentity/etc) preservados pra
 * futuras integrações — long-press do logo abre IdentityPanel, etc.
 * Em V8, esses callbacks NÃO são consumidos — apenas tipados.
 */
function HomeHeader({
  covered = false,
  identity,
  userWeight,
  devSeedActive,
  locationGranularity,
  onOpenStatus,
  onOpenIdentity,
  onOpenProfile,
  onActiveTabTap,
}: {
  /** Um painel cobre o feed: o cabeçalho sai do leitor de tela e do Tab. */
  covered?: boolean
  identity: DriftIdentity | null
  userWeight: { weight: number; engagement: number; antiquity: number; maxSubposts: number }
  /** Dev-seed ativo (Sprint N+5): mostra badge "DEV SEED" pra distinguir
   *  dados de fixture de dados reais. Sempre false em produção. */
  devSeedActive: boolean
  /** Score do post atualmente visível (manifesto §22). null = feed vazio. */
  currentScore: number | null
  locationGranularity: LocationGranularity
  onOpenLocation: () => void
  onOpenNetworkMode: () => void
  onOpenStatus: () => void
  onOpenIdentity: () => void
  onOpenProfile: () => void
  /**
   * Abre o GuideCard (explicação dos algoritmos: score/DERIVA, weight,
   * threshold, PPR/decay). UX 2026-05-25 (item #1 fricção iniciante):
   * tap em "deriva 0.810" passou a abrir o Guide. Antes era display
   * estático sem feedback — user iniciante não sabia o que o número
   * significava.
   */
  onOpenGuide?: () => void
  /** Tap-on-active-tab handler (Twitter/Bluesky pattern, scroll-to-top). */
  onActiveTabTap?: () => void
}) {
  // Suprime "unused" warning — callbacks reservados pra long-press
  // futuro (V11+ avatar/logo abrirá IdentityPanel via gesture).
  void identity
  void userWeight
  void onOpenIdentity
  void onOpenProfile
  void locationGranularity

  // Slim mode: header inteiro (logo + status + FeedTabs) some via slide-up.
  // Mesma animação coordenada com NavBar (slim no view-mode store).
  const slim = useViewModeStore((s) => s.slim)
  return (
    <m.header
      className="relative z-20 shrink-0 pt-2"
      animate={{ y: slim ? '-110%' : '0%', opacity: slim ? 0 : 1 }}
      transition={{ type: 'spring', stiffness: 260, damping: 30, mass: 0.8 }}
      aria-hidden={slim || covered || undefined}
      // @ts-expect-error -- inert é HTML attribute valid mas React 18 não tipa
      inert={slim || covered ? '' : undefined}
      style={{
        // Slim: header sai do layout flow (position: fixed-like) pra card
        // expandir realmente. Sem isso, header `shrink-0` mantém o slot
        // mesmo quando off-screen — card não cresce.
        ...(slim ? { position: 'absolute', top: 0, left: 0, right: 0, pointerEvents: 'none' } : {}),
      }}
    >
      {/* v3.1: só a marca nominal; perfil e ajustes estão na barra de baixo. */}
      <div className="flex h-11 items-center justify-between gap-3 px-4">
        <h1 className="flex items-center gap-2 text-drift-text">
          <Wordmark size={26} />
          {/* DEV SEED badge (Sprint N+5): só com ?dev-seed=1 (DEV-only).
              Sinaliza pro dev/QA que os dados NÃO são reais. */}
          {devSeedActive && (
            <span
              className="rounded-full px-2 py-[2px] text-[11px] font-semibold text-drift-warning shadow-[inset_0_0_0_1px_var(--drift-warning)]"
              title="Banco populado por fixtures de teste (dev-seed). Estes dados não são reais."
            >
              dados de teste
            </span>
          )}
        </h1>
      </div>
      <div className="pb-0.5">
        <FeedTabs {...(onActiveTabTap ? { onActiveTabTap } : {})} />
      </div>
      {/* Fora do fluxo (CLS): a faixa flutua logo abaixo das abas, sobre o
          topo do card, e aparecer/sumir não empurra o feed. */}
      <div className="pointer-events-none absolute inset-x-0 top-full px-4">
        <StatusBand onOpenStatus={onOpenStatus} />
      </div>
      {/* Removido 2026-05-28 (bug #2 excesso de hints no boot): o chip
          "○ = posts novos" era permanente no topo do feed (sem auto-
          dismiss, ocupando espaço). Os dots já têm aria-label nas abas
          — chip ambient fixo era ruído puro. */}
    </m.header>
  )
}

// ─── HomeEmpty (V8) ──────────────────────────────────────────────────

/**
 * FeedSnapshotAgeBadge — mostra "atualizado há X" no EndOfFeed quando
 * snapshot está stale (>FEED_SNAPSHOT_STALE_MS). Lily Tinder-audit
 * 2026-05-21 (Item 3). Manifesto §28: local-only, zero export.
 *
 * Re-renderiza por minuto via tick interno pra mostrar age crescente
 * sem precisar re-fetch global. Cleanup em unmount.
 */
function FeedSnapshotAgeBadge() {
  const snapshotTs = useFeedStore((s) => s.snapshotTs)
  const [, force] = useState(0)
  useEffect(() => {
    if (snapshotTs === null) return
    const interval = setInterval(() => force((n) => n + 1), 60_000)
    return () => clearInterval(interval)
  }, [snapshotTs])
  if (snapshotTs === null) return null
  const ageMs = Date.now() - snapshotTs
  if (ageMs < FEED_SNAPSHOT_STALE_MS) return null
  const ageMin = Math.floor(ageMs / 60_000)
  const label =
    ageMin < 60
      ? `${ageMin} min`
      : ageMin < 1440
      ? `${Math.floor(ageMin / 60)}h ${ageMin % 60}min`
      : `${Math.floor(ageMin / 1440)}d`
  return (
    <div
      className="font-sans text-[10px] text-drift-warning/70"
      title="snapshot do feed; toque ↻ atualizar pra refresh"
      aria-live="polite"
    >
      ⏱ feed atualizado há {label}
    </div>
  )
}

function HomeEmpty({ tab, me }: { tab: FeedTab; me: string | null }) {
  const followsSomeone = useFollowsStore((s) => s.following.size > 0)
  const failed = useFeedStore((s) => s.failed)
  if (failed) {
    // A carga desta aba falhou (ex.: um arquivo do app mudou com um deploy
    // novo). Melhor dizer isso do que mostrar a lista de outra aba.
    return (
      <FeedState
        role="alert"
        title="Não deu para carregar esta aba."
        text="Se o Drift acabou de ser atualizado, recarregar traz a versão nova. Seus dados continuam aqui."
      >
        <PrimaryAction onClick={() => window.location.reload()}>Recarregar</PrimaryAction>
      </FeedState>
    )
  }
  if (tab === 'following') {
    // 01c: Seguindo vazio — sugere quem já passou posts para você.
    return (
      <div className="h-full overflow-y-auto" data-testid="following-empty">
        <FeedState
          title="Você ainda não segue ninguém."
          text="Seguindo mostra só quem você escolheu. Comece por quem já passou posts para você."
        >
          <FollowSuggestions me={me} />
          <SecondaryAction onClick={() => void setFeedTab('global')}>Ver Global ›</SecondaryAction>
        </FeedState>
      </div>
    )
  }
  if (tab === 'contagio') {
    return (
      <FeedState
        title={followsSomeone ? 'Nada novo chegou pelas pessoas que você segue.' : 'Você ainda não segue ninguém.'}
        text={
          // Rodada 2: a regra da aba em palavras simples. Seguir dá um laço
          // fraco (0,5), abaixo do limiar (0,8); dar Drift em algo da pessoa
          // fortalece o laço (0,8) — motor em src/lib/contagion.ts.
          followsSomeone
            ? 'Seguir abre o caminho, mas ainda não basta. Quando você dá Drift em algo de alguém que segue, os posts em que essa pessoa der Drift começam a chegar aqui.'
            : 'Aqui chegam os posts em que as pessoas que você segue dão Drift, depois que você dá Drift em algo delas. Siga quem publica ao abrir os posts.'
        }
      >
        <SecondaryAction onClick={() => void setFeedTab('global')}>Ver Global ›</SecondaryAction>
      </FeedState>
    )
  }
  return (
    <FeedState
      title={tab === 'trending' ? 'Nada em alta agora.' : 'Ainda não chegou nenhum post.'}
      text={
        tab === 'trending'
          ? 'Em alta mostra posts das últimas 24 h que mais receberam Drift.'
          : 'Escreva o primeiro: ele dá a volta pelos relays e volta para cá.'
      }
    >
      <PrimaryAction onClick={() => window.dispatchEvent(new CustomEvent('drift:compose'))}>
        Escrever um drift
      </PrimaryAction>
    </FeedState>
  )
}

// ─── EndOfFeed (V8.1) ────────────────────────────────────────────────

/**
 * Card sentinel quando user passa do último post da fila atual.
 *
 * User feedback 2026-05-08: travar no último post sem feedback gera
 * ambiguidade — "acabou? travou? bug?". Permitir avançar pra um card
 * de "fim" comunica explicitamente o estado, oferece ações (atualizar,
 * voltar pro topo, voltar 1).
 *
 * Visual: mesmo container de card que PostViewer (border + bg
 * drift-surface) pra continuidade visual, mas com layout centrado e
 * sem swipe handlers — só botões.
 */
function EndOfFeed({
  tab,
  onBack,
  onJumpToTop,
}: {
  tab: FeedTab
  /** Voltar 1 post (o último que o user viu). */
  onBack: () => void
  /** Jump explícito pra idx=0 (instant, sem network). */
  onJumpToTop: () => void
}) {
  const [refreshing, setRefreshing] = useState(false)
  const [statusMsg, setStatusMsg] = useState<string | null>(null)

  /**
   * Atualizar feed: re-query SQLite + mark seen + decide o que fazer
   * com o idx baseado em CRESCIMENTO da fila.
   * - Posts novos chegaram (length cresceu) → jump pra topo (user vê
   *   o conteúdo novo)
   * - Sem mudança → STAY no EndOfFeed + msg "nada de novo no momento"
   *   (user feedback 2026-05-08: "atualizar e voltar pro topo tinham
   *   o mesmo efeito" — agora se diferenciam por comportamento)
   */
  async function handleRefresh() {
    if (refreshing) return
    setRefreshing(true)
    setStatusMsg(null)
    const oldLength = useFeedStore.getState().posts.length
    try {
      await refreshFeed()
      markFeedSeen()
      const newLength = useFeedStore.getState().posts.length
      if (newLength > oldLength) {
        const delta = newLength - oldLength
        onJumpToTop()
        setStatusMsg(
          `${delta} ${delta === 1 ? 'post novo' : 'posts novos'}`,
        )
      } else {
        setStatusMsg('nada de novo no momento')
      }
    } finally {
      setTimeout(() => setRefreshing(false), 400)
      setTimeout(() => setStatusMsg(null), 3500)
    }
  }

  // 01h: fim da aba sugere a próxima (Boca a boca; dali, Global).
  const nextTab: FeedTab = tab === 'contagio' ? 'global' : 'contagio'
  return (
    <div className="relative h-full w-full overflow-y-auto" data-testid="end-of-feed">
      <FeedState
        title={`Você viu tudo de ${TAB_LABEL[tab]}.`}
        text={
          tab === 'trending'
            ? 'Posts das últimas 24 h. Os próximos chegam conforme as pessoas dão drift.'
            : 'Os próximos chegam pelos relays conforme as pessoas postam e dão drift.'
        }
      >
        <PrimaryAction onClick={() => void setFeedTab(nextTab)}>Ver {TAB_LABEL[nextTab]}</PrimaryAction>
        <SecondaryAction onClick={onJumpToTop}>Voltar ao topo</SecondaryAction>
        <button
          type="button"
          onClick={() => void handleRefresh()}
          disabled={refreshing}
          className="min-h-11 rounded-xl px-4 text-[14px] text-drift-muted hover:text-drift-text focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text disabled:cursor-wait"
        >
          {refreshing ? 'Procurando…' : 'Procurar posts novos'}
        </button>
        <button
          type="button"
          onClick={onBack}
          className="min-h-11 rounded-xl px-4 text-[14px] text-drift-muted hover:text-drift-text focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text"
        >
          Voltar 1 post
        </button>
        {/* Lily Tinder-audit 2026-05-21: idade do snapshot quando >10 min. */}
        <FeedSnapshotAgeBadge />
        {(() => {
          const backupRule = getHintRule('backup-after-post')
          if (!backupRule) return null
          return (
            <HintChip
              rule={backupRule}
              label="⚠ faça backup do nsec"
              onActivate={() => {
                const identity = useBootStore.getState().identity
                if (identity) pushLayer({ id: 'identity', component: IdentityPanel, props: { identity } })
              }}
            />
          )
        })()}
        <div className="h-5 text-[13px] text-drift-muted" aria-live="polite">
          {statusMsg ?? ''}
        </div>
      </FeedState>
    </div>
  )
}

// ─── Diagnostic panel ───────────────────────────────────────────────

// ─── Helpers de UI ──────────────────────────────────────────────────

// `timeAgo` removido em V_pre0 — vive em components/Feed/PostCard.tsx.
// Outros consumidores (PostViewer, LocalListsSettings) têm cópias
// próprias com signatures diferentes (segundos vs ms). Consolidação
// em util compartilhado é trabalho separado (Lily débito).

export default App

/**
 * Aviso fixo quando o banco caiu para memória (sem OPFS — ex.: webview
 * Electron, alguns navegadores em modo privado). Antes só aparecia no
 * painel de status; quem postava nesse modo perdia a chave no próximo
 * reload sem saber (QA-F2). Dispensável por sessão.
 */
function MemoryStorageBanner() {
  const storage = useBootStore((s) => s.storage)
  const devSeed = useBootStore((s) => s.devSeedActive)
  const [dismissed, setDismissed] = useState(
    () =>
      typeof window !== 'undefined' &&
      window.sessionStorage.getItem('drift:memory-banner-dismissed') === '1',
  )
  if (storage !== 'memory' || devSeed || dismissed) return null
  return (
    <div className="pointer-events-none absolute inset-x-0 top-3 z-20 px-4">
      <div
        role="alert"
        className="pointer-events-auto flex items-start gap-3 rounded-xl border border-drift-warning/60 bg-drift-surface px-4 py-3 font-sans text-[12px] text-drift-text"
      >
        <span className="flex-1">
          ⚠ este navegador não guarda dados do drift: sua identidade e seus posts
          locais somem ao recarregar. faça backup da chave em perfil antes de
          postar, ou use outro navegador.
        </span>
        <button
          onClick={() => {
            setDismissed(true)
            window.sessionStorage.setItem('drift:memory-banner-dismissed', '1')
          }}
          className="text-drift-muted hover:text-drift-text"
          aria-label="dispensar aviso de armazenamento"
        >
          ✕
        </button>
      </div>
    </div>
  )
}
