/**
 * Busca de perfis (kind 0) dos autores que aparecem no feed.
 *
 * Bug de-para (2026-12): o sync global só pedia kinds Drift; kind 0 só
 * chegava por acaso, e autores apareciam como "anon…". Agora cada autor
 * visto num evento Drift entra numa fila; a cada `BATCH_MS` os autores
 * ainda sem linha em `users_metadata` (e não pedidos nesta sessão) viram
 * um REQ `{kinds:[0], authors}` em lotes de até `CHUNK`. A ingestão segue
 * pela porta única `onNostrEvent` (handler METADATA, LWW).
 *
 * Sem kind 0 a UI mantém o fallback "anon…" + 6 últimos (profiles.ts) — nunca npub cru.
 */

import { db } from './db'
import type { Filter } from './transport'
import type { SignedEvent } from '../types/nostr'

export const BATCH_MS = 1500
export const CHUNK = 100
export const REQ_TIMEOUT_MS = 8000

export interface ProfileFetchDeps {
  subscribe: (
    filter: Filter,
    handlers: { onevent: (e: SignedEvent) => void; oneose?: () => void },
  ) => () => void
  ingest: (e: SignedEvent) => void
  /** Retorna, dentre `pubs`, os que já têm metadata local. */
  known?: (pubs: string[]) => Promise<Set<string>>
}

async function knownFromDb(pubs: string[]): Promise<Set<string>> {
  if (pubs.length === 0) return new Set()
  const rows = await db.exec<{ npub: string }>(
    `SELECT npub FROM users_metadata WHERE npub IN (${pubs.map(() => '?').join(',')})`,
    pubs,
  )
  return new Set(rows.map((r) => r.npub))
}

const HEX64 = /^[0-9a-f]{64}$/

export function createProfileFetcher(deps: ProfileFetchDeps) {
  const requested = new Set<string>()
  const pending = new Set<string>()
  let timer: ReturnType<typeof setTimeout> | null = null
  const known = deps.known ?? knownFromDb

  async function flush(): Promise<void> {
    timer = null
    const batch = [...pending]
    pending.clear()
    if (batch.length === 0) return
    let have: Set<string>
    try {
      have = await known(batch)
    } catch {
      have = new Set()
    }
    const missing = batch.filter((p) => !have.has(p))
    for (let i = 0; i < missing.length; i += CHUNK) {
      const authors = missing.slice(i, i + CHUNK)
      let unsub: (() => void) | null = null
      const close = () => {
        if (unsub) {
          try {
            unsub()
          } catch {
            /* noop */
          }
          unsub = null
        }
      }
      unsub = deps.subscribe(
        { kinds: [0], authors, limit: authors.length },
        {
          onevent: (e) => {
            if (e.kind === 0 && authors.includes(e.pubkey)) deps.ingest(e)
          },
        },
      )
      setTimeout(close, REQ_TIMEOUT_MS)
    }
  }

  return {
    /** Registra o autor de um evento. Idempotente por sessão. */
    note(pubkey: string): void {
      if (!HEX64.test(pubkey) || requested.has(pubkey)) return
      requested.add(pubkey)
      pending.add(pubkey)
      if (!timer) timer = setTimeout(() => void flush(), BATCH_MS)
    },
    /** Para testes: força o envio imediato. */
    flushNow: flush,
    reset(): void {
      requested.clear()
      pending.clear()
      if (timer) clearTimeout(timer)
      timer = null
    },
  }
}
