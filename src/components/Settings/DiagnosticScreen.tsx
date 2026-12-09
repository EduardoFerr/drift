/**
 * Diagnóstico (v3.1) — o que está rodando agora, em linguagem simples.
 *
 * Substitui o `StatusCardLayer`/`DiagnosticPanel` de App.tsx (rótulos em
 * caixa alta, "cursor", "re-subscribe", "relays ok" contado pelo
 * `boot.relays`). Os relays vêm de `useRelayStatus` — a mesma fonte da
 * tela Rede e da linha de Ajustes —, então as três telas dizem a mesma
 * coisa ("2 de 3 respondendo").
 *
 * Ações: atualizar o feed (relê o banco local), reconectar aos relays
 * (recomeça a sincronização) e buscar todos os meus posts (sem a janela
 * de 7 dias da sincronização normal).
 */
import { useState } from 'react'
import { FullPageCard } from '../UI/FullPageCard'
import { useBootStore } from '../../lib/bootstrap'
import { rebuildIdentityHistory, restartSync, useSyncStore } from '../../lib/sync'
import { refreshFeed } from '../../lib/feed'
import { relayStatusSummary, useRelayStatus } from '../../lib/relay-status'
import { useRelaysStore } from '../../lib/relays'
import { Btn, Card, Group, Note, Row, fmtInt } from './v31-ui'
import { relayHost } from './NetworkScreen'
import type { DriftIdentity } from '../../types/drift'

export const DIAGNOSTIC_LAYER_ID = 'status'

const STORAGE_LABEL: Record<string, string> = {
  opfs: 'Guardado no navegador',
  kvvfs: 'Guardado no navegador, modo simples',
  memory: 'Só na memória: fechar a aba apaga',
}

/** Nome simples de cada tipo de evento do drift. */
export function eventKindLabel(kind: number): string {
  switch (kind) {
    case 9078:
      return 'Post'
    case 9079:
      return 'Drift'
    case 9080:
      return 'Sink'
    case 9081:
      return 'Denúncia'
    default:
      return 'Outro evento'
  }
}

export interface DiagnosticScreenProps {
  onClose: () => void
  /** Identidade ativa; sem ela, usa a do boot. */
  identity?: DriftIdentity | null
}

export function DiagnosticScreen({ onClose, identity: identityProp }: DiagnosticScreenProps) {
  const bootIdentity = useBootStore((s) => s.identity)
  const storage = useBootStore((s) => s.storage)
  const identity = identityProp ?? bootIdentity
  const sync = useSyncStore()
  const relays = useRelaysStore((s) => s.list)
  const relayStatus = useRelayStatus()
  const writeCount = relays.filter((r) => r.enabled && r.write).length
  const summary = relayStatusSummary(relayStatus, writeCount)
  const [refreshing, setRefreshing] = useState(false)
  const [resyncing, setResyncing] = useState(false)
  const npub = identity?.npub ?? null
  const historyRunning = npub ? sync.rebuildsInProgress.includes(npub) : false

  async function handleRefresh() {
    if (refreshing) return
    setRefreshing(true)
    try {
      await refreshFeed()
    } finally {
      setRefreshing(false)
    }
  }

  async function handleResync() {
    if (resyncing) return
    setResyncing(true)
    try {
      await restartSync()
    } finally {
      setResyncing(false)
    }
  }

  async function handleHistory() {
    if (!npub || historyRunning) return
    try {
      await rebuildIdentityHistory(npub)
    } catch (err) {
      console.error('[diagnóstico] busca do histórico falhou:', err)
    }
  }

  const active = relays.filter((r) => r.enabled)

  return (
    <FullPageCard onClose={onClose} title="Diagnóstico" ariaLabel="Diagnóstico">
      <div className="pb-8 font-sans" data-testid="diagnostic-screen">
        <Card className="mx-4 p-3.5">
          <div data-testid="diagnostico-relays">
            <div aria-live="polite" className="flex items-center gap-2 text-[16px] font-semibold text-drift-text">
              <span
                aria-hidden="true"
                className={`h-2 w-2 shrink-0 rounded-full ${
                  summary.tone === 'ok'
                    ? 'bg-drift-ok'
                    : summary.tone === 'checking'
                      ? 'bg-drift-muted'
                      : 'bg-drift-warning'
                }`}
              />
              {summary.title}
            </div>
            <p className="mt-1 text-[13px] leading-[1.45] text-drift-body">{summary.text}</p>
          </div>
          {active.length > 0 && (
            <ul className="mt-2.5 space-y-1" aria-label="Relays ativos">
              {active.map((r) => {
                const ok = relayStatus.byUrl[r.url]?.ok ?? null
                return (
                  <li key={r.url} className="flex items-center gap-2 text-[13px]">
                    <span className="min-w-0 flex-1 truncate text-drift-text">{relayHost(r.url)}</span>
                    <span className={ok === false ? 'text-drift-warning' : 'text-drift-muted'}>
                      {ok === true ? 'respondendo' : ok === false ? 'sem resposta' : 'verificando'}
                    </span>
                  </li>
                )
              })}
            </ul>
          )}
        </Card>

        <Group title="Agora">
          <Row label="Onde os dados ficam" right={storage ? (STORAGE_LABEL[storage] ?? 'Desconhecido') : '…'} />
          <Row label="Recebendo da rede" right={sync.active ? 'Ligado' : 'Parado'} />
          <Row
            label="Eventos recebidos nesta sessão"
            right={<span className="font-mono">{fmtInt(sync.eventsReceived)}</span>}
          />
          {sync.rebuildsInProgress.length > 0 && (
            <Row label="Buscando histórico" right="em andamento" />
          )}
        </Group>

        <Group title="Se algo parece parado">
          <div className="space-y-2 px-4 py-3">
            <Btn kind="line" className="w-full" onClick={() => void handleRefresh()} disabled={refreshing}>
              {refreshing ? 'Atualizando…' : 'Atualizar o feed'}
            </Btn>
            <Btn kind="line" className="w-full" onClick={() => void handleResync()} disabled={resyncing}>
              {resyncing ? 'Reconectando…' : 'Reconectar aos relays'}
            </Btn>
            <Btn className="w-full" onClick={() => void handleHistory()} disabled={!npub || historyRunning}>
              {historyRunning ? 'Buscando seus posts…' : 'Buscar todos os meus posts'}
            </Btn>
            <p className="text-[12px] leading-[1.45] text-drift-muted">
              A sincronização normal traz os últimos 7 dias. A busca completa traz tudo o que você publicou.
            </p>
          </div>
        </Group>

        {sync.recent.length > 0 && (
          <Group title="Últimos eventos recebidos">
            <ul className="divide-y divide-drift-line" aria-label="Últimos eventos recebidos">
              {sync.recent.slice(0, 12).map((e, i) => (
                <li key={`${e.id}-${i}`} className="flex items-center gap-3 px-4 py-2 text-[13px]">
                  <span className="font-mono text-drift-muted">
                    {new Date(e.receivedAt).toLocaleTimeString('pt-BR')}
                  </span>
                  <span className="flex-1 text-drift-text">{eventKindLabel(e.kind)}</span>
                </li>
              ))}
            </ul>
          </Group>
        )}

        {identity?.npubBech32 && (
          <Group title="Sua chave pública">
            <p className="break-all px-4 py-3 font-mono text-[12px] text-drift-body">{identity.npubBech32}</p>
          </Group>
        )}

        <Note>Isto só mostra o que já está no aparelho. Nada é enviado.</Note>
      </div>
    </FullPageCard>
  )
}
