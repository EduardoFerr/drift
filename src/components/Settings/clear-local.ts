/**
 * "Limpar posts salvos" (v3.1 · Ajustes 09 › Sistema, F108/F110).
 *
 * Apaga do banco local o que vem da rede (posts, drifts, sinks,
 * denúncias e o registro de sincronização) e recarrega: a próxima
 * sincronização baixa tudo de novo dos relays. A CHAVE FICA: nenhuma
 * tabela de identidade, chave cifrada, preferência ou lista local é
 * tocada. Não confundir com "Apagar tudo" (14f), que apaga a chave.
 *
 * Mesmo conjunto de tabelas do antigo `handleClearLocal` (App.tsx).
 */
import { db } from '../../lib/db'
import { dialog } from '../../lib/dialog'

/** Tabelas apagadas. `sync_log` some para os posts serem baixados de novo. */
export const CLEAR_LOCAL_TABLES = ['posts', 'spreads', 'buries', 'reports', 'sync_log'] as const

export interface ClearLocalDeps {
  confirm?: typeof dialog.confirm
  run?: (sql: string) => Promise<unknown>
  reload?: () => void
}

/** Pede confirmação; se sim, apaga e recarrega. Devolve se apagou. */
export async function clearSavedPosts(deps: ClearLocalDeps = {}): Promise<boolean> {
  const ask = deps.confirm ?? dialog.confirm
  const ok = await ask(
    'Os posts salvos neste aparelho são apagados e baixados de novo dos relays. Sua chave, suas listas e seus ajustes ficam.',
    { title: 'Limpar posts salvos?', okLabel: 'Limpar', dangerous: true },
  )
  if (!ok) return false
  const run = deps.run ?? ((sql: string) => db.run(sql))
  for (const table of CLEAR_LOCAL_TABLES) {
    await run(`DELETE FROM ${table}`)
  }
  ;(deps.reload ?? (() => window.location.reload()))()
  return true
}
