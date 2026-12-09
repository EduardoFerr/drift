/**
 * Apagar o próprio post (v3.1 · 02d).
 *
 * Ordem: primeiro o pedido de remoção (kind 5) sai para os relays; só
 * depois o post sai deste aparelho. Se nenhum relay aceitar, nada muda
 * aqui e o leitor pode tentar de novo pelo mesmo menu.
 *
 * O post entra em `deleted_posts`: um relay que ignore o pedido não o
 * traz de volta para este aparelho (guarda em events.ts:persistPost).
 */
import { db } from './db'
import { requestOwnPostRemoval } from './protocol'
import { invalidateFeed } from './feed'

export async function deleteOwnPost(postId: string, authorPub: string): Promise<void> {
  await requestOwnPostRemoval({ postId, authorPub })
  await db.run(`INSERT OR IGNORE INTO deleted_posts (post_id, deleted_at) VALUES (?, ?)`, [postId, Date.now()])
  await db.run(`DELETE FROM pinned WHERE post_id = ?`, [postId])
  await db.run(`DELETE FROM posts WHERE id = ?`, [postId])
  invalidateFeed()
}
