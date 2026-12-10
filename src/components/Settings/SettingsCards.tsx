/**
 * SettingsCards — V9.2d. Cada seção da ContentSettings vira sua
 * própria overlay focada (FullPageCard). User feedback: "cada nova
 * opção nas configurações deveria abrir o seu card exclusivo".
 *
 * Antes: SettingsRoot routava tudo pra ContentSettings (overlay grande
 * com scroll-to-anchor). Acessível mas overcrowded.
 * Agora: cada item do menu abre uma card específica:
 *
 *   FiltersCard       — toggles NSFW/spoilers/ads
 *   LocationCard      — granularidade (off/país/cidade/GPS)
 *   MapViewCard       — fechado/aberto
 *   NetworkModeCard   — clearnet/tor/onion-only + warnings de PWA/Tor
 *   BlobsCard         — Track B (IPFS/Helia status: peers + pinned)
 *   DiagnosticCard    — redefinir cache local
 *
 * Toggle/Picker helpers compartilhados entre as cards. Consomem direto
 * `setPref` da prefs store — sem callback drilling.
 *
 * Manifesto §27 (filtros locais opt-in) + §28 (privacidade pelo mínimo,
 * location off-default) + §15 (Tor anti-censura).
 *
 * ContentSettings legacy permanece (track futura limpa) pra retrocompat
 * dos indicadores 📍🌐 do header pré-V8.
 */

import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { setPref, usePrefsStore } from '../../lib/prefs'
import { dialog } from '../../lib/dialog'
import { db } from '../../lib/db'
import { useBootStore } from '../../lib/bootstrap'
import { rebuildIdentityHistory, useSyncStore } from '../../lib/sync'
import { useRelaysStore } from '../../lib/relays'
import { isTauri } from '../../lib/runtime'
import { SEED_RELAY_CONFIGS } from '../../config/relays'
import type {
  LocationGranularity,
  MapView,
  NetworkMode,
} from '../../types/drift'
import { FullPageCard } from '../UI/FullPageCard'
import { RefreshIcon } from '../UI/Icons'
import { SettingExplainer } from '../UI/SettingExplainer'
import { AccordionGroup } from '../UI/AccordionGroup'
import { RadioGroupButton } from '../UI/RadioGroupButton'
import { Btn, Callout, FOCUS, Group, Note, Segmented, ToggleRow } from './v31-ui'

// "Mapa de fundo" (tiles próprios / Sem mapa externo) mora no chunk do
// MapScreen: o mesmo código que decide o mapa, sem chunk compartilhado novo.
const MapBaseSettings = lazy(() => import('../Map/MapScreen').then((m) => ({ default: m.MapBaseSettings })))
// Collapse + SectionHeader removidos (refactor 2026-05-18): após todos
// os cards adotarem SettingExplainer, accordion não é mais usado.

// ─── Helpers ────────────────────────────────────────────────────
//
// useAccordion removido (refactor 2026-05-18): após todos os cards
// adotarem SettingExplainer, accordion não é mais usado. Cards são
// always-visible com hierarquia clara via SettingExplainer's anatomy
// (label + description + impact + meta).

function Toggle({
  label,
  hint,
  value,
  onChange,
}: {
  label: string
  hint: string
  value: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <button
      onClick={() => onChange(!value)}
      role="switch"
      aria-checked={value}
      className="flex w-full items-start justify-between gap-3.5 rounded-xl border border-drift-border/30 bg-drift-surface/30 px-4 py-3.5 text-left transition-colors hover:border-drift-accent2/25 focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-accent2/40"
    >
      <div className="flex-1 min-w-0">
        <div className="font-sans text-[13px] text-drift-text">{label}</div>
        <div className="mt-0.5 font-sans text-[10px] text-drift-muted/40">
          {hint}
        </div>
      </div>
      <div
        className={`mt-1 flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
          value
            ? 'bg-drift-accent/25'
            : 'bg-drift-border/60'
        }`}
        aria-hidden="true"
      >
        <div
          className={`h-5 w-5 rounded-full shadow-sm transition-transform ${
            value
              ? 'translate-x-5 bg-drift-accent'
              : 'translate-x-0.5 bg-drift-muted'
          }`}
        />
      </div>
    </button>
  )
}

const GRANULARITY_OPTIONS: { value: LocationGranularity; label: string; hint: string }[] = [
  { value: 'off', label: 'Desligado', hint: 'Desligado: o post sai sem local.' },
  { value: 'country', label: 'País', hint: 'País: cerca de 111 km.' },
  { value: 'city', label: 'Cidade', hint: 'Cidade: cerca de 11 km.' },
  { value: 'precise', label: 'Exato', hint: 'Exato: cerca de 1 m, mostra o quarteirão. O aparelho só pergunta quando você publica.' },
]

const MAP_VIEW_OPTIONS: { value: MapView; label: string; hint: string }[] = [
  { value: 'fit-bounds', label: 'Na região', hint: 'Começa perto da origem e de quem espalhou.' },
  { value: 'open', label: 'Mundo inteiro', hint: 'Começa com o mundo inteiro, de longe.' },
]

const NETWORK_MODE_OPTIONS: {
  value: NetworkMode
  label: string
  hintTauri: string
  hintBrowser: string
  requiresTauri: boolean
}[] = [
  {
    value: 'clearnet',
    label: '🌐 clearnet',
    hintTauri: 'WSS direto pros relays públicos (default)',
    hintBrowser: 'WSS direto pros relays públicos (default)',
    requiresTauri: false,
  },
  {
    value: 'tor',
    label: '🧅 tor',
    hintTauri: 'WSS via SOCKS5 local (arti) — IP não vaza pro relay',
    hintBrowser: 'Tor exige cliente desktop (Tauri)',
    requiresTauri: true,
  },
  {
    value: 'onion-only',
    label: '🛡 onion-only',
    hintTauri: 'só conecta a relays .onion — modo paranoia máximo',
    hintBrowser: 'onion-only exige cliente desktop (Tauri)',
    requiresTauri: true,
  },
]

interface CardProps {
  onClose: () => void
}

// ─── FiltersCard ─────────────────────────────────────────────────

export function FiltersCard({ onClose }: CardProps) {
  const prefs = usePrefsStore()
  return (
    <FullPageCard onClose={onClose} title="filtros" ariaLabel="filtros de conteúdo">
      <div className="space-y-3 px-4 py-5">
        {/* Phase 4 Ted 2026-05-18: AccordionGroup 1-aberto-por-vez,
            consistente com SettingsRoot. defaultOpen='first' = NSFW
            abre por default (mais comum). User clica outros pra
            expandir, primeiro fecha. */}
        <AccordionGroup defaultOpen="first">
        <SettingExplainer
          accordionId="filters-nsfw"
          label="conteúdo adulto e violência"
          description="Posts publicados com aviso de 'NSFW' ou 'violência' aparecem com a imagem borrada por default. Você toca pra revelar caso queira ver."
          impact="Se você ativar este toggle, esses posts aparecem normais (sem blur) direto no feed. Útil pra quem quer ver tudo sem etapa extra; ruim pra ler o feed em público."
          defaultExplained="Off. Quem marca conteúdo como adulto é o autor — você só decide se quer ver de cara ou após toque."
          reversible
        >
          <Toggle
            label="mostrar sem borrar"
            hint="quando off, imagens marcadas viram blur até toque"
            value={prefs.show_nsfw_default}
            onChange={(v) => setPref('show_nsfw_default', v)}
          />
        </SettingExplainer>

        <SettingExplainer
          accordionId="filters-spoilers"
          label="spoilers de filme/livro/série"
          description="Autores podem marcar posts como spoiler. Quando isto está ativo, esses posts ficam totalmente ocultos no feed até você decidir abrir."
          impact="Quando ligado, você não vê spoilers acidentalmente passando pelo feed. Posts marcados aparecem como card 'spoiler' clicável."
          defaultExplained="On. Maioria das pessoas prefere descobrir o final por conta própria."
          reversible
        >
          <Toggle
            label="esconder spoilers do feed"
            hint="quando on, posts marcados aparecem como card clicável"
            value={prefs.hide_spoilers}
            onChange={(v) => setPref('hide_spoilers', v)}
          />
        </SettingExplainer>

        <SettingExplainer
          accordionId="filters-ads"
          label="anúncios de divulgação"
          description="Drift não tem ads pagos. Mas autores podem marcar voluntariamente seus próprios posts como 'divulgação' (lançamento de produto, etc.). Você decide se quer ver."
          impact="Quando ligado, posts auto-marcados como divulgação ficam fora do feed. Não afeta posts não-marcados."
          defaultExplained="On. Mantém o feed mais focado em conteúdo orgânico."
          reversible
        >
          <Toggle
            label="esconder divulgações"
            hint="quando on, posts marcados como ad não aparecem"
            value={prefs.hide_ads}
            onChange={(v) => setPref('hide_ads', v)}
          />
        </SettingExplainer>
        </AccordionGroup>
      </div>
    </FullPageCard>
  )
}

// ─── LocationCard ────────────────────────────────────────────────
//
// v3.1 (Rodada 2 · F5): "Local padrão". É só o ponto de partida da tela
// de criar post; cada post ainda escolhe o seu no botão de local. Nada é
// pedido ao aparelho aqui: o local exato só é lido ao publicar.

export function LocationCard({ onClose }: CardProps) {
  const prefs = usePrefsStore()
  const current =
    GRANULARITY_OPTIONS.find((o) => o.value === prefs.location_granularity) ?? GRANULARITY_OPTIONS[0]!
  return (
    <FullPageCard onClose={onClose} title="Local padrão" ariaLabel="Local padrão">
      <div className="pb-8 font-sans">
        <Callout className="mx-4 mt-1">
          É o local que já vem escolhido quando você cria um post. Você ainda decide em cada post, no botão de
          local da tela de criar.
        </Callout>
        <div className="mx-3 mt-4">
          <Segmented<LocationGranularity>
            ariaLabel="Local padrão"
            items={GRANULARITY_OPTIONS}
            value={current.value}
            onChange={(v) => void setPref('location_granularity', v)}
          />
        </div>
        <p
          className="mx-4 mt-3 min-h-[40px] text-[13px] leading-[1.45] text-drift-body"
          aria-live="polite"
          data-testid="location-hint"
        >
          {current.hint}
        </p>
        <Note>
          Desligado é o padrão. Quanto mais preciso o padrão, mais fácil esquecer e mostrar mais do que queria.
        </Note>
      </div>
    </FullPageCard>
  )
}

// ─── MapViewCard ─────────────────────────────────────────────────
//
// v3.1: "Mapa" — enquadramento ao abrir o mapa de um post.

export function MapViewCard({ onClose }: CardProps) {
  const prefs = usePrefsStore()
  const current = MAP_VIEW_OPTIONS.find((o) => o.value === prefs.map_view) ?? MAP_VIEW_OPTIONS[0]!
  return (
    <FullPageCard onClose={onClose} title="Mapa" ariaLabel="Mapa">
      <div className="pb-8 font-sans">
        <Callout className="mx-4 mt-1">
          Quando você abre o mapa de um post, ele pode começar na região por onde o post passou ou no mundo
          inteiro. Dá para aproximar e afastar depois.
        </Callout>
        <div className="mx-3 mt-4">
          <Segmented<MapView>
            ariaLabel="Enquadramento ao abrir o mapa"
            items={MAP_VIEW_OPTIONS}
            value={current.value}
            onChange={(v) => void setPref('map_view', v)}
          />
        </div>
        <p className="mx-4 mt-3 min-h-[40px] text-[13px] leading-[1.45] text-drift-body" aria-live="polite">
          {current.hint}
        </p>

        <Suspense fallback={<div className="min-h-[220px]" aria-busy="true" />}>
          <MapBaseSettings />
        </Suspense>
      </div>
    </FullPageCard>
  )
}

// ─── NetworkModeCard ─────────────────────────────────────────────

export function NetworkModeCard({ onClose }: CardProps) {
  const prefs = usePrefsStore()
  const relaysList = useRelaysStore((s) => s.list)
  const bootStep = useBootStore((s) => s.step)
  const degradedReasons = useBootStore((s) => s.degradedReasons)
  const tauriRuntime = isTauri()
  // Item #5 fricção iniciante 2026-05-23: warning "REINICIA app" gerava
  // ansiedade ao abrir a tela mesmo sem interação. Agora warning só
  // aparece DEPOIS do user iniciar uma mudança (clique num radio
  // diferente do atual). Confirmação do reload continua no dialog.
  const [hasInteracted, setHasInteracted] = useState(false)

  // Anti-isolation: onion-only sem nenhum relay com alias .onion.
  const onionAvailable = (() => {
    if (prefs.network_mode !== 'onion-only') return true
    const onionByUrl = new Map<string, string>()
    for (const cfg of SEED_RELAY_CONFIGS) {
      if (cfg.onion) onionByUrl.set(cfg.url, cfg.onion)
    }
    return relaysList.some((r) => r.enabled && onionByUrl.has(r.url))
  })()

  // PWA browser não roteia via Tor — leak silencioso.
  const torSelectedInPwa =
    !tauriRuntime &&
    (prefs.network_mode === 'tor' || prefs.network_mode === 'onion-only')

  // Boot terminou em erro com Tor configurado.
  const torConfiguredButBootError =
    tauriRuntime &&
    (prefs.network_mode === 'tor' || prefs.network_mode === 'onion-only') &&
    bootStep === 'error'

  // Razão Tor-related no degradedReasons (boot ready mas Tor não roda).
  const torDegradedReason = degradedReasons.find(
    (r) => r.code === 'TOR_BOOTSTRAP_FAILED' || r.code === 'TOR_FEATURE_OFF',
  )

  async function changeMode(v: NetworkMode) {
    if (v === prefs.network_mode) return
    // Marca interação ANTES de abrir o dialog — assim mesmo se user
    // cancelar, o warning continua visível como contexto pro próximo
    // clique. Item #5 fricção iniciante 2026-05-23.
    setHasInteracted(true)
    const next = v === 'tor' || v === 'onion-only' ? 'Tor' : 'clearnet'
    const ok = await dialog.confirm(
      `Trocar para ${next} exige recarregar a aba para aplicar.`,
      {
        title: 'modo de rede',
        okLabel: 'recarregar',
      },
    )
    if (!ok) return
    await setPref('network_mode', v)
    window.location.reload()
  }

  return (
    <FullPageCard onClose={onClose} title="modo de rede" ariaLabel="modo de rede">
      <div className="space-y-3 px-4 py-5">
        {/* Refactor 2026-05-18: setting-explainer com warning destrutivo
            (reload exigido), defaults justificados, impacto observável
            por opção. Jargão técnico ('scaffold em PWA. tor real: build
            Tauri --features arti') traduzido pra plain language. */}
        <SettingExplainer
          label="como o app se conecta"
          description="O Drift se conecta a servidores Nostr (chamados relays) pra trocar posts com outras pessoas. Aqui você escolhe o caminho que esses dados tomam."
          impact="Internet normal (clearnet) é o padrão — funciona em qualquer dispositivo. Tor esconde seu IP, ótimo pra contornar bloqueios regionais, mas exige o app desktop. Em PWA navegador, escolher Tor NÃO faz nada — seu IP continua exposto."
          defaultExplained="Internet normal. Funciona universalmente; mudar pra Tor é decisão consciente de privacidade adicional."
          // Item #5 fricção iniciante 2026-05-23: warning só após interação.
          // Antes: amber alert aparecia ao abrir a tela mesmo sem ter
          // selecionado nada — gerava ansiedade. Dialog de confirmação já
          // alerta sobre o reload no momento da ação destrutiva.
          {...(hasInteracted
            ? { warning: 'Mudar este setting REINICIA o app pra aplicar. Você vai perder qualquer ação não-publicada.' }
            : {})}
          reversible
          reference="manifesto §15 — anti-censura por país"
        >
          <div className="space-y-3">
            <RadioGroupButton<NetworkMode>
              ariaLabel="modo de rede"
              columns={3}
              value={prefs.network_mode}
              onChange={(v) => void changeMode(v)}
              options={NETWORK_MODE_OPTIONS.map((opt) => ({
                value: opt.value,
                label: opt.label,
                hint: tauriRuntime ? opt.hintTauri : opt.hintBrowser,
                disabled: opt.requiresTauri && !tauriRuntime,
              }))}
            />

            {torSelectedInPwa && (
              <Alert
                tone="error"
                title={`modo ${prefs.network_mode === 'tor' ? 'tor' : 'onion-only'} em PWA — IP vaza`}
              >
                PWA browser não roteia via Tor. Conexão continua <strong>clearnet</strong>.
              </Alert>
            )}
            {torConfiguredButBootError && (
              <Alert tone="error" title="tor configurado mas boot falhou">
                Modo <code>{prefs.network_mode}</code> ativo mas boot não completou. Volte pra clearnet.
              </Alert>
            )}
            {torDegradedReason && (
              <Alert tone="warn" title="tor não conectou — modo degradado">
                {torDegradedReason.code === 'TOR_FEATURE_OFF'
                  ? 'Build sem feature arti. '
                  : 'Bootstrap Tor falhou. '}
                Tráfego em clearnet.
              </Alert>
            )}
            {!onionAvailable && (
              <Alert tone="error" title="onion-only sem relay .onion disponível">
                Nenhum relay habilitado tem alias .onion. App isolado.
              </Alert>
            )}
          </div>
        </SettingExplainer>
      </div>
    </FullPageCard>
  )
}

function Alert({
  tone,
  title,
  children,
}: {
  tone: 'error' | 'warn'
  title: string
  children: React.ReactNode
}) {
  const colors =
    tone === 'error'
      ? 'border-drift-danger/20 bg-drift-danger/5 text-drift-danger'
      : 'border-drift-warning/20 bg-drift-warning/5 text-drift-warning'
  const titleColor = tone === 'error' ? 'text-drift-danger' : 'text-drift-warning'
  return (
    <div role="alert" className={`rounded-xl border px-4 py-3 font-sans text-[11px] leading-relaxed ${colors}`}>
      <strong className={`block text-[12px] ${titleColor}`}>{title}</strong>
      <span className="mt-1 block opacity-50">{children}</span>
    </div>
  )
}

// ─── BlobsCard (Track B.3) ────────────────────────────────────────

/**
 * BlobsCard — status do Helia/IPFS local.
 *
 * Track B.3 (manifesto §16 — disponibilidade distribuída): mostra
 * pra que ponto o user está contribuindo. "Servindo N blobs a M peers"
 * dá feedback concreto de "minha cópia está disponível pra outros".
 *
 * Init é lazy: só baixa o ecosystem Helia (~950 KiB) quando o user abre
 * este card. Antes disso, status é "não inicializado". Botão explícito
 * "ligar Helia" — manifesto §17 (sem chave mestra, opt-in vence).
 */
export function BlobsCard({ onClose }: CardProps) {
  type Stats = { running: boolean; peerCount: number; pinnedCount: number }
  const useIpfs = usePrefsStore((s) => s.use_ipfs)
  const [stats, setStats] = useState<Stats | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [stopping, setStopping] = useState(false)

  /**
   * Toggle do use_ipfs pref. Quando user desliga com Helia rodando,
   * disparamos `disposeHelia()` em background — encerra libp2p e
   * elimina o WS chatter imediatamente. Não bloqueia o setPref
   * (UI atualiza sincronamente).
   */
  async function handleToggleIpfs(v: boolean) {
    usePrefsStore.setState({ use_ipfs: v })
    setPref('use_ipfs', v).catch(() => {})
    if (!v && stats?.running) {
      // dispose silencioso — falha não importa, watcher pega depois
      try {
        const helia = await import('../../lib/helia')
        await helia.disposeHelia()
      } catch {
        // ignora
      }
      setStats(null)
    }
  }

  async function refresh() {
    setLoading(true)
    setError(null)
    try {
      const helia = await import('../../lib/helia')
      const s = await helia.heliaStats()
      setStats(s)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  /**
   * Desliga Helia explicitamente. User feedback 2026-05-08 (Robin
   * diagnóstico): libp2p autodial mantém WS connections abertas
   * indefinidamente, gerando ruído de rede mesmo quando user não
   * está usando o Drift ativamente. Botão "desligar" dá controle
   * — manifesto §17 (sem chave mestra: opt-in vence).
   *
   * NÃO afeta blobs já pinados localmente (IndexedDB persiste).
   * Próxima vez que user upar/fetcher um blob com cid, Helia
   * re-inicializa (lazy via getHelia singleton).
   */
  async function handleStop() {
    if (stopping) return
    setStopping(true)
    setError(null)
    try {
      const helia = await import('../../lib/helia')
      await helia.disposeHelia()
      setStats(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setStopping(false)
    }
  }

  // Auto-fetch stats on mount quando pref está ativa — sem isso,
  // fechar e reabrir o card mostra "inicializar" em vez do estado real.
  useEffect(() => {
    if (useIpfs && !stats && !loading) void refresh()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-refresh a cada 5s enquanto card está aberto E Helia rodando.
  useEffect(() => {
    if (!stats?.running) return
    const id = setInterval(() => void refresh(), 5_000)
    return () => clearInterval(id)
  }, [stats?.running])

  return (
    <FullPageCard
      onClose={onClose}
      title="blobs (ipfs)"
      ariaLabel="status helia ipfs"
    >
      <div className="space-y-3 px-4 py-5">
        <SettingExplainer
          label="distribuir imagens via IPFS"
          description="Quando ligado, seu dispositivo participa de uma rede P2P (IPFS via Helia) servindo cópias de imagens que você baixou pra outros usuários. Reduz dependência de servidor central."
          impact="Custo: banda extra (uns MB/min enquanto rede ativa), uso de RAM moderado, conexões libp2p mantidas abertas. Benefício: melhor disponibilidade quando servidor central cai, manifesto §16 (disponibilidade distribuída). Ligar mostra estatísticas (peers, blobs servidos). Desligar termina conexões mas não apaga blobs já baixados."
          defaultExplained="Desligado. IPFS consome recursos contínuos — ligue se você quer participar ativamente da rede ou se notou imagens lentas via HTTP."
          reversible
          level="advanced"
          reference="manifesto §16 — disponibilidade distribuída"
        >
          <Toggle
            label="ligar IPFS"
            hint="quando on, sua banda ajuda a distribuir imagens da rede"
            value={useIpfs}
            onChange={(v) => void handleToggleIpfs(v)}
          />

          {!useIpfs && (
            <div className="mt-3 rounded-xl border border-drift-border/40 bg-drift-surface/40 px-4 py-3 font-sans text-[11px] text-drift-body">
              IPFS desligado. Imagens carregam normalmente via HTTP (servidor central).
            </div>
          )}

          {useIpfs && !stats && !loading && (
            <button
              onClick={() => void refresh()}
              className="w-full rounded-xl bg-drift-accent2 px-4 py-3 font-sans text-[12px] uppercase tracking-meta font-medium text-drift-bg transition-colors hover:bg-drift-accent2/85 focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-accent2/40"
            >
              ⊕ inicializar helia
            </button>
          )}

          {useIpfs && loading && (
            <div className="px-1 font-sans text-[11px] text-drift-muted/50">
              inicializando helia…
            </div>
          )}

          {useIpfs && error && (
            <div className="rounded-xl border border-drift-danger/20 bg-drift-danger/5 px-4 py-2.5 font-sans text-[11px] text-drift-danger">
              falha: {error}
            </div>
          )}

          {useIpfs && stats && (
            <div className="space-y-3 rounded-xl border border-drift-border/30 bg-drift-surface/30 p-4 font-sans text-[12px]">
              <Row
                label="estado"
                value={stats.running ? '● rodando' : '○ parado'}
                valueClass={stats.running ? 'text-drift-spread' : 'text-drift-muted'}
              />
              <Row
                label="peers conectados"
                value={String(stats.peerCount)}
                valueClass="text-drift-text"
              />
              <Row
                label="blobs servindo"
                value={String(stats.pinnedCount)}
                valueClass="text-drift-text"
              />
              <div className="mt-3 flex gap-2">
                <button
                  onClick={() => void refresh()}
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-drift-border/30 bg-drift-surface/30 px-3 py-2.5 text-[12px] uppercase tracking-meta text-drift-muted transition-colors hover:text-drift-text focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-accent2/40"
                >
                  <RefreshIcon size={14} /> atualizar
                </button>
                {stats.running && (
                  <button
                    onClick={() => void handleStop()}
                    disabled={stopping}
                    className="flex-1 rounded-xl border border-drift-danger/20 bg-drift-danger/5 px-3 py-2.5 text-[12px] uppercase tracking-meta text-drift-danger transition-colors hover:bg-drift-danger/10 disabled:opacity-25 focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-danger/30"
                  >
                    {stopping ? 'desligando…' : '⊗ desligar'}
                  </button>
                )}
              </div>
            </div>
          )}
        </SettingExplainer>
      </div>
    </FullPageCard>
  )
}

function Row({
  label,
  value,
  valueClass,
}: {
  label: string
  value: string
  valueClass: string
}) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-[11px] uppercase tracking-meta text-drift-muted/50">
        {label}
      </span>
      <span className={`text-[12px] ${valueClass}`}>{value}</span>
    </div>
  )
}

// ─── PeersCard (Fase 6 — P2P discovery) ─────────────────────────

/**
 * PeersCard — UI para os 4 mecanismos de discovery P2P.
 *
 * Manifesto §12 (multi-transport), §15 (anti-censura), §16
 * (disponibilidade distribuída), §31.3 (resiliência offline).
 *
 * Seções:
 *  1. Meu QR / Link — exibe QR + copy/share link
 *  2. Conectar — scan QR (camera/foto) + paste nprofile/npub
 *  3. Bundle offline — export + import .json (sneakernet)
 *  4. Auto-discovery — toggle p2p_auto_follows (NIP-02)
 */
export function PeersCard({ onClose }: CardProps) {
  // useAccordion removido (refactor 2026-05-18): 4 SettingExplainer cards
  // always-visible. Power-user card; scroll é aceitável.
  const identity = useBootStore((s) => s.identity)
  const prefs = usePrefsStore()
  const [qrUrl, setQrUrl] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [npubCopied, setNpubCopied] = useState(false)
  const [peerInput, setPeerInput] = useState('')
  const [connecting, setConnecting] = useState(false)
  const [connectError, setConnectError] = useState<string | null>(null)
  const [connectOk, setConnectOk] = useState(false)
  const [scanError, setScanError] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const [importResult, setImportResult] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const [exportResult, setExportResult] = useState<string | null>(null)
  // ID estável pra scanFile (html5-qrcode precisa de um element id, mas
  // usa um div oculto — não renderiza nada visível).
  const [scanDivId] = useState(() => 'qr-decode-' + Math.random().toString(36).slice(2, 8))

  useEffect(() => {
    if (!identity) return
    void import('../../lib/transport/webrtc').then(({ generatePeerQR }) => {
      void import('../../lib/relays').then(({ activeWriteRelays }) => {
        const hints = activeWriteRelays().slice(0, 3)
        void generatePeerQR(identity.npub, hints).then(setQrUrl)
      })
    })
  }, [identity])

  async function handleCopyLink() {
    if (!identity) return
    const { buildPeerURL } = await import('../../lib/transport/webrtc')
    const { activeWriteRelays } = await import('../../lib/relays')
    const hints = activeWriteRelays().slice(0, 3)
    const url = buildPeerURL(identity.npub, hints)
    if (typeof navigator.share === 'function') {
      await navigator.share({ url, title: 'drift peer' })
    } else if (navigator.clipboard) {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  async function handleCopyNpub() {
    if (!identity?.npubBech32 || !navigator.clipboard) return
    await navigator.clipboard.writeText(identity.npubBech32)
    setNpubCopied(true)
    setTimeout(() => setNpubCopied(false), 2000)
  }

  async function handleConnect() {
    const raw = peerInput.trim()
    if (!raw) return
    setConnecting(true)
    setConnectError(null)
    setConnectOk(false)
    try {
      const { decodePeerLink, connectTo } = await import('../../lib/transport/webrtc')
      const parsed = decodePeerLink(raw)
      if (!parsed) {
        setConnectError('formato invalido — cole um npub1... ou nprofile1...')
        return
      }
      if (identity && parsed.npubHex === identity.npub) {
        setConnectError('esse link é seu — compartilhe com outro peer')
        return
      }
      await connectTo(parsed.npubHex)
      setConnectOk(true)
      setPeerInput('')
      setTimeout(() => setConnectOk(false), 3000)
    } catch (err) {
      setConnectError(err instanceof Error ? err.message : String(err))
    } finally {
      setConnecting(false)
    }
  }

  async function handleScanFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setScanError(null)
    try {
      const { Html5Qrcode } = await import('html5-qrcode')
      const scanner = new Html5Qrcode(scanDivId)
      const result = await scanner.scanFile(file, false)
      scanner.clear()
      setPeerInput(result)
    } catch {
      setScanError('nenhum QR encontrado na imagem')
    }
    e.target.value = ''
  }

  async function handleExport() {
    if (!identity) return
    setExporting(true)
    setExportResult(null)
    try {
      const { db } = await import('../../lib/db')
      const { exportBundle } = await import('../../lib/transport/webrtc')
      type RawRow = { raw_event: string | null }
      const npub = identity.npub
      const rows = await db.exec<RawRow>(
        `SELECT raw_event FROM posts WHERE author_pub = ? AND raw_event IS NOT NULL
         UNION ALL
         SELECT raw_event FROM spreads WHERE spreader_pub = ? AND raw_event IS NOT NULL
         UNION ALL
         SELECT raw_event FROM buries WHERE burier_pub = ? AND raw_event IS NOT NULL
         LIMIT 500`,
        [npub, npub, npub],
      )
      const seen = new Set<string>()
      const events: import('../../types/nostr').SignedEvent[] = []
      for (const row of rows) {
        if (!row.raw_event) continue
        try {
          const ev = JSON.parse(row.raw_event) as import('../../types/nostr').SignedEvent
          if (!ev.id || seen.has(ev.id)) continue
          seen.add(ev.id)
          events.push(ev)
        } catch { /* malformed */ }
      }
      if (events.length === 0) {
        setExportResult('nenhum evento pra exportar')
        return
      }
      const bundle = exportBundle(events)
      const blob = new Blob([bundle.json], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `drift-bundle-${new Date().toISOString().slice(0, 10)}.json`
      a.click()
      URL.revokeObjectURL(url)
      setExportResult(`${bundle.eventCount} evento${bundle.eventCount !== 1 ? 's' : ''} exportado${bundle.eventCount !== 1 ? 's' : ''}`)
    } catch (err) {
      setExportResult(`falha: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setExporting(false)
    }
  }

  async function handleImportFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setImporting(true)
    setImportResult(null)
    try {
      const text = await file.text()
      const { importBundle } = await import('../../lib/transport/webrtc')
      const { onNostrEvent } = await import('../../lib/events')
      const events = await importBundle(text)
      for (const ev of events) {
        onNostrEvent(ev)
      }
      setImportResult(`${events.length} evento${events.length !== 1 ? 's' : ''} importado${events.length !== 1 ? 's' : ''}`)
    } catch (err) {
      setImportResult(`falha: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setImporting(false)
      e.target.value = ''
    }
  }

  return (
    <FullPageCard onClose={onClose} title="peers P2P" ariaLabel="conexao peer-to-peer">
      <div className="space-y-3 px-4 py-5">
        <AccordionGroup defaultOpen="first">
        {/* ── 1. Meu QR / Link ──────────────────────────────────── */}
        <SettingExplainer
          accordionId="peers-qr"
          label="meu QR / link de perfil"
          description="Seu QR e link compartilham sua identidade pública (npub) com outros usuários do Drift. Quem escaneia ou abre o link consegue te seguir."
          impact="Compartilhar não revela seu nsec (chave privada). Só revela sua identidade pública — a mesma que aparece quando você posta. Útil pra conectar offline (impressão, mostrar tela) ou via apps que aceitam links (chat, email)."
          defaultExplained="Sempre disponível. QR e link são gerados localmente da sua npub — sem servidor central."
          reversible
          reference="manifesto §3 — identidade portável"
        >
          <div className="space-y-2">
            <div className="rounded-xl border border-drift-border/30 bg-drift-surface/30 p-5">
              {qrUrl ? (
                <div className="flex flex-col items-center gap-3">
                  <img
                    src={qrUrl}
                    alt="QR code do meu perfil"
                    width={200}
                    height={200}
                    className="rounded-lg"
                  />
                  <button
                    onClick={() => void handleCopyNpub()}
                    disabled={!identity?.npubBech32}
                    aria-label="copiar npub"
                    title={identity?.npubBech32 ?? ''}
                    className="group flex items-center gap-2 rounded-lg border border-drift-border/30 bg-drift-surface/40 px-2.5 py-1.5 font-sans text-[10px] text-drift-muted/60 transition-colors hover:border-drift-accent2/30 hover:text-drift-accent2 focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-accent2/40"
                  >
                    <span className="break-all">
                      {identity?.npubBech32
                        ? identity.npubBech32.slice(0, 20) + '…' + identity.npubBech32.slice(-8)
                        : ''}
                    </span>
                    <span aria-hidden="true" className="shrink-0">
                      {npubCopied ? '✓' : '⎘'}
                    </span>
                  </button>
                </div>
              ) : (
                <div className="font-sans text-[11px] text-drift-muted/40 text-center py-8">
                  gerando QR…
                </div>
              )}
            </div>
            <button
              onClick={() => void handleCopyLink()}
              className="w-full rounded-xl bg-drift-accent2 px-4 py-3 font-sans text-[12px] uppercase tracking-meta font-medium text-drift-bg transition-colors hover:bg-drift-accent2/85 active:bg-drift-accent2/75 focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-accent2/40"
            >
              {copied ? '✓ copiado' : typeof navigator.share === 'function' ? '↗ compartilhar link' : '⎘ copiar link'}
            </button>
          </div>
        </SettingExplainer>

        {/* ── 2. Conectar (scan + paste) ─────────────────────────── */}
        <SettingExplainer
          accordionId="peers-connect"
          label="conectar com outro usuário"
          description="Escaneie o QR de alguém ou cole a npub/nprofile pra estabelecer conexão P2P direta. Bypassa relays — fala direto com o peer."
          impact="Conexão direta significa que seu IP fica visível pro peer (não tem proxy/relay no meio). Bom pra trocar posts/eventos rápido com peers conhecidos. Ruim pra conectar com desconhecidos — expõe sua localização de rede."
          defaultExplained="Manual — você decide com quem conectar. P2P direto é opt-in (manifesto §15 anti-censura por país, §28 privacidade)."
          warning="Conexão direta expõe seu IP pro peer escolhido. Não use com desconhecidos."
          reversible
          level="advanced"
          reference="manifesto §15, §28"
        >
          <div className="space-y-2">
              <div id={scanDivId} className="hidden" />
              <div className="flex gap-2">
                <label className="flex flex-1 cursor-pointer items-center justify-center rounded-xl border border-drift-accent2/25 bg-drift-surface/30 px-3 py-3 font-sans text-[12px] uppercase tracking-meta text-drift-accent2 transition-colors hover:bg-drift-accent2/10 focus-within:ring-2 focus-within:ring-drift-accent2/40">
                  ◉ câmera
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={(e) => void handleScanFile(e)}
                    className="sr-only"
                  />
                </label>
                <label className="flex flex-1 cursor-pointer items-center justify-center rounded-xl border border-drift-border/30 bg-drift-surface/30 px-3 py-3 font-sans text-[12px] uppercase tracking-meta text-drift-muted transition-colors hover:border-drift-accent2/25 hover:text-drift-accent2 focus-within:ring-2 focus-within:ring-drift-accent2/40">
                  ▣ galeria
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => void handleScanFile(e)}
                    className="sr-only"
                  />
                </label>
              </div>
              {scanError && (
                <div className="rounded-xl border border-drift-danger/20 bg-drift-danger/5 px-4 py-2.5 font-sans text-[11px] text-drift-danger">
                  {scanError}
                </div>
              )}

              <input
                type="text"
                value={peerInput}
                onChange={(e) => {
                  setPeerInput(e.target.value)
                  setConnectError(null)
                  setConnectOk(false)
                }}
                placeholder="npub1… ou nprofile1…"
                className="w-full rounded-xl border border-drift-border/30 bg-drift-surface/30 px-4 py-3 font-sans text-[12px] text-drift-text placeholder:text-drift-muted/70 focus:border-drift-accent2/40 focus:outline-none focus:ring-1 focus:ring-drift-accent2/20"
              />
              <button
                onClick={() => void handleConnect()}
                disabled={connecting || !peerInput.trim()}
                className="w-full rounded-xl bg-drift-accent2 px-4 py-3 font-sans text-[12px] uppercase tracking-meta font-medium text-drift-bg transition-colors hover:bg-drift-accent2/85 active:bg-drift-accent2/75 disabled:cursor-not-allowed disabled:opacity-25 focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-accent2/40"
              >
                {connecting ? 'conectando…' : connectOk ? '✓ conectado' : '⊕ conectar'}
              </button>
              {connectError && (
                <div className="rounded-xl border border-drift-danger/20 bg-drift-danger/5 px-4 py-2.5 font-sans text-[11px] text-drift-danger">
                  {connectError}
                </div>
              )}
          </div>
        </SettingExplainer>

        {/* ── 3. Bundle offline ──────────────────────────────────── */}
        <SettingExplainer
          accordionId="peers-bundle"
          label="bundle offline (sneakernet)"
          description="Exporta seus posts (kind 9078), drifts (9079), sinks (9080) e reports (9081) num arquivo .json. Você passa pra outra pessoa via USB, airdrop, email ou qualquer canal — ela importa e os eventos materializam no banco local dela."
          impact="Os eventos são re-distribuídos via canal não-Nostr (offline ou bloqueado). Útil em regiões com internet censurada (manifesto §15). Quem recebe vê seus posts como se viessem dos relays normais (são imutáveis e assinados). Eventos antigos não são re-publicados se a outra pessoa já os tem."
          defaultExplained="Manual. Sneakernet (passar via mídia física) é fallback pra anti-censura, não fluxo principal."
          reversible
          level="advanced"
          reference="manifesto §15, §16 — disponibilidade distribuída"
        >
          <div className="space-y-2">
              <div className="flex gap-2">
                <button
                  onClick={() => void handleExport()}
                  disabled={exporting || !identity}
                  className="flex-1 rounded-xl border border-drift-accent2/25 bg-drift-surface/30 px-3 py-3 font-sans text-[12px] uppercase tracking-meta text-drift-accent2 transition-colors hover:bg-drift-accent2/10 disabled:cursor-not-allowed disabled:opacity-25 focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-accent2/40"
                >
                  {exporting ? 'exportando…' : '↑ exportar'}
                </button>
                <label className="flex flex-1 cursor-pointer items-center justify-center rounded-xl border border-drift-accent2/25 bg-drift-surface/30 px-3 py-3 font-sans text-[12px] uppercase tracking-meta text-drift-accent2 transition-colors hover:bg-drift-accent2/10 focus-within:ring-2 focus-within:ring-drift-accent2/40">
                  {importing ? 'importando…' : '↓ importar'}
                  <input
                    type="file"
                    accept=".json,application/json"
                    onChange={(e) => void handleImportFile(e)}
                    className="sr-only"
                    disabled={importing}
                  />
                </label>
              </div>
              {exportResult && (
                <div
                  className={`rounded-xl border px-4 py-2.5 font-sans text-[11px] ${
                    exportResult.startsWith('falha') || exportResult.startsWith('nenhum')
                      ? 'border-drift-warning/20 bg-drift-warning/5 text-drift-warning'
                      : 'border-drift-spread/20 bg-drift-spread/5 text-drift-spread'
                  }`}
                >
                  {exportResult}
                </div>
              )}
              {importResult && (
                <div
                  className={`rounded-xl border px-4 py-2.5 font-sans text-[11px] ${
                    importResult.startsWith('falha')
                      ? 'border-drift-danger/20 bg-drift-danger/5 text-drift-danger'
                      : 'border-drift-spread/20 bg-drift-spread/5 text-drift-spread'
                  }`}
                >
                  {importResult}
                </div>
              )}
          </div>
        </SettingExplainer>

        {/* ── 4. Auto-discovery (NIP-02) ─────────────────────────── */}
        <SettingExplainer
          accordionId="peers-auto"
          label="auto-conectar com quem você segue"
          description="Quando ligado, o app tenta abrir conexões P2P diretas com cada pessoa que você segue. Acelera sync de posts deles."
          impact="Acelera o feed (posts deles chegam direto, sem passar por relay). Custa banda contínua (mantém N conexões abertas). E expõe seu IP pra TODOS que você segue — eles podem ver de onde você se conecta."
          defaultExplained="Desligado. Manifesto §28: privacidade pelo mínimo. Auto-conectar viola isso por default — só ligue se confia em todos que segue."
          warning="Quem você segue passa a ver seu IP. Não ligue se segue contas anônimas/desconhecidas."
          reversible
          level="advanced"
          reference="manifesto §28 — privacidade pelo mínimo"
        >
          <Toggle
            label="ligar auto-discovery via NIP-02"
            hint="conecta P2P direto com cada pessoa que você segue"
            value={prefs.p2p_auto_follows}
            onChange={(v) => void setPref('p2p_auto_follows', v)}
          />
        </SettingExplainer>
        </AccordionGroup>
      </div>
    </FullPageCard>
  )
}

// ─── DiagnosticCard ──────────────────────────────────────────────
//
// v3.1 (Rodada 2 · F5): "Reconstruir banco local" (linha de Ajustes ›
// Sistema). Duas ações manuais: buscar todos os meus posts (sem limite
// de data) e reconstruir o banco deste aparelho. A chave e as
// preferências ficam.

export function DiagnosticCard({ onClose }: CardProps) {
  const [rebuilding, setRebuilding] = useState(false)
  const npub = useBootStore((s) => s.identity?.npub) ?? null
  const rebuildsInProgress = useSyncStore((s) => s.rebuildsInProgress)
  const historyRebuilding = npub ? rebuildsInProgress.includes(npub) : false

  // V9.10: startSync só olha os últimos 7 dias. Aqui buscamos TUDO da
  // identidade atual (authors=[npub], sem since), útil ao trocar de
  // aparelho ou de versão.
  async function handleFetchHistory() {
    if (!npub) {
      await dialog.alert('A identidade ainda está carregando. Tente de novo em instantes.', {
        title: 'Ainda não deu',
      })
      return
    }
    if (historyRebuilding) return
    try {
      await rebuildIdentityHistory(npub)
      await dialog.alert(
        'Os posts antigos que os relays ainda guardam foram baixados para este aparelho. Pode ser preciso recarregar o feed para ver.',
        { title: 'Busca concluída' },
      )
    } catch (err) {
      await dialog.alert(`Não deu: ${err instanceof Error ? err.message : String(err)}`, {
        title: 'Busca falhou',
      })
    }
  }

  async function handleRebuild() {
    const ok = await dialog.confirm(
      'A chave e as preferências ficam. Posts, drifts, sinks e denúncias guardados neste aparelho são apagados e baixados de novo dos relays.\n\nO app recarrega em seguida.',
      {
        title: 'Reconstruir banco local?',
        dangerous: true,
        okLabel: 'Reconstruir',
      },
    )
    if (!ok) return
    setRebuilding(true)
    try {
      await db.rebuildDomainSchema()
      location.reload()
    } catch (err) {
      setRebuilding(false)
      await dialog.alert(`Não deu: ${err instanceof Error ? err.message : String(err)}`, {
        title: 'Reconstrução falhou',
      })
    }
  }

  return (
    <FullPageCard
      onClose={onClose}
      title="Reconstruir banco local"
      ariaLabel="Reconstruir banco local"
      escDismissible={!rebuilding}
    >
      <div className="pb-8 font-sans">
        <Group title="Meus posts antigos" className="!mt-1">
          <div className="space-y-3 px-4 py-3.5">
            <p className="text-[13px] leading-[1.45] text-drift-body">
              Ao abrir, o app baixa só os últimos 7 dias. Se você usa esta identidade há mais tempo, busque o resto
              aqui. Em rede lenta pode levar alguns minutos.
            </p>
            <Btn
              kind="line"
              className="w-full disabled:opacity-50"
              onClick={() => void handleFetchHistory()}
              disabled={historyRebuilding || !npub}
            >
              <RefreshIcon size={16} />
              {historyRebuilding ? 'Buscando…' : 'Buscar todos os meus posts'}
            </Btn>
          </div>
        </Group>

        <Group title="Banco deste aparelho">
          <div className="space-y-3 px-4 py-3.5">
            <p className="text-[13px] leading-[1.45] text-drift-body">
              Para quando algo travou depois de uma atualização. Apaga o que está guardado neste aparelho e baixa
              de novo dos relays. A chave e as preferências ficam.
            </p>
            <Btn
              kind="alert"
              className="w-full disabled:opacity-50"
              onClick={() => void handleRebuild()}
              disabled={rebuilding}
            >
              {rebuilding ? 'Reconstruindo…' : 'Reconstruir banco local'}
            </Btn>
          </div>
        </Group>
        <Note>Nada se perde: os relays guardam os posts. Só leva alguns segundos para baixar de novo.</Note>
      </div>
    </FullPageCard>
  )
}

// ─── PermissionsCard ────────────────────────────────────────────

type PermissionKey = 'geolocation' | 'camera'
type PermState = 'granted' | 'denied' | 'prompt' | 'unsupported'

const PERM_ITEMS: {
  key: PermissionKey
  label: string
  hint: string
  requestFn: () => Promise<void>
}[] = [
  {
    key: 'geolocation',
    label: 'GPS / localização',
    hint: 'necessário pra location nos posts e mapa de spread',
    requestFn: () =>
      new Promise<void>((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(
          () => resolve(),
          (err) => reject(new Error(err.message)),
          { timeout: 10000 },
        ),
      ),
  },
  {
    key: 'camera',
    label: 'câmera',
    hint: 'usada pelo scanner QR em peers P2P',
    requestFn: async () => {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true })
      stream.getTracks().forEach((t) => t.stop())
    },
  },
  // microphone removido em 2026-05-23 (Barney audit) — entry era
  // 'reservado pra speech/notas de voz futuro' sem feature consumindo.
  // Cliente oficial Drift não usa microfone; manifesto §28 (privacidade
  // pelo mínimo) desaconselha permissão sem feature ativa. Re-introduzir
  // quando voice notes virarem feature real.
]

function stateLabel(s: PermState): { text: string; color: string } {
  switch (s) {
    case 'granted':
      return { text: 'permitido', color: 'text-drift-spread' }
    case 'denied':
      return { text: 'bloqueado', color: 'text-drift-danger' }
    case 'prompt':
      return { text: 'não solicitado', color: 'text-drift-muted' }
    case 'unsupported':
      return { text: 'indisponível', color: 'text-drift-muted' }
  }
}

export function PermissionsCard({ onClose }: CardProps) {
  const [perms, setPerms] = useState<Record<PermissionKey, PermState>>({
    geolocation: 'prompt',
    camera: 'prompt',
  })
  const [requesting, setRequesting] = useState<PermissionKey | null>(null)

  const queryAll = useCallback(async () => {
    const next: Record<PermissionKey, PermState> = {
      geolocation: 'prompt',
      camera: 'prompt',
    }
    for (const item of PERM_ITEMS) {
      try {
        const status = await navigator.permissions.query({
          name: item.key as PermissionName,
        })
        next[item.key] = status.state as PermState
      } catch {
        // Safari/iOS não suporta permissions.query pra camera/mic.
        // Se a API nativa existe (getUserMedia / geolocation), mostra
        // como 'prompt' pra que o botão "solicitar" apareça. Caso
        // contrário, marca como 'unsupported'.
        const hasNativeApi =
          item.key === 'geolocation'
            ? !!navigator.geolocation
            : !!navigator.mediaDevices?.getUserMedia
        next[item.key] = hasNativeApi ? 'prompt' : 'unsupported'
      }
    }
    setPerms(next)
  }, [])

  useEffect(() => {
    void queryAll()

    const cleanups: (() => void)[] = []
    for (const item of PERM_ITEMS) {
      void navigator.permissions
        .query({ name: item.key as PermissionName })
        .then((status) => {
          const handler = () => void queryAll()
          status.addEventListener('change', handler)
          cleanups.push(() => status.removeEventListener('change', handler))
        })
        .catch(() => {})
    }
    return () => cleanups.forEach((fn) => fn())
  }, [queryAll])

  async function handleRequest(item: (typeof PERM_ITEMS)[number]) {
    setRequesting(item.key)
    let granted = false
    try {
      await item.requestFn()
      granted = true
    } catch {
      // denied ou erro
    }
    // Tenta queryAll primeiro (Chrome/Firefox atualizam via Permissions API).
    // Se query não suportar esse name (Safari), usa resultado do request.
    await queryAll()
    setPerms((prev) => {
      if (prev[item.key] !== 'prompt' && prev[item.key] !== 'unsupported') return prev
      return { ...prev, [item.key]: granted ? 'granted' : 'denied' }
    })
    setRequesting(null)
  }

  return (
    <FullPageCard onClose={onClose} title="permissões" ariaLabel="permissões do navegador">
      <div className="space-y-3 px-4 py-5">
        <SettingExplainer
          label="o que o app pode acessar"
          description="O navegador controla acesso a GPS e câmera. O Drift NÃO usa nada disso automaticamente — só quando você opta por uma feature específica (ex: anexar localização no post)."
          impact="Conceder permissão NÃO ativa nada — só dá ao app o direito de pedir se você usar a feature relacionada. Negar bloqueia a feature inteira (ex: posts sem location). Você pode revogar a qualquer momento nas configurações do navegador."
          defaultExplained="Tudo em 'não solicitado'. Drift só pede quando você ativa a feature correspondente (manifesto §28 — privacidade pelo mínimo)."
          reversible
          reference="manifesto §28 — privacidade pelo mínimo"
        >
          <div className="space-y-2">
            {PERM_ITEMS.map((item) => {
              const s = perms[item.key]
              const { text, color } = stateLabel(s)
              const canRequest = s === 'prompt'
              const isRequesting = requesting === item.key

              return (
                <div
                  key={item.key}
                  className="flex items-center justify-between gap-3.5 rounded-xl border border-drift-border/40 bg-drift-surface/40 px-4 py-3.5"
                >
                  <div className="flex-1 min-w-0">
                    <div className="font-sans text-[13px] text-drift-text">{item.label}</div>
                    <div className="mt-0.5 font-sans text-[11px] text-drift-body/85">
                      {item.hint}
                    </div>
                    <div className={`mt-1 font-sans text-[10px] font-medium ${color}`}>
                      {text}
                    </div>
                  </div>

                  {canRequest && (
                    <button
                      onClick={() => void handleRequest(item)}
                      disabled={isRequesting}
                      className="shrink-0 rounded-lg bg-drift-accent2 px-3.5 py-1.5 font-sans text-[11px] uppercase tracking-meta font-medium text-drift-bg transition-colors hover:bg-drift-accent2/85 disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-accent2/40"
                    >
                      {isRequesting ? '…' : 'solicitar'}
                    </button>
                  )}

                  {s === 'denied' && (
                    <span className="shrink-0 font-sans text-[10px] text-drift-muted">
                      libere no navegador
                    </span>
                  )}
                </div>
              )
            })}
          </div>
        </SettingExplainer>
      </div>
    </FullPageCard>
  )
}

// ─── SovereigntyCard ─────────────────────────────────────────────
//
// v3.1 (Rodada 2 · F5): "Servidores próprios". Endereço do servidor de
// imagens, limite fixo de denúncias e o registro de data no Bitcoin
// (OpenTimestamps). Campos com rótulo visível, Salvar/Limpar em Btn.

interface SovereigntyFieldProps {
  id: string
  label: string
  hint: string
  placeholder: string
  value: string
  onCommit: (v: string) => void
  inputMode?: 'text' | 'numeric' | 'url'
}

function SovereigntyField({
  id,
  label,
  hint,
  placeholder,
  value,
  onCommit,
  inputMode = 'text',
}: SovereigntyFieldProps) {
  const [local, setLocal] = useState(value)
  useEffect(() => {
    setLocal(value)
  }, [value])
  const dirty = local !== value
  return (
    <div className="space-y-2 px-4 py-3.5">
      <label htmlFor={id} className="block text-[13px] font-semibold text-drift-muted">
        {label}
      </label>
      <input
        id={id}
        type="text"
        inputMode={inputMode}
        value={local}
        onChange={(e) => setLocal(e.target.value)}
        placeholder={placeholder}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        aria-describedby={`${id}-hint`}
        className={`min-h-12 w-full rounded-xl bg-drift-surface px-3.5 text-[15px] text-drift-text ring-[1.5px] ring-inset ring-drift-line placeholder:text-drift-muted ${FOCUS}`}
      />
      <p id={`${id}-hint`} className="text-[12px] leading-snug text-drift-muted">
        {hint}
      </p>
      <div className="flex gap-2">
        <Btn
          kind="ink"
          className="flex-1"
          onClick={() => onCommit(local.trim())}
          disabled={!dirty}
          ariaLabel={`Salvar ${label.toLowerCase()}`}
        >
          Salvar
        </Btn>
        <Btn
          kind="line"
          className="flex-1 disabled:opacity-50"
          onClick={() => {
            setLocal('')
            onCommit('')
          }}
          disabled={value === ''}
          ariaLabel={`Limpar ${label.toLowerCase()}`}
        >
          Limpar
        </Btn>
      </div>
    </div>
  )
}

export function SovereigntyCard({ onClose }: CardProps) {
  const prefs = usePrefsStore()

  function commitUpload(v: string) {
    void setPref('upload_endpoint', v || undefined)
  }
  function commitThreshold(v: string) {
    const n = Number.parseInt(v, 10)
    void setPref('report_threshold_override', Number.isFinite(n) && n >= 1 ? n : undefined)
  }

  return (
    <FullPageCard onClose={onClose} title="Servidores próprios" ariaLabel="Servidores próprios">
      <div className="pb-8 font-sans">
        <Callout className="mx-4 mt-1">
          Troque os serviços que o app usa por padrão pelos seus. Vazio volta ao padrão.
        </Callout>

        <Group title="Envio de imagens">
          <SovereigntyField
            id="sov-upload"
            label="Endereço do servidor"
            hint="Recebe as fotos dos seus posts. O padrão (nostr.build) é grátis, mas vê seu IP e a foto. Use o endereço completo, com https://."
            placeholder="https://blossom.exemplo.com/upload"
            value={prefs.upload_endpoint ?? ''}
            inputMode="url"
            onCommit={commitUpload}
          />
        </Group>

        <Group title="Denúncias">
          <SovereigntyField
            id="sov-threshold"
            label="Limite de denúncias"
            hint="Quantas denúncias escondem um post neste aparelho. Vazio: o app ajusta sozinho pelo tamanho da rede (mínimo 5)."
            placeholder="Automático"
            value={
              prefs.report_threshold_override && prefs.report_threshold_override > 0
                ? String(prefs.report_threshold_override)
                : ''
            }
            inputMode="numeric"
            onCommit={commitThreshold}
          />
        </Group>

        <Group title="Data da identidade">
          <ToggleRow
            label="Registrar a data no Bitcoin"
            sub="Prova há quanto tempo sua identidade existe. Sem isso, sua antiguidade fica zero."
            checked={prefs.ots_stamping_enabled}
            onChange={(v) => void setPref('ots_stamping_enabled', v)}
          />
        </Group>
        <Note>
          Ligado, o app manda um resumo do seu post mais antigo a serviços públicos de registro de data, que veem
          seu IP. Um registro já publicado continua valendo se você desligar.
        </Note>
      </div>
    </FullPageCard>
  )
}

// ─── MenuDetailCard ────────────────────────────────────────────────
//
// Phase 6: 4 flags granulares (menu_detail_show_*). v3.1 (Rodada 2 · F5):
// "Detalhes nas telas", uma chave por flag. Muda só o que aparece na
// tela, não como o app funciona.

export function MenuDetailCard({ onClose }: CardProps) {
  const prefs = usePrefsStore()
  return (
    <FullPageCard onClose={onClose} title="Detalhes nas telas" ariaLabel="Detalhes nas telas">
      <div className="pb-8 font-sans">
        <Callout className="mx-4 mt-1">
          Quanto de explicação cada ajuste mostra. Mexer aqui muda só o que aparece na tela, não como o app
          funciona.
        </Callout>
        <Group>
          <ToggleRow
            label="O que muda em cada ajuste"
            sub="O efeito, o padrão e se dá para desfazer."
            checked={prefs.menu_detail_show_details}
            onChange={(v) => void setPref('menu_detail_show_details', v)}
          />
          <ToggleRow
            label="Referências ao manifesto"
            sub="De qual parte do manifesto vem cada ajuste."
            checked={prefs.menu_detail_show_manifesto}
            onChange={(v) => void setPref('menu_detail_show_manifesto', v)}
          />
          <ToggleRow
            label="Abrir “Como funciona”"
            sub="As explicações já começam abertas."
            checked={prefs.menu_detail_show_how_it_works}
            onChange={(v) => void setPref('menu_detail_show_how_it_works', v)}
          />
          <ToggleRow
            label="Nomes dos cálculos"
            sub="Mostra o nome técnico do cálculo junto do efeito."
            checked={prefs.menu_detail_show_algorithm}
            onChange={(v) => void setPref('menu_detail_show_algorithm', v)}
          />
        </Group>
      </div>
    </FullPageCard>
  )
}
