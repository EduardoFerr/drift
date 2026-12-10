/**
 * Abrir a tela Fila sem carregar a tela junto (perf: entry ≤ 250 KB).
 *
 * `openOutboxScreen()` é chamado pelo chunk de entrada (faixa de status,
 * indicador da fila, Ajustes); a tela em si (OutboxScreen) vira chunk
 * próprio, pré-carregado em ocioso quando há itens na fila — que é o
 * único caso em que a entrada aparece. A camada mantém o mesmo id e o
 * LayerRenderer já cobre o carregamento com esqueleto fixo (sem CLS).
 */
import { pushLayer } from '../../lib/layer-stack'
import { lazyWithPreload } from '../../lib/lazy-preload'

export const OUTBOX_LAYER_ID = 'outbox'

export const LazyOutboxScreen = lazyWithPreload(() =>
  import('./OutboxScreen').then((m) => ({ default: m.OutboxScreen })),
)

/** Pré-carrega a tela Fila (ex.: quando a fila deixa de estar vazia). */
export function preloadOutboxScreen(): void {
  void LazyOutboxScreen.preload()
}

/** Abre a tela Fila como camada (Esc e voltar fecham). */
export function openOutboxScreen(): void {
  pushLayer({ id: OUTBOX_LAYER_ID, component: LazyOutboxScreen })
}
