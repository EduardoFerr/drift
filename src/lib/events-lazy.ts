/**
 * Carregamento sob demanda do pipeline de eventos (`events.ts` +
 * `ranking.ts` + órfãos), fora do chunk de entrada (perf: entry ≤ 250 KB).
 *
 * O pipeline só roda quando chega evento de relay (sync/comentários) ou
 * na recomputação do ranking em ocioso — nada disso está no caminho da
 * 1ª pintura. `startSync()` chama `loadEvents()` logo no começo, então o
 * chunk baixa em paralelo à conexão com os relays e já está pronto
 * quando o 1º evento chega. Invariante #1 (onNostrEvent é a única porta)
 * intacta: só muda COMO o módulo é carregado.
 */
type EventsModule = typeof import('./events')

let pending: Promise<EventsModule> | null = null

export function loadEvents(): Promise<EventsModule> {
  if (!pending) {
    pending = import('./events').catch((err: unknown) => {
      pending = null // falha de rede: a próxima chamada tenta de novo
      throw err
    })
  }
  return pending
}
