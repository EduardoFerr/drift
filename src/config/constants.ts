/**
 * Constantes do protocolo Drift.
 *
 * Os kinds são parte do protocolo público — alterá-los quebra a
 * compatibilidade com clientes alternativos. Não mudar sem versionar.
 *
 * Por que 9078..9081:
 *   - Faixa 1..9999 = regular events: imutáveis, sem dedup por d-tag,
 *     comportamento padrão simples e universalmente suportado pelos
 *     relays. Combina com a filosofia Drift de eventos imutáveis.
 *   - Faixa 9000..9999 está praticamente vazia (apenas 9041, 9734,
 *     9735 reservados por NIPs). Subscribe puxa quase só tráfego
 *     Drift — sem desperdício de banda/CPU em eventos descartáveis.
 *   - Mantém o sufixo 78..81 do design original.
 *
 * NÃO usamos kind 30078 (compartilhado pelo NIP-78
 * "Application-specific data" usado por Coracle, Iris, Snort etc.)
 * nem kinds parameterized replaceable (30000-39999) para SPREAD/BURY/
 * REPORT, porque esses não têm d-tag e seriam incorretamente dedupados
 * por relays como (pubkey, kind) em vez de imutáveis.
 */

export const DRIFT_KIND = {
  POST: 9078, // post com subposts (regular event imutável)
  SPREAD: 9079, // espalhamento (swipe up)
  BURY: 9080, // enterro (swipe down)
  REPORT: 9081, // report de moderação
} as const

/** Conjunto para checagem rápida de kind Drift (early return em events.ts) */
export const DRIFT_KIND_SET: ReadonlySet<number> = new Set(Object.values(DRIFT_KIND))

// 250 chars (user feedback 2026-05-17): cap round + enforced via
// textarea `maxLength`. Antes 256 (power-of-2 byte-economy), revertido
// porque user prefere UX previsível ("250" no contador) sobre
// alinhamento de memória — diff é 6 bytes/post, irrelevante.
// 8 subposts × 250 = 2000 chars body máximo.
export const DRIFT_LIMITS = {
  TEXT_MAX_CHARS: 250,
  MAX_SUBPOSTS_ABS: 8,
  MAX_POSTS_CACHE: 10_000,
  CACHE_CLEANUP_MS: 6 * 60 * 60 * 1000, // 6h
  ENGAGEMENT_MAX: 60,
  ANTIQUITY_MAX: 40,
  WEIGHT_MAX: 100,
} as const

export const ENGAGEMENT_POINTS = {
  POST_SPREAD: +10,
  COMMENT_RECEIVED: +1,
  POST_BURIED: 0, // enterro NÃO penaliza — julgamento estético
  REPORT_CONFIRMED: -15,
  DAILY_INACTIVE: -1,
} as const

/**
 * Cap absoluto da contribuição agregada de comments ao score de um post.
 *
 * Track C.5 (`Docs/comments.md` §3.4 + §11). Sem cap, posts com milhares
 * de commenters viralizariam só por engajamento textual (Sybil de comments
 * + replies cross-talk inflam SUM(weight) sem refletir qualidade real).
 *
 * Aplicado em `ranking.ts:computeRanking` — capa o total ponderado
 * ANTES de multiplicar por `ENGAGEMENT_POINTS.COMMENT_RECEIVED` e somar
 * ao numerador (`score_base`).
 */
export const COMMENTS_SCORE_CAP = 30

export const CLIENT_ID = 'drift-official'
export const DRIFT_VERSION = '1'
/**
 * Versão semântica do cliente Drift. Source: package.json (single source
 * of truth). Vite resolve esse import como JSON em build/dev. User-facing
 * em SettingsRoot ("sobre" group) + DiagnosticPanel (status técnico).
 */
import pkg from '../../package.json' with { type: 'json' }
import { scaledMs } from './time-scale'
export const CLIENT_VERSION = pkg.version

/**
 * Janela de safety pra optimistic UI. Após esse tempo sem confirmação
 * via subscribe, a UI descarta o `pending` e volta ao estado real do
 * SQLite.
 *
 * 30s cobre a maioria das rotas: WSS reconnect (~3s) + relay propaga
 * pro nosso subscribe (~1s) + verify Schnorr + persist + invalidateFeed
 * (debounced 150ms). Em 3G ruim, ainda dá margem. Manifesto §10:
 * optimistic não pode mentir indefinidamente.
 */
export const OPTIMISTIC_TIMEOUT_MS = 30_000

/** Janela de debounce para recalcular score quando rajadas de
 *  spreads/buries chegam pelo subscribe. */
export const SCORE_RECALC_DEBOUNCE_MS = 100

/**
 * Tolerância de relógio pra eventos com `created_at` no FUTURO.
 *
 * `created_at` é escolhido livremente por quem assina. Sem este teto,
 * um único evento datado no futuro (auditoria 2026-11-03):
 *  - envenena o cursor de sync (`sync.ts`), que passa a pedir só eventos
 *    "de depois" daquele instante — o cliente para de receber histórico;
 *  - ganha boost multiplicativo no feed (divisor `(idade+2)^1.5` com idade
 *    negativa), até ~89× com +1h54.
 *
 * 15 min é a tolerância usual de relays Nostr pra drift de relógio
 * honesto. Eventos além disso são descartados no gate barato de
 * `onNostrEvent`, antes da verificação de assinatura.
 */
export const MAX_FUTURE_SKEW_SECONDS = 15 * 60

/**
 * Sentinela de "moderado pela comunidade" gravada em `posts.score`
 * pela recomputação global (`ranking.ts` decide, `events.ts` grava)
 * quando os pontos de report atingem o threshold dinâmico (manifesto
 * §26). O feed filtra com `WHERE score > MODERATED_SCORE`.
 *
 * Invariante #13: isto ESCONDE do feed, não apaga do SQLite. Cliente
 * alternativo pode exibir mesmo assim.
 *
 * É um sentinela numérico, não um flag. Post NÃO moderado nunca recebe
 * score ≤ -999: `ranking.ts` aplica piso em -998, então brigada de bury
 * não se confunde com moderação.
 */
export const MODERATED_SCORE = -999

/**
 * Constantes de tempo em milissegundos — tempo do APP (regra de negócio).
 * Com `VITE_DRIFT_TIME_SCALE` (só dev) encolhem na proporção da escala;
 * com escala 1 (sempre em produção) são os valores reais. Não use para
 * timeout de rede, cache ou retenção: para isso, número literal.
 */
export const MS_PER_DAY = scaledMs(24 * 60 * 60 * 1000)
export const MS_PER_DAY_30 = 30 * MS_PER_DAY
export const MS_PER_WEEK = 7 * MS_PER_DAY

/**
 * Feed queue caps (Lily Tinder-audit 2026-05-21).
 *
 * Defesa em camadas vs SQLite eviction (cache.ts MAX_POSTS_CACHE=10k):
 * Zustand `useFeedStore.posts` array recebe cap explícito pra proteger
 * mobile low-end + tornar comportamento previsível. Truncamento mantém
 * os primeiros N (mais relevantes — feed já é ordenado por score DESC).
 *
 * `FEED_INITIAL_LIMIT`: tamanho do batch inicial query SQLite.
 * `FEED_QUEUE_CAP`: cap máximo do array Zustand pós-truncate. Maior que
 *   INITIAL_LIMIT pra acomodar próximo refill (Tinder pattern N/2,
 *   ainda não shipado — vide BACKLOG "Refactor useFeedStore para cursor").
 * Invariante: `FEED_QUEUE_CAP >= FEED_INITIAL_LIMIT`.
 */
export const FEED_INITIAL_LIMIT = 50
export const FEED_QUEUE_CAP = 100

/**
 * Snapshot age threshold pra UI badge "feed desatualizado".
 * Lily Tinder-audit 2026-05-21 — user feedback 2026-05-08 sinalizou
 * que "atualizar vs voltar ao topo" parecia mesmo efeito. Expor age
 * via badge resolve ambiguidade. Threshold conservador (10min): mais
 * que isso = vale puxar refresh.
 */
export const FEED_SNAPSHOT_STALE_MS = 10 * 60 * 1000

/**
 * Half-life pra time-window decay nos reports (Gap A insider brigada
 * partial mitigation — Barney devsec 2026-05-21).
 *
 * Trade-off escolhido: 48h.
 * - Brigada 1h (5 reports coordenados): decay ~1.0 — NÃO defende ataque
 *   flash (esperado; precisa GAP-CLUSTER pra fechar; ver
 *   known-limitations §5c)
 * - Brigada 24h (5 reports espalhados): peso efetivo ~8.5 (perda 15%)
 *   — força atacante a operar em janelas mais longas → mais detectável
 * - Consenso lento legítimo 5d (5 reports): peso efetivo ~4 — exige
 *   ~2-3× mais reports pra atingir threshold em comunidades small;
 *   trade-off aceito
 *
 * Gating: `UserPrefs.report_decay_enabled` default OFF. Padrão segue
 * `lens_ppr_decay_enabled` — opt-in até telemetria validar.
 */
export const REPORT_DECAY_HALF_LIFE_MS = scaledMs(48 * 60 * 60 * 1000)

/**
 * Score acima do qual posts são auto-pinados em IPFS (§16
 * disponibilidade distribuída). Default 50 — conservative,
 * user power pode override via pref futuro. Satoshi audit
 * redundância 2026-05-21.
 *
 * Gap diagnosticado: `helia.ts:246-249` (API B.1 `pinBlob`) é 100%
 * funcional mas auto-pin B.2 ficou defer — posts virais não eram
 * pinados automaticamente. Manifesto §16 promete disponibilidade
 * distribuída mas não ativava sozinho. Hook em `events.ts:recalculateScore`
 * dispara `pinBlob(cid)` fire-and-forget pra cada blob do post quando
 * `score > VIRAL_PIN_THRESHOLD && prefs.auto_pin_enabled`.
 *
 * Opt-in default OFF (Satoshi mitigation): IPFS storage cap default
 * 500MB pode encher rapidamente em malha viral; user explicitamente
 * habilita em settings depois que entende trade-off de banda/storage.
 */
export const VIRAL_PIN_THRESHOLD = 50
