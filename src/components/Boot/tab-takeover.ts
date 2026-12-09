/**
 * "Usar aqui (a outra aba para)" — de-para F05 / design 14d.
 *
 * O OPFS só deixa uma aba segurar o banco. A aba nova pede a vez por
 * BroadcastChannel; a aba antiga, ao ouvir o pedido, sai da página (o que
 * fecha o worker e solta o banco). A aba nova então recarrega e abre.
 *
 * Se a aba antiga for de uma versão sem o ouvinte, o recarregar cai no
 * mesmo conflito e a 14d aparece de novo: nada se perde.
 */

export const TAB_CHANNEL = 'drift-tab'
export const TAKEOVER_RELOAD_MS = 800

interface TakeoverMessage {
  type: 'take-over'
  at: number
}

function openChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null
  try {
    return new BroadcastChannel(TAB_CHANNEL)
  } catch {
    return null
  }
}

/** Pede à outra aba que pare. Retorna false se o navegador não tem canal. */
export function requestTabTakeover(): boolean {
  const ch = openChannel()
  if (!ch) return false
  const msg: TakeoverMessage = { type: 'take-over', at: Date.now() }
  ch.postMessage(msg)
  ch.close()
  return true
}

/** Saída padrão da aba que perdeu a vez: tenta fechar; se não puder, sai da página. */
export function stopThisTab(): void {
  try {
    window.close()
  } catch {
    /* ignore */
  }
  window.location.replace('about:blank')
}

/**
 * Chamada uma vez pela aba que está com o banco (depois do boot pronto).
 * Retorna a função que desliga o ouvinte.
 */
export function listenForTabTakeover(onStop: () => void = stopThisTab): () => void {
  const ch = openChannel()
  if (!ch) return () => {}
  ch.onmessage = (ev: MessageEvent) => {
    const data = ev.data as Partial<TakeoverMessage> | null
    if (data && data.type === 'take-over') onStop()
  }
  return () => ch.close()
}
