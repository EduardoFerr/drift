/**
 * Rede (v3.1 · tela 10a) — relays, moderação de cada um e latência.
 *
 * Substitui a sanfona "Rede" das configurações antigas. O que importa
 * para quem usa: se os posts estão saindo ("Tudo certo"), para quantos
 * relays, e o nível de moderação de cada relay, sempre visível na linha
 * (manifesto §17 adendo). "O que significa cada nível" abre a folha 17f.
 *
 * Verde só aqui: o ponto de "funcionando" de cada relay. Latência vem
 * do probe NIP-11 (lib/relay-probe, 3 s, cache de 30 s): mesmo host do
 * WSS, nada novo vaza.
 *
 * Relays com moderação nunca entram por padrão (invariante #18): o
 * SEED só tem "Só antispam" e "Livre"; aqui eles entram só se você
 * adicionar ou escolher em Descobrir.
 */
import { lazy, useEffect, useState } from 'react'
import { FullPageCard } from '../UI/FullPageCard'
import { SlideUpOverlay } from '../UI/SlideUpOverlay'
import { Icon } from '../Brand/Brand'
import {
  RelayTierBadge,
  TIER_LEVELS,
  deriveRelayTier,
  isModeratedTier,
  tierLevel,
  type RelayTier,
} from '../UI/RelayTierBadge'
import { findRelayByUrl } from '../../config/relays-directory'
import {
  addRelay,
  removeRelay,
  setRelayEnabled,
  useRelaysStore,
  type RelayRecord,
} from '../../lib/relays'
import { usePrefsStore } from '../../lib/prefs'
import { pushLayer, popLayer } from '../../lib/layer-stack'
import { db } from '../../lib/db'
import { Btn, Card, FOCUS, Group, Note, Row, fmtInt } from './v31-ui'
import type { NetworkMode } from '../../types/drift'

const NetworkModeCard = lazy(() =>
  import('./SettingsCards').then((m) => ({ default: m.NetworkModeCard })),
)
const DiscoverRelaysCard = lazy(() =>
  import('./DiscoverRelaysCard').then((m) => ({ default: m.DiscoverRelaysCard })),
)
const AdvancedNetworkScreen = lazy(() =>
  import('./AdvancedNetworkScreen').then((m) => ({ default: m.AdvancedNetworkScreen })),
)

export const NETWORK_LAYER_ID = 'rede'

/** wss://relay.damus.io/ → relay.damus.io */
export function relayHost(url: string): string {
  return url.replace(/^wss?:\/\//, '').replace(/\/$/, '')
}

/** Nível de moderação de um relay (diretório curado; sem ele, "Não declarada"). */
export function relayTierOf(url: string): RelayTier {
  return deriveRelayTier({ curatedPolicy: findRelayByUrl(url)?.policy })
}

type Probe = { reachable: boolean; latencyMs: number | null } | 'checking'

/** Mede alcance/latência de cada relay ativo (best-effort, sem bloquear). */
function useRelayProbes(urls: readonly string[]): Record<string, Probe> {
  const [probes, setProbes] = useState<Record<string, Probe>>({})
  const key = urls.join(' ')
  useEffect(() => {
    let cancelled = false
    setProbes(Object.fromEntries(urls.map((u) => [u, 'checking' as const])))
    void import('../../lib/relay-probe')
      .then(({ probeRelayReachable }) =>
        Promise.all(
          urls.map(async (u) => {
            try {
              const r = await probeRelayReachable(u)
              if (!cancelled) setProbes((p) => ({ ...p, [u]: { reachable: r.reachable, latencyMs: r.latencyMs } }))
            } catch {
              if (!cancelled) setProbes((p) => ({ ...p, [u]: { reachable: false, latencyMs: null } }))
            }
          }),
        ),
      )
      .catch(() => {
        /* sem probe: as linhas ficam em "…" */
      })
    return () => {
      cancelled = true
    }
    // `key` resume a lista; `urls` muda de identidade a cada render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return probes
}

/** Um relay está "ok" se o probe respondeu ou o último contato deu certo. */
function relayOk(r: RelayRecord, probe: Probe | undefined): boolean | null {
  if (probe && probe !== 'checking') return probe.reachable
  if (r.lastErr && !r.lastOkAt) return false
  if (r.lastOkAt) return true
  return null
}

const NETWORK_MODE_LABEL: Record<NetworkMode, string> = {
  clearnet: 'Internet comum',
  tor: 'Tor',
  'onion-only': 'Só .onion',
}

export function NetworkScreen({ onClose }: { onClose: () => void }) {
  const list = useRelaysStore((s) => s.list)
  const loaded = useRelaysStore((s) => s.loaded)
  const networkMode = usePrefsStore((s) => s.network_mode)
  const p2p = usePrefsStore((s) => s.p2p_auto_follows)
  const [postCount, setPostCount] = useState<number | null>(null)

  const active = list.filter((r) => r.enabled)
  const writeCount = active.filter((r) => r.write).length
  const probes = useRelayProbes(active.map((r) => r.url))

  useEffect(() => {
    let cancelled = false
    void db
      .get<{ n: number }>(`SELECT COUNT(*) AS n FROM posts`)
      .then((row) => {
        if (!cancelled) setPostCount(row?.n ?? 0)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  const states = active.map((r) => relayOk(r, probes[r.url]))
  const anyOk = states.some((s) => s === true)
  const allUnknown = states.every((s) => s === null)
  const status: 'ok' | 'checking' | 'down' =
    anyOk ? 'ok' : allUnknown && active.length > 0 ? 'checking' : 'down'

  return (
    <FullPageCard onClose={onClose} title="Rede" ariaLabel="Rede">
      <div className="pb-6 font-sans">
        <Card className="mx-4 p-3.5">
          <div className="flex items-center gap-2 text-[16px] font-semibold text-drift-text" data-testid="rede-status">
            <span
              aria-hidden="true"
              className={`h-2 w-2 shrink-0 rounded-full ${
                status === 'ok' ? 'bg-drift-ok' : status === 'down' ? 'bg-drift-warning' : 'bg-drift-muted'
              }`}
            />
            {status === 'ok' ? 'Tudo certo' : status === 'checking' ? 'Verificando os relays…' : 'Nenhum relay respondeu'}
          </div>
          <p className="mt-1 text-[13px] leading-[1.45] text-drift-body">
            {status === 'down' ? (
              <>Seus posts ficam na fila e saem quando um relay voltar.</>
            ) : (
              <>
                Seus posts saem para <b className="font-mono font-semibold">{writeCount}</b>{' '}
                {writeCount === 1 ? 'relay' : 'relays'} ao mesmo tempo. Basta um para o post existir.
              </>
            )}
          </p>
        </Card>

        <div className="mx-4 mb-1.5 mt-3.5 flex items-center justify-between gap-2">
          <h3 className="text-[13px] font-semibold text-drift-muted">Relays e moderação</h3>
          <button
            type="button"
            onClick={() =>
              pushLayer({ id: 'relay-levels', component: ModerationLevelsSheet, parent: NETWORK_LAYER_ID })
            }
            className={`min-h-11 rounded-lg px-1 text-[13px] font-semibold text-drift-text ${FOCUS}`}
          >
            O que significa cada nível ›
          </button>
        </div>

        <div className="mx-3 divide-y divide-drift-line overflow-hidden rounded-2xl bg-drift-surface ring-1 ring-inset ring-drift-line">
          {!loaded && <div className="px-4 py-4 text-[13px] text-drift-muted">Carregando…</div>}
          {loaded && list.length === 0 && (
            <div className="px-4 py-4 text-[13px] text-drift-muted">Nenhum relay. Adicione um para publicar.</div>
          )}
          {list.map((r) => {
            const probe = probes[r.url]
            const ok = r.enabled ? relayOk(r, probe) : null
            const tier = relayTierOf(r.url)
            return (
              <button
                key={r.url}
                type="button"
                data-testid="relay-row"
                onClick={() =>
                  pushLayer({
                    id: 'relay-actions',
                    component: RelayActionsSheet,
                    parent: NETWORK_LAYER_ID,
                    props: { url: r.url },
                  })
                }
                aria-label={`${relayHost(r.url)}, moderação ${tierLevel(tier).label}${r.enabled ? '' : ', pausado'}`}
                className={`flex min-h-[52px] w-full items-center gap-2.5 px-3.5 py-1.5 text-left ${FOCUS} focus-visible:ring-inset ${
                  r.enabled ? '' : 'opacity-50'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    ok === true ? 'bg-drift-ok' : ok === false ? 'bg-drift-warning' : 'bg-drift-line'
                  }`}
                />
                <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-drift-text">
                  {relayHost(r.url)}
                </span>
                <RelayTierBadge tier={tier} />
                <span
                  className={`w-[58px] shrink-0 text-right text-[12px] font-medium leading-tight ${
                    ok === false ? 'text-drift-warning' : 'text-drift-muted'
                  }`}
                >
                  {!r.enabled ? (
                    'pausado'
                  ) : ok === false ? (
                    'sem resposta'
                  ) : probe && probe !== 'checking' && probe.latencyMs !== null ? (
                    <>
                      <span className="font-mono">{probe.latencyMs}</span> ms
                    </>
                  ) : (
                    '…'
                  )}
                </span>
              </button>
            )
          })}
        </div>

        <div className="mx-4 mt-2.5 flex gap-2">
          <Btn
            kind="line"
            className="flex-1"
            onClick={() => pushLayer({ id: 'relay-add', component: AddRelaySheet, parent: NETWORK_LAYER_ID })}
          >
            <Icon name="criar" size={18} />
            Adicionar relay
          </Btn>
          <Btn
            kind="line"
            className="flex-1"
            onClick={() =>
              pushLayer({ id: 'discover-relays', component: DiscoverRelaysCard, parent: NETWORK_LAYER_ID })
            }
          >
            Descobrir
          </Btn>
        </div>

        <Group title="Neste aparelho">
          <Row
            icon="camadas"
            label="Armazenamento"
            sub="Guardado no navegador · fechar a aba não apaga"
            right={
              postCount === null ? (
                '…'
              ) : (
                <>
                  <span className="font-mono">{fmtInt(postCount)}</span> posts
                </>
              )
            }
          />
          <Row
            icon="rede"
            label="Modo de rede"
            sub={p2p ? 'Relays + P2P' : 'Relays'}
            right={NETWORK_MODE_LABEL[networkMode] ?? networkMode}
            onClick={() => pushLayer({ id: 'network', component: NetworkModeCard, parent: NETWORK_LAYER_ID })}
          />
          <Row
            icon="engrenagem"
            label="Rede avançada"
            sub="NIP-65, P2P, IPFS, Tor e permissões"
            onClick={() =>
              pushLayer({ id: 'rede-avancada', component: AdvancedNetworkScreen, parent: NETWORK_LAYER_ID })
            }
          />
        </Group>

        <Note>
          Os sinks são públicos na rede; o app não os soma na tela. Relays com moderação só entram se você
          adicionar.
        </Note>
      </div>
    </FullPageCard>
  )
}

// ─── 17f · O que cada nível significa ─────────────────────────────────

export function ModerationLevelsSheet({ onClose }: { onClose: () => void }) {
  return (
    <SlideUpOverlay
      onClose={onClose}
      variant="bottom-sheet"
      dragToDismiss
      dragHandleVisible
      ariaLabel="O que cada nível significa"
    >
      <div className="font-sans">
        <div className="px-[18px] pt-1.5">
          <h2 className="font-display text-[22px] font-bold tracking-head text-drift-text">
            O que cada nível significa
          </h2>
          <p className="mb-1 mt-1.5 text-[14px] leading-[1.45] text-drift-body">
            Cada relay declara o que filtra. O drift mostra; quem escolhe os relays é você (§17).
          </p>
        </div>
        <ul data-testid="tier-levels">
          {TIER_LEVELS.map((l) => (
            <li key={l.tier} className="flex gap-3 border-t border-drift-line px-[18px] py-2.5">
              <span className="w-[112px] shrink-0 self-start rounded-lg bg-drift-surf2 px-2 py-1 text-center text-[13px] font-semibold text-drift-body">
                {l.label}
              </span>
              <span className="flex-1 text-[13px] leading-[1.45] text-drift-body">{l.meaning}</span>
            </li>
          ))}
        </ul>
        <div className="px-[18px] pb-6 pt-3.5">
          <Btn className="w-full" onClick={onClose}>
            Entendi
          </Btn>
        </div>
      </div>
    </SlideUpOverlay>
  )
}

// ─── Adicionar relay ──────────────────────────────────────────────────

export function AddRelaySheet({ onClose }: { onClose: () => void }) {
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const trimmed = url.trim()
  const known = trimmed ? findRelayByUrl(trimmed.replace(/\/$/, '')) : null
  const tier = known ? known.policy : null

  async function handleAdd() {
    if (!trimmed || busy) return
    setBusy(true)
    setError(null)
    try {
      await addRelay({ url: trimmed })
      onClose()
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setError(/inválida/i.test(msg) ? 'Endereço inválido. Use wss:// e o nome do relay.' : msg)
    } finally {
      setBusy(false)
    }
  }

  return (
    <SlideUpOverlay onClose={onClose} variant="bottom-sheet" dragHandleVisible ariaLabel="Adicionar relay">
      <form
        className="space-y-3 px-[18px] pb-6 pt-1.5 font-sans"
        onSubmit={(e) => {
          e.preventDefault()
          void handleAdd()
        }}
      >
        <h2 className="font-display text-[22px] font-bold tracking-head text-drift-text">Adicionar relay</h2>
        <label className="block">
          <span className="mb-1.5 block text-[13px] font-semibold text-drift-muted">Endereço</span>
          <input
            type="text"
            inputMode="url"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value)
              setError(null)
            }}
            placeholder="wss://relay.exemplo.com"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'relay-add-error' : undefined}
            className={`min-h-12 w-full rounded-xl bg-drift-surface px-3.5 text-[15px] text-drift-text ring-[1.5px] ring-inset ring-drift-line placeholder:text-drift-muted ${FOCUS}`}
          />
        </label>
        {tier && (
          <p className="text-[13px] leading-[1.45] text-drift-body">
            Moderação: <RelayTierBadge tier={tier} /> {tierLevel(tier).meaning}
            {isModeratedTier(tier) && ' Este relay modera conteúdo; ele só entra porque você está adicionando.'}
          </p>
        )}
        {error && (
          <p id="relay-add-error" role="alert" className="text-[13px] text-drift-danger">
            {error}
          </p>
        )}
        <Btn type="submit" className="w-full" disabled={!trimmed || busy}>
          {busy ? 'Adicionando…' : 'Adicionar'}
        </Btn>
      </form>
    </SlideUpOverlay>
  )
}

// ─── Ações de um relay ────────────────────────────────────────────────

export function RelayActionsSheet({ url, onClose }: { url: string; onClose: () => void }) {
  const relay = useRelaysStore((s) => s.list.find((r) => r.url === url))
  const tier = relayTierOf(url)
  const lvl = tierLevel(tier)
  if (!relay) return null
  return (
    <SlideUpOverlay onClose={onClose} variant="bottom-sheet" dragHandleVisible ariaLabel={relayHost(url)}>
      <div className="px-[18px] pb-6 pt-1.5 font-sans">
        <h2 className="truncate font-display text-[20px] font-bold tracking-head text-drift-text">{relayHost(url)}</h2>
        <p className="mt-2 text-[13px] leading-[1.45] text-drift-body">
          <RelayTierBadge tier={tier} /> {lvl.meaning}
        </p>
        {relay.lastErr && (
          <p className="mt-1.5 text-[12px] text-drift-muted">Último erro: {relay.lastErr}</p>
        )}
        <div className="mt-4 flex gap-2">
          <Btn
            kind="line"
            className="flex-1"
            onClick={() => {
              void setRelayEnabled(url, !relay.enabled)
              onClose()
            }}
          >
            {relay.enabled ? 'Pausar' : 'Ativar'}
          </Btn>
          <Btn
            kind="alert"
            className="flex-1"
            onClick={() => {
              void removeRelay(url)
              popLayer({ id: 'relay-actions' })
            }}
          >
            Remover
          </Btn>
        </div>
      </div>
    </SlideUpOverlay>
  )
}
