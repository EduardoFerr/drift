/**
 * Dev-seed — popula o SQLite local com fixtures determinísticos pra
 * validação E2E multi-user (Sprint N+5). NUNCA roda em produção:
 * `bootstrap.ts` só chama `seedDatabase()` sob `import.meta.env.DEV`
 * E `?dev-seed=1` na URL.
 *
 * Contrato com a camada de boot (Lily) — este módulo expõe:
 *   - `seedDatabase(): Promise<void>` — idempotente, popula via
 *     `onNostrEvent()` (invariante #1: única porta de INSERT em domínio).
 *   - `NAMED_NSECS: Record<string, string>` — nsec1 determinístico dos
 *     8 named users (Alice..Heidi), derivado de seed string fixa. A
 *     fixture Playwright (`e2e/fixtures/users.ts`) importa daqui pra
 *     garantir que `setupUser('alice')` resolva pro MESMO nsec que o
 *     seed gerou. Manifesto §7 (determinismo).
 *
 * ─── Invariante #1 preservado ───────────────────────────
 *
 * Eventos de domínio (POST/SPREAD/BURY/REPORT) entram EXCLUSIVAMENTE
 * por `onNostrEvent()` — mesma porta que o subscribe real. O seed NÃO
 * faz INSERT direto em `posts/spreads/buries/reports`. O estado
 * materializado fica bit-idêntico ao que a rede produziria com os mesmos
 * eventos (score recalc, moderação §26, weight — tudo via pipeline
 * canônico). Follows (kind 3 NIP-02) entram por `applyContactList` —
 * out-of-band pro ranking (§24), exatamente como `sync.ts` faz.
 */

import { onNostrEvent, recalcAllScores, setWriteSink } from '../events'
import { applyContactList } from '../follows'
import { invalidateFeed } from '../feed'
import { db } from '../db'
import { BOOT_BATCH_SIZE, drainInBatches } from '../scheduler'
import { buildSeedEvents, type SeedMode, type SeedEventSet } from './fixtures'
import { buildPhotoEvents } from './fixtures-photos'
import type { SignedEvent } from '../../types/nostr'

// Re-export do contrato (fonte única em fixtures.ts). Lily/bootstrap
// importam `NAMED_NSECS` daqui.
export { NAMED_NSECS } from './fixtures'

let seeded = false

/**
 * Rodada 2 · D1: `?dev-seed=photos` semeia SÓ os cinco posts com foto
 * sintética (3:4, 9:16, 4:3, 1:1, 3:1, com `dim`) — o feed fica só com
 * eles, para o e2e do card de foto. Os outros modos não incluem fotos.
 */
export function isPhotosSeed(search: string = typeof window !== 'undefined' ? window.location?.search ?? '' : ''): boolean {
  return new URLSearchParams(search).get('dev-seed') === 'photos'
}

/**
 * Popula o banco com o conjunto determinístico de fixtures.
 *
 *  - `mode='full'` (default, `?dev-seed=1`): 8 named + 50 seed; cascata
 *    Alice→Bob→Carol→Dave; ~500 posts / ~2000 spreads / ~200 buries /
 *    ~50 reports (~2730 eventos); drena em minutos. Timestamps base
 *    1716000000.
 *  - `mode='lite'` (`?dev-seed=lite`): subconjunto fixo (~200 eventos) —
 *    boot em <15s pra validação visual rápida dos 3 mapas. Preserva a
 *    cascata, geo variado (BR/EU/Ásia), spreads espalhados no tempo,
 *    posts com imagem, buries + 3 alvos que cruzam threshold §26, follows.
 *
 * Processa eventos de domínio SEQUENCIALMENTE (ordem por created_at).
 * A antiguidade vem das âncoras OTS simuladas gravadas no fim
 * (`seedSimulatedAnchors`), não da ordem de chegada. Cada evento passa pelo pipeline real: kind → schema →
 * persist (verify Schnorr SKIPADO no seed — ver abaixo).
 *
 * Performance (Ted+Lily 2026-05-28 → Ted+Marshall 2026-05-29):
 *
 *  1. `deferSideEffects: true` — o persist (INSERT, invariante #1) roda
 *     normal, mas os side-effects pós-persist (`scheduleScoreRecalc` +
 *     `invalidateFeed`) são SUPRIMIDOS. Sem isso, ~2730 eventos disparavam
 *     ~500 timers de recalc avulsos (1 por post) + invalidate thrash. O
 *     score é materializado UMA vez no fim via `recalcAllScores()` + 1
 *     `invalidateFeed()`.
 *
 *  2. `skipVerify: true` — pula o verify Schnorr, o passo CARO do
 *     pipeline. Mesmo após o defer (1), o drain ainda travava em ~13min
 *     (~3.4 ev/s): o custo dominante não era recalc, era o postMessage
 *     round-trip SERIALIZADO ao `verify.worker` (~20ms/evento × 2730).
 *     Os fixtures são SELF-SIGNED (`finalizeEvent` em fixtures.ts) —
 *     verificar Schnorr de evento que nós mesmos assinamos é desperdício
 *     puro. DEV-gate duro no `onNostrEvent`: em prod skipVerify é ignorado
 *     (verify sempre roda); sync real da rede NUNCA passa a flag.
 *     Invariante #5 protege contra eventos UNTRUSTED — seed DEV é trusted.
 *
 * Resultado: drain vira só kind/schema check + INSERT (~13min → poucos
 * segundos). Determinismo §7 intacto: nem verify nem o ponto de recalc
 * tocam os dados persistidos — scoring é agregação idempotente do estado,
 * bulk no fim = mesmo resultado que recalc por evento com verify.
 *
 * Guard de sessão: re-chamadas no mesmo runtime são noop (o pipeline já
 * é idempotente via INSERT OR IGNORE, mas evitamos reprocessar ~3000
 * verifies à toa). Idempotente, seguro pra chamar 2× no mesmo boot.
 */
export async function seedDatabase(
  mode: SeedMode = 'full',
  onProgress?: (done: number, total: number) => void,
): Promise<void> {
  if (seeded) return
  seeded = true

  // Âncora de tempo (anti-staleness): re-baseia a timeline do seed pra que o
  // evento mais novo caia ~agora. Sem isso, TS_BASE (~mai/2024) congelado faz
  // todo post envelhecer com o relógio real → ages de ~745d + score 0.000 +
  // feed morto. `Date.now()` aqui é legítimo: seed.ts é a camada DEV de
  // ingestão (já impura — chama onNostrEvent); fixtures.ts continua §7-puro
  // (os LOCKs chamam buildSeedEvents() sem âncora). Trade-off conhecido: o
  // conjunto ancorado re-assina a cada boot (não cacheável por timestamp),
  // mas lite assina em ~2s. Determinismo cross-run NÃO é exigido pro seed
  // ao vivo — só pros LOCK_VIA_TEST (que usam a forma pura).
  const nowAnchorSec = Math.floor(Date.now() / 1000)
  const photos = isPhotosSeed()
  const built: SeedEventSet = photos
    ? { domain: buildPhotoEvents(nowAnchorSec), contactLists: [], cascadePostId: '' }
    : buildSeedEvents(mode, nowAnchorSec)
  const { domain, contactLists, cascadePostId } = built

  // Ground-truth pro E2E (Sprint N+5): como a timeline é ancorada ao Date.now
  // do boot, os event ids mudam por boot — as suites NÃO podem recomputá-los
  // de `getSeedEvents()` (forma pura, ids não-ancorados) nem buscar por
  // `created_at` absoluto. Publicamos aqui os ids REAIS que foram ingeridos.
  // DEV-only (mesmo gate de window.__driftDb). Anchor-robusto.
  if (typeof window !== 'undefined') {
    const reportedTargetIds = Array.from(
      new Set(
        domain
          .filter((e) => e.kind === 9081) // REPORT
          .map((e) => e.tags.find((t) => t[0] === 'e')?.[1])
          .filter((id): id is string => typeof id === 'string'),
      ),
    )
    ;(window as unknown as { __driftSeedMeta?: unknown }).__driftSeedMeta = {
      cascadePostId,
      reportedTargetIds,
      anchorSec: nowAnchorSec,
      mode: photos ? 'photos' : mode,
      photoPostIds: photos ? domain.map((e) => e.id) : [],
      // `drained` vira true só no FIM de seedDatabase (após recalc +
      // invalidateFeed). Sinal determinístico de "seed assentou" pro E2E —
      // contagem de posts engana (drain rende entre batches; um stall faz a
      // contagem parecer estável no meio). Ver e2e/fixtures/users.ts.
      drained: false,
    }
  }

  // Contact lists primeiro: follow-graph disponível antes do feed render.
  for (const ev of contactLists) {
    await applyContactList(ev)
  }

  // Domain events em ordem cronológica (first-seen estável). Processados
  // em batches com yield ao main thread entre eles (bug #4): ~3000 eventos
  // num `for` apertado bloqueavam o boot ~2s, atrasando `step:'ready'` e o
  // primeiro paint dos CTAs. drainInBatches preserva a ORDEM (first-seen
  // estável) e o pipeline cheap→caro de cada evento (invariante #5) — o
  // yield acontece só no boundary entre batches. §7 intacto: INSERT OR
  // IGNORE + scoring puro → score final idêntico independente do
  // espaçamento temporal.
  //
  // `onProgress` (opcional) reporta done/total pra BootView mostrar
  // progresso honesto durante o catch-up em vez de uma tela morta.
  const total = domain.length
  let done = 0
  onProgress?.(0, total)

  // batch-INSERT (user 2026-05-29): desvia os writes de domínio pra um buffer
  // e flusha em TRANSAÇÃO (db.batch) no boundary de cada batch. Colapsa
  // ~5500 postMessages serializados (2 writes × ~2730 eventos) em ~dezenas →
  // full drena em segundos (era minutos no drain floor). setWriteSink é
  // SEMPRE desligado no finally (sync real volta a escrever direto). Flush no
  // boundary mantém o buffer pequeno; nenhum persist* lê antes de escrever
  // (pesos/moderação são derivados no fim, por `recalcAllScores`).
  const writeBuf: Array<{ sql: string; params?: unknown[] }> = []
  setWriteSink((sql, params) => writeBuf.push({ sql, params }))
  const flushWrites = async (): Promise<void> => {
    if (writeBuf.length === 0) return
    await db.batch(writeBuf.splice(0, writeBuf.length))
  }
  try {
    await drainInBatches(domain, async (ev) => {
      await onNostrEvent(ev, { deferSideEffects: true, skipVerify: true })
      done++
      if (done % BOOT_BATCH_SIZE === 0) {
        await flushWrites()
        onProgress?.(done, total)
      }
    })
    await flushWrites() // resto do último batch parcial
  } finally {
    setWriteSink(null)
  }
  onProgress?.(total, total)

  // Âncoras OpenTimestamps SIMULADAS (DEV-only, hermético). Em produção a
  // antiguidade vem de prova OTS verificada contra o Bitcoin
  // (`ots-anchors.ts`); o seed não fala com calendários nem exploradores,
  // então grava direto a âncora que uma prova verificada produziria: o
  // genesis de cada identidade "existia" no seu `createdAt`. Sem isto todo
  // o seed teria antiguidade 0 e o feed de dev ficaria plano.
  await seedSimulatedAnchors(domain)

  // Side-effects adiados: materializa TODOS os scores de uma vez (recalc
  // bulk + moderação §26 na ordem correta) e dispara 1 invalidateFeed.
  // Substitui o antigo `setTimeout(200)` + N timers de recalc avulsos —
  // determinismo §7 idêntico, drain ~26× mais rápido.
  await recalcAllScores()
  invalidateFeed()

  // Seed totalmente assentado (drain + recalc + invalidateFeed). Marca o
  // ground-truth pro E2E esperar de forma determinística (ver users.ts).
  if (typeof window !== 'undefined') {
    const meta = (window as unknown as { __driftSeedMeta?: { drained?: boolean } })
      .__driftSeedMeta
    if (meta) meta.drained = true
  }
}

async function seedSimulatedAnchors(domain: readonly SignedEvent[]): Promise<void> {
  const genesis = new Map<string, SignedEvent>()
  for (const ev of domain) {
    if (ev.kind !== 9078) continue
    const prev = genesis.get(ev.pubkey)
    if (!prev || ev.created_at < prev.created_at) genesis.set(ev.pubkey, ev)
  }
  await db.batch(
    [...genesis.values()].map((ev) => ({
      sql: `INSERT OR IGNORE INTO ots_anchors
            (target_event_id, author_pub, block_height, block_time, proof_event_id)
            VALUES (?, ?, 0, ?, 'dev-seed')`,
      params: [ev.id, ev.pubkey, ev.created_at],
    })),
  )
}

/** Reset do guard de sessão — útil em tests / re-seed manual. */
export function _resetSeedGuard(): void {
  seeded = false
}
