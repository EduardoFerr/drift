/**
 * Faixa de status do feed (de-para v3.1 F09–F10, F109 e "status no topo").
 *
 * Tudo certo → nada no feed (nenhum elemento no DOM). Só quando algo muda
 * aparece uma faixa ocre com frase e "Ver", que abre o painel de status.
 * O manifesto §15/§28 não exige status permanente; o painel continua em
 * Ajustes. O GPS saiu do topo: fica só no Novo drift.
 */

export interface StatusBandInput {
  online: boolean
  /** subscription ativa em pelo menos um transporte */
  syncActive: boolean
  /**
   * Sync inativo há mais de SYNC_GRACE_MS. Sem isso a faixa "Relays sem
   * resposta" piscava no boot (sync ainda conectando) e empurrava o feed.
   * Omitido = true.
   */
  syncGraceOver?: boolean
  /** posts na fila de reenvio (outbox) */
  queued: number
  /** recursos indisponíveis no boot (modo degradado) */
  degraded: number
}

export interface StatusBandState {
  text: string
}

/** Tempo que o sync pode ficar inativo antes de a faixa avisar. */
export const SYNC_GRACE_MS = 8000

export function statusBandState(i: StatusBandInput): StatusBandState | null {
  const fila = i.queued > 0 ? ` · ${i.queued} na fila` : ''
  if (!i.online) return { text: `Sem conexão · posts salvos${fila}` }
  if (!i.syncActive && i.syncGraceOver !== false) return { text: `Relays sem resposta · tentando de novo${fila}` }
  if (i.queued > 0) return { text: `${i.queued} na fila · sai quando os relays responderem` }
  if (i.degraded > 0) return { text: 'Funcionando com limites neste aparelho' }
  return null
}
