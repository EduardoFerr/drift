/**
 * "1 comentário novo" (v3.1, 03a): comentários de outras pessoas que
 * chegam ao vivo enquanto a conversa está aberta ficam guardados até o
 * leitor tocar no aviso. Assim a lista não pula no meio da leitura.
 *
 * Puro (sem React), para testes.
 */
import type { CommentNode } from '../../lib/thread-cursor'

export interface HeldThread {
  /** Árvore visível (sem os novos de outras pessoas). */
  forest: CommentNode[]
  /** Quantos comentários estão guardados atrás do aviso. */
  held: number
}

function countAll(node: CommentNode): number {
  let n = 1
  for (const r of node.replies) n += countAll(r)
  return n
}

/**
 * Separa os comentários chegados desde `since` (unix s). Os do próprio
 * leitor (`mine`, pubkeys hex) entram na hora: quem acabou de responder
 * quer ver a resposta. Respostas a um comentário guardado ficam guardadas
 * junto. Sem nada para ler ainda, mostra tudo (não há leitura a proteger).
 */
export function holdBackNew(
  forest: CommentNode[],
  since: number,
  mine: ReadonlySet<string>,
): HeldThread {
  let held = 0
  function prune(nodes: CommentNode[]): CommentNode[] {
    const out: CommentNode[] = []
    let changed = false
    for (const n of nodes) {
      if (n.created_at >= since && !mine.has(n.author_pub)) {
        held += countAll(n)
        changed = true
        continue
      }
      const replies = prune(n.replies)
      if (replies !== n.replies) {
        out.push({ ...n, replies })
        changed = true
      } else out.push(n)
    }
    return changed ? out : nodes
  }
  const visible = prune(forest)
  if (visible.length === 0) return { forest, held: 0 }
  return { forest: visible, held }
}

/** Texto do aviso: "1 comentário novo" / "3 comentários novos". */
export function newCommentsLabel(n: number): string {
  return n === 1 ? '1 comentário novo' : `${n} comentários novos`
}

/** Total de comentários numa árvore. */
export function countComments(forest: CommentNode[]): number {
  let n = 0
  for (const node of forest) n += countAll(node)
  return n
}
