/**
 * Outbox — fila de posts que nenhum relay aceitou (issue #5, QA INF-3).
 *
 * Quando `createPost` lança `PublishFailedError`, o evento JÁ ASSINADO
 * entra aqui (SQLite, sobrevive a reload). A fila é reenviada:
 *   - quando o navegador volta a ficar `online`;
 *   - no boot (`startOutbox`);
 *   - a cada `RETRY_INTERVAL_MS` enquanto houver pendentes;
 *   - quando o usuário toca em "tentar agora".
 *
 * Reenviar usa o MESMO evento (mesmo `id`): relays deduplicam, então não
 * há post duplicado. Basta 1 relay aceitar para o item sair da fila — o
 * post aparece pelo eco normal (`onNostrEvent`), sem escrita direta em
 * `posts` (invariante de escrita do schema).
 */

import { create } from 'zustand'
import { db } from './db'
import { publishToRelays, isHermeticPublish } from './nostr'
import type { SignedEvent } from '../types/nostr'

export const RETRY_INTERVAL_MS = 30_000

export interface OutboxItem {
  id: string
  kind: number
  authorPub: string
  /** Trecho do 1º subpost, para a lista de pendentes. */
  preview: string
  /** Post alvo de um Drift/Sink na fila (tag `e`); null para posts. */
  targetId: string | null
  queuedAt: number
  attempts: number
  lastError: string | null
  lastAttemptAt: number | null
}

interface OutboxState {
  items: OutboxItem[]
  loaded: boolean
  flushing: boolean
}

export const useOutboxStore = create<OutboxState>(() => ({
  items: [],
  loaded: false,
  flushing: false,
}))

interface OutboxRow {
  id: string
  raw_event: string
  author_pub: string
  kind: number
  queued_at: number
  attempts: number
  last_error: string | null
  last_attempt_at: number | null
}

/** Trecho legível do post (1º subpost com texto). */
export function previewOf(content: string): string {
  try {
    const parsed = JSON.parse(content) as { subposts?: Array<{ text?: string }> }
    const text = parsed.subposts?.find((s) => typeof s.text === 'string' && s.text.trim())?.text
    if (text) return text.length > 80 ? `${text.slice(0, 80)}…` : text
    return '(imagem)'
  } catch {
    return '(sem conteúdo)'
  }
}

function rowToItem(r: OutboxRow): OutboxItem {
  let preview = '(sem conteúdo)'
  let targetId: string | null = null
  try {
    const ev = JSON.parse(r.raw_event) as SignedEvent
    targetId = ev.kind === 1 ? null : (ev.tags.find((t) => t[0] === 'e')?.[1] ?? null)
    preview = ev.kind === 9079 ? 'Drift' : ev.kind === 9080 ? 'Sink' : previewOf(ev.content)
  } catch {
    /* evento corrompido: mantém o placeholder */
  }
  return {
    id: r.id,
    kind: r.kind,
    authorPub: r.author_pub,
    preview,
    targetId,
    queuedAt: r.queued_at,
    attempts: r.attempts,
    lastError: r.last_error,
    lastAttemptAt: r.last_attempt_at,
  }
}

async function readRows(): Promise<OutboxRow[]> {
  return db.exec<OutboxRow>(`SELECT * FROM outbox ORDER BY queued_at ASC`)
}

export async function refreshOutbox(): Promise<void> {
  const rows = await readRows()
  useOutboxStore.setState({ items: rows.map(rowToItem), loaded: true })
}

/** Põe um evento assinado na fila. Idempotente por `event.id`. */
export async function enqueue(event: SignedEvent, error: string): Promise<void> {
  const now = Date.now()
  await db.run(
    `INSERT INTO outbox (id, raw_event, author_pub, kind, queued_at, attempts, last_error, last_attempt_at)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?)
     ON CONFLICT(id) DO UPDATE SET last_error = excluded.last_error, last_attempt_at = excluded.last_attempt_at`,
    [event.id, JSON.stringify(event), event.pubkey, event.kind, now, error, now],
  )
  await refreshOutbox()
  ensureRetryTimer()
}

/** Remove da fila sem publicar. */
export async function discard(id: string): Promise<void> {
  await db.run(`DELETE FROM outbox WHERE id = ?`, [id])
  await refreshOutbox()
}

let flushPromise: Promise<{ sent: number; pending: number }> | null = null

/**
 * Tenta reenviar a fila (ou só `onlyId`). Concorrência: chamadas durante
 * um flush em curso esperam o mesmo resultado.
 */
export function flushOutbox(onlyId?: string): Promise<{ sent: number; pending: number }> {
  if (flushPromise) return flushPromise
  flushPromise = doFlush(onlyId).finally(() => {
    flushPromise = null
    useOutboxStore.setState({ flushing: false })
  })
  return flushPromise
}

async function doFlush(onlyId?: string): Promise<{ sent: number; pending: number }> {
  // Dev-seed: publish é no-op de propósito; não esvazia a fila "de mentira".
  if (isHermeticPublish()) {
    return { sent: 0, pending: useOutboxStore.getState().items.length }
  }
  useOutboxStore.setState({ flushing: true })
  const rows = (await readRows()).filter((r) => !onlyId || r.id === onlyId)
  let sent = 0
  for (const row of rows) {
    let event: SignedEvent
    try {
      event = JSON.parse(row.raw_event) as SignedEvent
    } catch {
      await db.run(
        `UPDATE outbox SET attempts = attempts + 1, last_error = ?, last_attempt_at = ? WHERE id = ?`,
        ['evento corrompido na fila', Date.now(), row.id],
      )
      continue
    }
    let error: string | null = null
    try {
      const result = await publishToRelays(event)
      if (result.ok > 0) {
        await db.run(`DELETE FROM outbox WHERE id = ?`, [row.id])
        sent++
        // O post publicado da fila entra no banco local na hora, pela mesma
        // porta do eco do relay (igual a createPost em protocol.ts). INSERT
        // OR IGNORE: o eco depois não duplica. Falha aqui não volta o post
        // para a fila — ele já está na rede.
        try {
          const { onNostrEvent } = await import('./events')
          await onNostrEvent(event)
        } catch (err) {
          console.warn('[outbox] post reenviado, mas a gravação local falhou (o eco do relay tenta de novo):', err)
        }
        continue
      }
      error =
        result.perRelay.length === 0
          ? 'nenhum relay de escrita configurado'
          : result.perRelay
              .filter((p) => !p.ok)
              .map((p) => `${p.url}: ${p.error ?? 'falhou'}`)
              .join('; ')
    } catch (err) {
      error = err instanceof Error ? err.message : String(err)
    }
    await db.run(
      `UPDATE outbox SET attempts = attempts + 1, last_error = ?, last_attempt_at = ? WHERE id = ?`,
      [error, Date.now(), row.id],
    )
  }
  await refreshOutbox()
  const pending = useOutboxStore.getState().items.length
  if (pending === 0) stopRetryTimer()
  return { sent, pending }
}

// ─── Reenvio automático ──────────────────────────────────────────────

let retryTimer: ReturnType<typeof setInterval> | null = null
let onlineInstalled = false

function ensureRetryTimer(): void {
  if (retryTimer || typeof window === 'undefined') return
  retryTimer = setInterval(() => {
    if (useOutboxStore.getState().items.length > 0) void flushOutbox()
  }, RETRY_INTERVAL_MS)
}

function stopRetryTimer(): void {
  if (retryTimer) clearInterval(retryTimer)
  retryTimer = null
}

/** Boot: carrega a fila, instala o gatilho `online` e tenta reenviar. */
export async function startOutbox(): Promise<void> {
  await refreshOutbox()
  if (typeof window !== 'undefined' && !onlineInstalled) {
    onlineInstalled = true
    window.addEventListener('online', () => {
      void flushOutbox()
    })
  }
  if (useOutboxStore.getState().items.length > 0) {
    ensureRetryTimer()
    void flushOutbox()
  }
}

/** Só para testes. */
export function __resetOutboxForTests(): void {
  stopRetryTimer()
  flushPromise = null
  useOutboxStore.setState({ items: [], loaded: false, flushing: false })
}
