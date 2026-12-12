/**
 * Estado dos relays — fonte única para Rede, Ajustes e Diagnóstico.
 *
 * Antes cada tela decidia sozinha: a Rede dizia "Tudo certo" se QUALQUER
 * relay respondesse e o Diagnóstico contava pelo `boot.relays` (a foto do
 * boot). As duas podiam discordar. Agora todas leem esta store:
 *
 *  - a lista vem de `useRelaysStore` (só os relays ativos contam);
 *  - o alcance de cada relay vem do probe NIP-11 (`lib/relay-probe`, mesmo
 *    host do WSS, nada novo vaza), no máximo 1 vez a cada 30 s por relay;
 *  - sem probe ainda, vale o último contato registrado (`lastOkAt`/`lastErr`).
 *
 * `relayStatusSummary` é pura: "Tudo certo" só quando TODOS respondem.
 *
 * Exercício em produção (B10): Ajustes dizia "3 relays · tudo certo" com
 * relay.damus.io devolvendo HTTP 503 em toda conexão e nos.lol 429. Duas
 * causas: (1) o teste NIP-11 contava QUALQUER resposta HTTP (até 503/429)
 * como "respondeu"; (2) o teste HTTP passava por cima da falha do
 * WebSocket. Agora 429/5xx não contam, e se o último contato WebSocket com
 * o relay falhou (relay-health, em memória e sempre atual) ele não está
 * respondendo, diga o teste HTTP o que disser.
 */
import { useEffect } from 'react'
import { create } from 'zustand'
import { getHealth, isDemoted, type RelayHealth } from './relay-health'
import { PROBE_CACHE_TTL_MS } from './relay-probe'
import { isHermeticPublish } from './hermetic'
import { useRelaysStore, type RelayRecord } from './relays'

/** Intervalo mínimo entre dois testes de alcance do mesmo relay. */
export const RELAY_STATUS_MIN_INTERVAL_MS = 30_000

export type RelayProbe =
  | {
      reachable: boolean
      latencyMs: number | null
      /** Quando o teste terminou (ms). Teste mais novo que a falha do WebSocket vale. */
      at?: number
    }
  | 'checking'

interface ProbeState {
  probes: Record<string, RelayProbe>
}

/** Resultados do teste de alcance por URL (compartilhado entre telas). */
export const useRelayProbeStore = create<ProbeState>(() => ({ probes: {} }))

/** Quando cada URL foi testada por último (fora da store: não re-renderiza). */
let lastProbeAt: Record<string, number> = {}

export interface RelayUrlStatus {
  /** true = respondeu; false = sem resposta; null = ainda verificando. */
  ok: boolean | null
  latencyMs: number | null
}

export interface RelayStatus {
  /** Relays ativos. */
  total: number
  /** Relays de escrita que o app usa agora (ativos, de escrita, fora de espera). */
  writing: number
  responding: number
  checking: number
  byUrl: Record<string, RelayUrlStatus>
}

export type RelayStatusTone = 'ok' | 'partial' | 'down' | 'checking'

export interface RelayStatusSummary {
  tone: RelayStatusTone
  title: string
  text: string
}

/**
 * Um relay está ok se o teste respondeu; sem teste, vale o último contato.
 * Erro mais recente que o último contato bom não conta como ok: um
 * contato bom apaga `lastErr` (`recordRelayOk`), então `lastErr` presente
 * já é a falha mais nova. Com `lastErrAt` (ms), compara as datas.
 */
export function relayOk(
  r: Pick<RelayRecord, 'lastOkAt' | 'lastErr'> & { lastErrAt?: number | null },
  probe: RelayProbe | undefined,
  health?: (Pick<RelayHealth, 'lastFailureAt' | 'lastSuccessAt'> & { demotedUntil?: number }) | null,
  now: number = Date.now(),
): boolean | null {
  // Exercício 2 (N1): relay em espera (rebaixado depois de falhas seguidas)
  // não recebe posts nem leituras do app. Não conta como respondendo, diga o
  // teste HTTP o que disser — o damus respondia 200 no NIP-11 e 503 no
  // WebSocket, e Ajustes seguia em "Tudo certo · 3 relays".
  if (health && health.demotedUntil != null && isDemoted({ ...(health as RelayHealth), demotedUntil: health.demotedUntil }, now)) return false
  // Último contato WebSocket (conexão, publicação, teste de saúde) falhou:
  // o relay não está respondendo, mesmo que o HTTP do NIP-11 responda.
  // Revisão do PR #17: um teste que terminou DEPOIS dessa falha vale (o
  // relay voltou); sem hora no teste, a falha do WebSocket vence. O teste
  // pode vir do cache de até PROBE_CACHE_TTL_MS: só vale se mesmo a resposta
  // mais velha possível for posterior à falha.
  const probeAt = probe && probe !== 'checking' ? probe.at : undefined
  const probeNewer =
    probeAt != null && health?.lastFailureAt != null && probeAt - PROBE_CACHE_TTL_MS > health.lastFailureAt
  if (wsFailedLast(health) && !probeNewer) return false
  if (probe && probe !== 'checking') return probe.reachable
  if (r.lastErr) {
    const errAfterOk = r.lastOkAt === null || r.lastErrAt == null || r.lastErrAt >= r.lastOkAt
    if (errAfterOk) return false
  }
  if (r.lastOkAt) return true
  return null
}

/** A falha mais recente do WebSocket é mais nova que o último sucesso? */
export function wsFailedLast(h: Pick<RelayHealth, 'lastFailureAt' | 'lastSuccessAt'> | null | undefined): boolean {
  if (!h || h.lastFailureAt == null) return false
  return h.lastSuccessAt == null || h.lastFailureAt >= h.lastSuccessAt
}

/**
 * O teste HTTP respondeu de verdade? 429 (limite de pedidos) e 5xx (ex.:
 * 503) mostram um servidor vivo que recusa atender: não é "respondendo".
 */
export function probeAnswered(r: { reachable: boolean; status?: number | null }): boolean {
  if (!r.reachable) return false
  const st = r.status
  if (typeof st === 'number' && (st === 429 || st >= 500)) return false
  return true
}

/** Pura: junta a lista de relays e os testes num estado só. */
export function computeRelayStatus(
  list: readonly RelayRecord[],
  probes: Readonly<Record<string, RelayProbe>>,
  healthOf: (url: string) => (Pick<RelayHealth, 'lastFailureAt' | 'lastSuccessAt'> & { demotedUntil?: number }) | null = getHealth,
  now: number = Date.now(),
): RelayStatus {
  const byUrl: Record<string, RelayUrlStatus> = {}
  let writing = 0
  let responding = 0
  let checking = 0
  let total = 0
  for (const r of list) {
    if (!r.enabled) continue
    total++
    const probe = probes[r.url]
    const h = healthOf(r.url)
    const ok = relayOk(r, probe, h, now)
    if (r.write && !(h?.demotedUntil != null && h.demotedUntil > now)) writing++
    if (ok === true) responding++
    else if (ok === null) checking++
    byUrl[r.url] = { ok, latencyMs: probe && probe !== 'checking' ? probe.latencyMs : null }
  }
  return { total, writing, responding, checking, byUrl }
}

/**
 * Pura: o que dizer sobre os relays. "Tudo certo" só quando todos
 * respondem; um sem resposta já vira "2 de 3 respondendo". Com falhas e
 * alguns ainda verificando, as falhas aparecem ("0 de 3 respondendo ·
 * verificando 1"); "Verificando" sozinho só quando ninguém falhou ainda.
 */
export function relayStatusSummary(
  s: Pick<RelayStatus, 'total' | 'responding' | 'checking'>,
  writeCount?: number,
): RelayStatusSummary {
  const { total, responding, checking } = s
  if (isHermeticPublish()) {
    return { tone: 'checking', title: 'Modo fechado (testes)', text: 'Nesta sessão nada sai para os relays.' }
  }
  const failed = Math.max(0, total - responding - checking)
  const saem =
    writeCount === undefined
      ? 'Basta um relay para o post existir.'
      : `Seus posts saem para ${writeCount} ${writeCount === 1 ? 'relay' : 'relays'} ao mesmo tempo. Basta um para o post existir.`
  if (total === 0) {
    return { tone: 'down', title: 'Nenhum relay ativo', text: 'Adicione ou ative um relay para publicar.' }
  }
  if (responding === total) return { tone: 'ok', title: 'Tudo certo', text: saem }
  if (responding === 0 && checking === 0) {
    return {
      tone: 'down',
      title: 'Nenhum relay respondeu',
      text: 'Seus posts ficam na fila e saem quando um relay voltar.',
    }
  }
  if (failed === 0) {
    return { tone: 'checking', title: 'Verificando os relays…', text: 'Isso leva poucos segundos.' }
  }
  const falhas = failed === 1 ? 'Um relay não respondeu' : `${failed} relays não responderam`
  const verificando = checking > 0 ? ` · verificando ${checking}` : ''
  if (responding === 0) {
    return {
      tone: 'down',
      title: `0 de ${total} respondendo${verificando}`,
      text: `${falhas}. Seus posts ficam na fila e saem quando um relay voltar.`,
    }
  }
  return {
    tone: 'partial',
    title: `${responding} de ${total} respondendo${verificando}`,
    text: `${falhas}. ${saem}`,
  }
}

/** Linha curta para a lista de Ajustes ("3 relays · tudo certo"). */
export function relayStatusShort(s: Pick<RelayStatus, 'total' | 'responding' | 'checking'>): string {
  const sum = relayStatusSummary(s)
  const n = `${s.total} ${s.total === 1 ? 'relay' : 'relays'}`
  if (isHermeticPublish()) return `${n} · modo fechado`
  switch (sum.tone) {
    case 'ok':
      return `${n} · tudo certo`
    case 'checking':
      return `${n} · verificando`
    case 'partial':
      return sum.title
    default:
      return sum.title
  }
}

/**
 * Testa o alcance das URLs que não foram testadas nos últimos 30 s.
 * Best-effort: erro no teste conta como "sem resposta".
 */
export async function refreshRelayProbes(
  urls: readonly string[],
  opts: { force?: boolean; now?: () => number } = {},
): Promise<void> {
  // Modo fechado: não testa (a sonda nem faz pedido) e não marca nada.
  if (isHermeticPublish()) return
  const now = opts.now ?? Date.now
  const t = now()
  const due = urls.filter((u) => opts.force || t - (lastProbeAt[u] ?? -Infinity) >= RELAY_STATUS_MIN_INTERVAL_MS)
  if (due.length === 0) return
  for (const u of due) lastProbeAt[u] = t
  useRelayProbeStore.setState((s) => {
    const probes = { ...s.probes }
    // Mantém o último resultado na tela enquanto testa de novo.
    for (const u of due) if (!probes[u]) probes[u] = 'checking'
    return { probes }
  })
  let probe: typeof import('./relay-probe').probeRelayReachable
  try {
    ;({ probeRelayReachable: probe } = await import('./relay-probe'))
  } catch {
    return
  }
  await Promise.all(
    due.map(async (u) => {
      let result: RelayProbe
      try {
        const r = await probe(u)
        const answered = probeAnswered(r)
        result = { reachable: answered, latencyMs: answered ? r.latencyMs : null, at: now() }
      } catch {
        result = { reachable: false, latencyMs: null, at: now() }
      }
      useRelayProbeStore.setState((s) => ({ probes: { ...s.probes, [u]: result } }))
    }),
  )
}

/** Estado atual, fora do React. */
export function getRelayStatus(): RelayStatus {
  return computeRelayStatus(useRelaysStore.getState().list, useRelayProbeStore.getState().probes)
}

/**
 * Estado dos relays ativos para qualquer tela. Ao montar (e quando a
 * lista muda), pede um teste de alcance — respeitando os 30 s.
 */
export function useRelayStatus(): RelayStatus {
  const list = useRelaysStore((s) => s.list)
  const probes = useRelayProbeStore((s) => s.probes)
  const key = list
    .filter((r) => r.enabled)
    .map((r) => r.url)
    .join(' ')
  useEffect(() => {
    if (!key) return
    void refreshRelayProbes(key.split(' '))
  }, [key])
  return computeRelayStatus(list, probes)
}

/** Só testes. */
export function _resetRelayStatusForTests(): void {
  lastProbeAt = {}
  useRelayProbeStore.setState({ probes: {} })
}
