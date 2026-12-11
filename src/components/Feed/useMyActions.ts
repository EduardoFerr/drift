/**
 * Última ação sua (Drift/Sink) por post — "Drift dado" / "Sink dado".
 *
 * Bug B5 (v3.1, produção): o post aberto pela grade de um perfil entra
 * por cima do feed (`deepLinkedPost`) e quase nunca está na lista `posts`
 * da aba. O mapa era montado só a partir dessa lista, então o post aberto
 * nunca tinha entrada: confirmado o Sink/Drift, o `pending` saía e o botão
 * voltava a "Sink"/"Drift". Agora o post por cima também é consultado e a
 * ação confirmada é marcada na hora (`mark`), sem depender da lista.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Post } from '../../types/drift'

export type MyAction = 'spread' | 'bury' | null
export type MyActionLookup = (postId: string, npub: string) => Promise<MyAction>

/** Ids a consultar: os da lista e o post aberto por cima (se não estiver nela). */
export function myActionIds(posts: readonly Post[], overlay: Post | null): string[] {
  const ids = posts.map((p) => p.id)
  if (overlay && !ids.includes(overlay.id)) ids.push(overlay.id)
  return ids
}

/** Sink confirmado no post aberto por cima: ele sai, como no feed. */
export function dropSunkOverlay(overlay: Post | null, postId: string): Post | null {
  return overlay && overlay.id === postId ? null : overlay
}

export function useMyActions(
  posts: readonly Post[],
  overlay: Post | null,
  npub: string | null,
  lookup: MyActionLookup,
): [Record<string, MyAction>, (postId: string, kind: 'spread' | 'bury') => void] {
  const [myActions, setMyActions] = useState<Record<string, MyAction>>({})
  // Marca feita durante uma consulta em curso vence o resultado (lido
  // talvez antes da gravação local).
  const seqRef = useRef(0)
  const markedAtRef = useRef(new Map<string, number>())

  useEffect(() => {
    if (!npub) return
    const ids = myActionIds(posts, overlay)
    const startedAt = seqRef.current
    let cancelled = false
    ;(async () => {
      const next: Record<string, MyAction> = {}
      for (const id of ids) next[id] = await lookup(id, npub)
      if (cancelled) return
      setMyActions((prev) => {
        for (const id of ids) {
          if ((markedAtRef.current.get(id) ?? -1) > startedAt && id in prev) next[id] = prev[id]!
        }
        return next
      })
    })()
    return () => {
      cancelled = true
    }
  }, [posts, overlay, npub, lookup])

  const mark = useCallback((postId: string, kind: 'spread' | 'bury') => {
    seqRef.current += 1
    markedAtRef.current.set(postId, seqRef.current)
    setMyActions((prev) => (prev[postId] === kind ? prev : { ...prev, [postId]: kind }))
  }, [])

  return [myActions, mark]
}
