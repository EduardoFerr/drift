/**
 * Gancho de teste SÓ para preview publicado com escala (`?escala=N`).
 *
 * A antiguidade vem de semanas REAIS desde a âncora OpenTimestamps, que a
 * escala de tempo não acelera. Para exercitar "N espalharam" com contas de
 * idades diferentes, o testador planta âncoras antigas no banco do próprio
 * navegador. Não existe em produção nem sem escala: `installPreviewHook`
 * só instala quando `TIME_SCALE !== 1` (que, fora do dev, só acontece em
 * host de preview, ver config/time-scale.ts).
 *
 *   window.__driftPreview.envelhecer([{ pub, semanas: 8 }, ...])
 */
import { TIME_SCALE } from '../config/time-scale'
import { db } from './db'
import { recalcAllScores } from './events'

const SEMANA_S = 7 * 24 * 3600

export interface Envelhecer {
  /** pubkey hex do autor */
  pub: string
  /** idade da conta, em semanas reais */
  semanas: number
}

export async function envelhecer(contas: readonly Envelhecer[], nowMs = Date.now()): Promise<number> {
  const validas = contas.filter((c) => /^[0-9a-f]{64}$/.test(c.pub) && Number.isFinite(c.semanas) && c.semanas >= 0)
  await db.batch(
    validas.map((c) => ({
      sql: `INSERT INTO ots_anchors (target_event_id, author_pub, block_height, block_time, proof_event_id)
            VALUES (?, ?, 0, ?, 'preview-hook')
            ON CONFLICT(target_event_id) DO UPDATE SET block_time = excluded.block_time`,
      params: [`preview-${c.pub}`, c.pub, Math.floor(nowMs / 1000 - c.semanas * SEMANA_S)],
    })),
  )
  await recalcAllScores()
  return validas.length
}

export function installPreviewHook(): void {
  if (TIME_SCALE === 1 || typeof window === 'undefined') return
  ;(window as unknown as { __driftPreview?: { envelhecer: typeof envelhecer } }).__driftPreview = { envelhecer }
}
