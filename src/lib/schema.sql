-- ═══════════════════════════════════════════════════════════════════
-- Drift — Schema SQLite WASM
-- ═══════════════════════════════════════════════════════════════════
--
-- Este schema é a fonte LOCAL da verdade. A fonte real são os eventos
-- Nostr — esta tabela é estado materializado a partir deles.
--
-- Regra invariante: APENAS onNostrEvent() escreve em tabelas de
-- domínio (posts, spreads, buries, reports, users). Identity, sync_log
-- e user_prefs são exceções operacionais locais.
--
-- Índices (`CREATE INDEX IF NOT EXISTS nome ON tabela(...);`): num banco
-- que já existe, os que faltam são criados ANTES do resto do schema e
-- ANTES das migrações (db.worker.ts, applySchema), um por vez. Índice
-- sobre coluna criada por migração (ALTER TABLE) vai no SQL da migração,
-- não aqui — senão o boot de quem atualiza quebra.
-- ═══════════════════════════════════════════════════════════════════

-- ── Identidade local ──────────────────────────────────────────────
-- `identity` (singular) era a tabela da Fase 1-2.5. A partir da Fase 5
-- mantemos pra compatibilidade — uma row continua sendo "a identidade
-- ativa atual". A tabela `identities` (plural) substitui em uso real
-- e é populada por migração ao primeiro boot Fase 5+.
CREATE TABLE IF NOT EXISTS identity (
  npub           TEXT PRIMARY KEY,
  nsec_encrypted TEXT NOT NULL,
  created_at     INTEGER NOT NULL
);

-- ── Múltiplas identidades (Fase 5 — manifesto §4 Anonimato por Design)
-- Usuário pode ter N identidades simultâneas no mesmo dispositivo.
-- Útil para anti-perseguição (uma pública, outra para tópicos sensíveis)
-- e para compartimentalizar contextos.
--
-- `label` é etiqueta livre escolhida pelo user (ex: "principal", "ativismo").
-- Active identity está em `user_prefs` com key='active_identity'.
CREATE TABLE IF NOT EXISTS identities (
  npub           TEXT PRIMARY KEY,
  label          TEXT,                    -- nullable; sem label = "sem nome"
  nsec_encrypted TEXT NOT NULL,
  created_at     INTEGER NOT NULL,
  imported       INTEGER DEFAULT 0        -- 0 = gerada localmente; 1 = importada via nsec1
);
CREATE INDEX IF NOT EXISTS idx_identities_created ON identities(created_at DESC);

-- ── Posts ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS posts (
  id              TEXT PRIMARY KEY,
  author_pub      TEXT NOT NULL,
  content         TEXT NOT NULL,           -- JSON com subposts
  created_at      INTEGER NOT NULL,        -- unix seconds
  category        TEXT,
  location        TEXT,                    -- JSON GeoPoint
  client          TEXT,                    -- 'drift-official' ou outro
  content_warning TEXT,                    -- 'nsfw' | 'violence' | 'spoiler' | 'ad' | string livre
  raw_event       TEXT,                    -- JSON do evento original (re-broadcast Fase 5+, manifesto §16)
  -- ATENÇÃO: a partir de 2026-04-29 (manifesto §23 "Score weighted"),
  -- `score` e `spreads`/`buries` têm UNIDADES DISTINTAS:
  --   • score   = (Σ weight(spreader) − 0.3·Σ weight(burier)) / (idade+2)^1.5
  --                weight ∈ [0..100] da identidade Drift; Sybil novo ≈ 0
  --   • spreads = COUNT distinct users com ação líquida = 'spread' (p/ UI)
  --   • buries  = COUNT distinct users com ação líquida = 'bury'   (p/ UI)
  -- Ranking continua monotônico em `score`. UI mostra spreads/buries como
  -- contadores ("3 espalharam"). Ver `events.ts:recalculateScore`.
  score           REAL DEFAULT 0,
  -- `score_base` = NUMERADOR do score, sem o divisor temporal:
  --   score_base = Σ weight(spreader) − 0.3 · Σ weight(burier)
  --
  -- Por que existe (correção de D1, auditoria 2026-10-13): `score` é
  -- materializado e só era reescrito quando chegava evento NOVO naquele
  -- post, então a idade congelava no instante do último spread. Um post
  -- de 48h cujos spreads chegaram na 1ª hora ficava gravado 125× acima
  -- do valor correto, para sempre.
  --
  -- `score_base` é INVARIANTE NO TEMPO: só muda quando chega evento.
  -- O divisor `(idade+2)^1.5` passa a ser aplicado na LEITURA, no
  -- ORDER BY do feed (`feed.ts`). Assim o decay acontece de verdade,
  -- sem nenhum job periódico reescrevendo a tabela inteira.
  --
  -- `score` continua existindo e materializado porque três coisas
  -- dependem do valor gravado: o sentinela MODERATED_SCORE (-999),
  -- o VIRAL_PIN_THRESHOLD, e `reports_confirmed` (que conta posts do
  -- autor com score = -999 por igualdade exata).
  score_base      REAL DEFAULT 0,
  spreads         INTEGER DEFAULT 0,
  buries          INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_posts_score    ON posts(score DESC);
CREATE INDEX IF NOT EXISTS idx_posts_category ON posts(category);
CREATE INDEX IF NOT EXISTS idx_posts_author   ON posts(author_pub);
CREATE INDEX IF NOT EXISTS idx_posts_created  ON posts(created_at DESC);

-- ── Spreads ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS spreads (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id      TEXT NOT NULL,
  spreader_pub TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  location     TEXT,
  event_id     TEXT NOT NULL,
  raw_event    TEXT,                       -- JSON do evento original (re-broadcast Fase 5+)
  first_at       INTEGER,                  -- 1ª chegada desta pessoa (malha); null = linha antiga
  first_location TEXT,                     -- local da 1ª chegada
  UNIQUE(post_id, spreader_pub)
);
CREATE INDEX IF NOT EXISTS idx_spreads_post    ON spreads(post_id);
CREATE INDEX IF NOT EXISTS idx_spreads_created ON spreads(created_at);
-- Aba Contágio: "o que esta pessoa impulsionou" (vínculo conquistado e
-- DRIFTs recentes dos contatos).
CREATE INDEX IF NOT EXISTS idx_spreads_spreader ON spreads(spreader_pub, created_at);

-- ── Buries ───────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS buries (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id    TEXT NOT NULL,
  burier_pub TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  event_id   TEXT NOT NULL,
  raw_event  TEXT,                         -- JSON do evento original (re-broadcast Fase 5+)
  UNIQUE(post_id, burier_pub)
);
CREATE INDEX IF NOT EXISTS idx_buries_post ON buries(post_id);
CREATE INDEX IF NOT EXISTS idx_buries_burier ON buries(burier_pub, created_at);

-- ── Reports ──────────────────────────────────────────────────────
-- Reports (kind 9081 Drift native + kind 1984 NIP-56 dual stack).
--
-- Manifesto §29 (compat Nostr): Drift emite AMBOS kind 9081 (pipeline
-- interno com weight + threshold dinâmico §26) E kind 1984 NIP-56
-- (compat Damus/Snort/Iris). Cliente ingere ambos; dedup LWW por
-- (post_id, reporter_pub, created_at) — primeiro report do par stays;
-- segundo (mesmo reporter+post, kind diferente) faz UPDATE só se
-- created_at é mais recente.
--
-- `kind`: 9081 (Drift native) ou 1984 (NIP-56). Default 9081 pra retro
-- compat com bases pré-2026-05-17 (migration adiciona coluna com
-- default; rows existentes herdam 9081).
--
-- `reason`: bucket Drift normalizado ('illegal' | 'spam' | 'harassment').
-- NIP-56 emite 7 reasons canônicos (nudity, malware, profanity, illegal,
-- spam, impersonation, other); ingestão mapeia via tabela em
-- src/lib/nip56-mapping.ts antes do INSERT. Tag `reason` Drift no kind
-- 9081 é o source bruto.
CREATE TABLE IF NOT EXISTS reports (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id      TEXT NOT NULL,
  reporter_pub TEXT NOT NULL,
  reason       TEXT NOT NULL,            -- 'illegal' | 'spam' | 'harassment'
  weight       REAL NOT NULL,
  created_at   INTEGER NOT NULL,
  kind         INTEGER NOT NULL DEFAULT 9081, -- 9081 Drift | 1984 NIP-56
  target_pub   TEXT,                     -- tag `p`: autor denunciado (aba Contágio, quando o post não está no cache)
  UNIQUE(post_id, reporter_pub)
);
CREATE INDEX IF NOT EXISTS idx_reports_post   ON reports(post_id);
CREATE INDEX IF NOT EXISTS idx_reports_reason ON reports(reason);
CREATE INDEX IF NOT EXISTS idx_reports_reporter ON reports(reporter_pub, created_at);

-- ── Comments (Track C — kind 1111 NIP-22) ───────────────────────
-- Threads de comentários reusando NIP-22 (manifesto §29 compat). Drift
-- adiciona tags `drift-version` + `client`; outros clientes Nostr
-- NIP-22-aware renderizam normalmente.
--
-- IMPORTANTE: SEM FK pra posts(id). Race comment-antes-do-post existe e
-- é compromisso do manifesto §16 (disponibilidade distribuída — eventos
-- chegam fora de ordem por relays distintos). buildThread (futuro C.3)
-- trata órfãos como top-level temporários.
--
-- `reply_to` é id do parent direto: igual a `post_id` se top-level
-- reply ao post; ou outro `comments.id` se reply a outro comment. Sort
-- determinístico em buildThread: created_at ASC, tie-break id ASC.
--
-- Score = -999 esconde do thread (manifesto §17, igual posts);
-- moderação reativa (Fase C.5+) opera por mesmo mecanismo.
CREATE TABLE IF NOT EXISTS comments (
  id              TEXT PRIMARY KEY,         -- event.id hex 64
  post_id         TEXT NOT NULL,            -- root event.id (kind 9078)
  reply_to        TEXT NOT NULL,            -- direct parent id (= post_id se top-level)
  author_pub      TEXT NOT NULL,            -- pubkey hex 64 do autor do comment
  content         TEXT NOT NULL,            -- texto plain UTF-8 (NIP-22 content)
  created_at      INTEGER NOT NULL,         -- unix seconds
  raw_event       TEXT NOT NULL,            -- JSON do evento original (imetas parsed daqui no read path — C.6.3)
  score           REAL DEFAULT 0,           -- moderação: -999 esconde
  content_warning TEXT                      -- C.6.2: 'nsfw'|'violence'|'spoiler'|'ad'|string livre, NIP-36 reuse
);
CREATE INDEX IF NOT EXISTS idx_comments_post  ON comments(post_id, created_at);
CREATE INDEX IF NOT EXISTS idx_comments_reply ON comments(reply_to);

-- ── Pinned (Fase 5+) ─────────────────────────────────────────────
-- Posts que o user "fixou" — cliente garante re-broadcast e mantém em
-- cache (eviction nunca remove). Manifesto §16 (Disponibilidade
-- Distribuída) — quem espalha, seedeia.
CREATE TABLE IF NOT EXISTS pinned (
  post_id   TEXT PRIMARY KEY,
  pinned_at INTEGER NOT NULL,
  /** CID IPFS quando pin em IPFS estiver ativo (Fase 6 — cliente nativo) */
  cid       TEXT
);

-- ── Posts apagados pelo próprio autor (v3.1 · 02d, NIP-09) ───────
-- O kind 5 é só um pedido aos relays: o post pode voltar por um relay
-- que não respeita a remoção. Esta lista impede que ele reapareça aqui.
-- Estado do usuário (não entra nos DOMAIN_TABLES do rebuild).
CREATE TABLE IF NOT EXISTS deleted_posts (
  post_id    TEXT PRIMARY KEY,
  deleted_at INTEGER NOT NULL
);

-- ── Relays do user (Fase 5 — manifesto §14 Bootstrap Distribuído) ──
-- Lista dinâmica que substitui o seed estático em config/relays.ts.
-- A seed list segue como fallback inicial — relays_user é o que o
-- user/cliente acumulou via UI ou descoberta NIP-65.
--
-- `read`/`write` seguem a semântica NIP-65: alguns relays só servem
-- pra ler, outros pra escrever, default = ambos.
-- `source` rastreia origem ('user', 'nip65', 'seed', 'recommend')
-- pra eventual reputação por fonte.
CREATE TABLE IF NOT EXISTS relays_user (
  url               TEXT PRIMARY KEY,
  read              INTEGER DEFAULT 1,
  write             INTEGER DEFAULT 1,
  source            TEXT NOT NULL DEFAULT 'user',
  added_at          INTEGER NOT NULL,
  last_ok_at        INTEGER,                    -- última conexão bem-sucedida
  last_err          TEXT,                       -- última mensagem de erro (se houve)
  last_err_at       INTEGER,                    -- ms epoch da última falha (relay-health)
  consecutive_fails INTEGER NOT NULL DEFAULT 0, -- contador p/ demotion (relay-health)
  demoted_until     INTEGER NOT NULL DEFAULT 0, -- ms epoch até quando o relay está demoted
  enabled           INTEGER DEFAULT 1           -- user pode pausar sem remover
);
CREATE INDEX IF NOT EXISTS idx_relays_user_enabled ON relays_user(enabled);

-- ── Bloqueio/silenciamento local (Fase 5 — visualização, não ranking)
-- Manifesto §24: filtro local. Não muda score, não publica nada na
-- rede. Bloquear = esconder posts E spreads/buries do user bloqueado.
-- Silenciar = só esconder posts (ainda vê interações).
CREATE TABLE IF NOT EXISTS blocked (
  npub       TEXT PRIMARY KEY,
  blocked_at INTEGER NOT NULL,
  reason     TEXT                        -- nota local opcional do user
);

CREATE TABLE IF NOT EXISTS muted (
  npub      TEXT PRIMARY KEY,
  muted_at  INTEGER NOT NULL
);

-- ── Aba Contágio (manifesto §24 emendado) ────────────────────────
-- Estado local do user, como blocked/muted: não é publicado e não entra
-- em DOMAIN_TABLES (rebuild preserva). Cada identidade do aparelho tem o
-- seu (`viewer_pub`).
--
-- Gesto "não trazer mais por X": os DRIFTs de X deixam de trazer post para
-- este leitor e o SINK e a denúncia de X pesam como os de quem ele só segue;
-- os posts diretos de X continuam.
-- Desfazível na própria folha ou em Configurações › Pessoas e listas › Não trazem.
CREATE TABLE IF NOT EXISTS contagion_no_bring (
  viewer_pub  TEXT NOT NULL,
  subject_pub TEXT NOT NULL,
  created_at  INTEGER NOT NULL,            -- unix seconds
  PRIMARY KEY (viewer_pub, subject_pub)
);

-- Quem trouxe o que o leitor denunciou: denúncia feita no aparelho grava
-- uma linha para o autor (em qualquer aba) e uma por contato que a pílula
-- "↪ chegou por" mostrava (só na aba Contágio). Cada post distinto tira
-- 0,5 do vínculo (src/lib/contagion.ts). Denúncias do leitor vindas de
-- outro aparelho entram pela tabela `reports`.
CREATE TABLE IF NOT EXISTS contagion_bad_experiences (
  viewer_pub  TEXT NOT NULL,
  subject_pub TEXT NOT NULL,
  post_id     TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (viewer_pub, subject_pub, post_id)
);

-- ── Usuários (perfis agregados) ──────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
  npub        TEXT PRIMARY KEY,
  alias       TEXT,
  avatar      TEXT,
  created_at  INTEGER NOT NULL,
  engagement  REAL DEFAULT 0,
  weight      REAL DEFAULT 0,
  last_active INTEGER
);

-- ── OpenTimestamps (NIP-03) — âncora de antiguidade ─────────────
-- Auditoria 2026-11-03 (S1/S3): antiguidade vinha de `users.created_at`
-- = `created_at` do primeiro evento visto — campo livre de quem assina
-- (backdating) e diferente em cada cliente. Agora a antiguidade de uma
-- identidade é o tempo desde o bloco Bitcoin mais antigo que prova a
-- existência de um evento dela (prova OTS publicada como kind 1040).
-- Bitcoin é global e não reescreve o passado: infalsificável e igual em
-- todos os clientes.

-- Provas recebidas (kind 1040), verificadas de forma assíncrona.
CREATE TABLE IF NOT EXISTS ots_proofs (
  proof_event_id  TEXT PRIMARY KEY,         -- id do evento kind 1040
  target_event_id TEXT NOT NULL,            -- evento carimbado (tag e)
  proof_b64       TEXT NOT NULL,            -- arquivo .ots em base64 (content); '' se invalid
  raw_event       TEXT NOT NULL,            -- '' se invalid (só a linha fica, pra dedup)
  publisher_pub   TEXT NOT NULL DEFAULT '', -- quem publicou o kind 1040
  self_proof      INTEGER NOT NULL DEFAULT 0, -- 1 = publicada pelo autor do evento carimbado
  status          TEXT NOT NULL DEFAULT 'pending', -- pending | verified | invalid
  checked_at      INTEGER,                  -- ms da última tentativa de verificação
  attempts        INTEGER NOT NULL DEFAULT 0 -- falhas transitórias (backoff exponencial)
);
CREATE INDEX IF NOT EXISTS idx_ots_proofs_target ON ots_proofs(target_event_id);
CREATE INDEX IF NOT EXISTS idx_ots_proofs_status ON ots_proofs(status);
CREATE INDEX IF NOT EXISTS idx_ots_proofs_publisher ON ots_proofs(publisher_pub, status);

-- Âncoras verificadas: o evento X (de author_pub) existia no bloco H.
CREATE TABLE IF NOT EXISTS ots_anchors (
  target_event_id TEXT PRIMARY KEY,
  author_pub      TEXT NOT NULL,
  block_height    INTEGER NOT NULL,
  block_time      INTEGER NOT NULL,         -- unix seconds (header do bloco)
  proof_event_id  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ots_anchors_author ON ots_anchors(author_pub);

-- Cache de headers Bitcoin já conferidos em ≥2 exploradores.
CREATE TABLE IF NOT EXISTS btc_headers (
  height      INTEGER PRIMARY KEY,
  merkle_root TEXT NOT NULL,                -- hex em ordem de exibição
  time        INTEGER NOT NULL              -- unix seconds
);

-- Carimbos pedidos por ESTE cliente pros eventos das identidades locais.
-- Estado local (não é cache de rede): sobrevive ao reset de domínio.
CREATE TABLE IF NOT EXISTS ots_local_stamps (
  event_id   TEXT PRIMARY KEY,
  npub       TEXT NOT NULL,
  kind       INTEGER NOT NULL,
  ots_b64    TEXT NOT NULL,                 -- prova parcial (pending) ou completa
  created_at INTEGER NOT NULL,              -- ms
  last_try   INTEGER,                       -- ms do último upgrade tentado
  published  INTEGER NOT NULL DEFAULT 0     -- 1 = kind 1040 já publicado
);

-- ── Follows ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS follows (
  follower_pub  TEXT NOT NULL,
  following_pub TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  PRIMARY KEY (follower_pub, following_pub)
);

-- ── Sync log (rastreia o cursor de cada relay) ───────────────────
CREATE TABLE IF NOT EXISTS sync_log (
  relay      TEXT NOT NULL,
  namespace  TEXT NOT NULL,
  last_since INTEGER DEFAULT 0,
  PRIMARY KEY(relay, namespace)
);

-- ── Preferências locais (onboarding, flags etc.) ─────────────────
CREATE TABLE IF NOT EXISTS user_prefs (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- ── Outbox: posts que nenhum relay aceitou (issue #5) ────────────
-- Evento JÁ ASSINADO, guardado para reenvio quando a conexão voltar.
-- Exceção operacional local (como user_prefs): não é estado de domínio
-- — o post só entra em `posts` quando voltar pelo relay (onNostrEvent).
-- Fora de DOMAIN_TABLES de propósito: não é reconstruível a partir da
-- rede, e perder a fila perde o post.
CREATE TABLE IF NOT EXISTS outbox (
  id              TEXT PRIMARY KEY,      -- event.id (reenvio idempotente)
  raw_event       TEXT NOT NULL,         -- JSON do evento assinado
  author_pub      TEXT NOT NULL,
  kind            INTEGER NOT NULL,
  queued_at       INTEGER NOT NULL,      -- ms
  attempts        INTEGER NOT NULL DEFAULT 0,
  last_error      TEXT,
  last_attempt_at INTEGER                -- ms
);

-- ── Peer Registry WebRTC (Fase 6.2 — manifesto §20 anti-eclipse) ──
-- Persistência de peers conhecidos para path diversity scoring +
-- random walk. Hot path de DC permanece em memória em
-- transport/webrtc/state.ts (Map<peerId, PeerState>); esta tabela é o
-- estado durável que sobrevive reload e alimenta scoring.
--
-- `latency_ms` é EWMA (alpha=0.3) sobre RTT do data channel.
-- `cross_proto_count` rastreia tentativas de injetar kinds não-Drift
-- via WebRTC (anti-T-WRTC-007); ao atingir 50, peer é blacklisted 1h.
-- ASN/country: best-effort lookup local (pode ser null).
CREATE TABLE IF NOT EXISTS peers_known (
  npub               TEXT PRIMARY KEY,
  last_seen          INTEGER NOT NULL,
  conn_count         INTEGER NOT NULL DEFAULT 0,
  fail_count         INTEGER NOT NULL DEFAULT 0,
  latency_ms         INTEGER,
  asn                INTEGER,
  country            TEXT,
  blacklisted_until  INTEGER NOT NULL DEFAULT 0,
  cross_proto_count  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_peers_last_seen    ON peers_known(last_seen DESC);
CREATE INDEX IF NOT EXISTS idx_peers_score_inputs ON peers_known(latency_ms, fail_count);

-- ── Relay directory cache (NIP-11) — discovery UX ────────────────
-- Cache de fetch NIP-11 (`Accept: application/nostr+json`) dos relays
-- curados. Fonte estática vem de `Docs/curated-relays-YYYY-MM.json`
-- (importada em `src/config/relays-directory.ts`); ESTE cache armazena
-- metadata viva (latency, supported_nips, software, version, etc.)
-- com TTL de 24h.
--
-- Manifesto §17 adendo + invariante #18: directory é OPT-IN pro user
-- adicionar relay; SEED_RELAY_CONFIGS continua mínimo (anti-spam-only).
--
-- Tabela operacional/cache (não-domínio) — pode dropar sem perder dados
-- de eventos. Reconstrói via re-fetch.
CREATE TABLE IF NOT EXISTS relay_directory_cache (
  url            TEXT PRIMARY KEY,        -- WSS URL canônica
  json           TEXT NOT NULL,           -- NIP-11 raw response body
  latency_ms     INTEGER,                 -- TCP+TLS+resp roundtrip; null se timeout
  software       TEXT,                    -- extraído de json.software pra query rápida
  supported_nips TEXT,                    -- JSON array dos NIPs suportados
  fetched_at     INTEGER NOT NULL,        -- unix sec — TTL check
  ok             INTEGER DEFAULT 1        -- 0 = fetch falhou; mantém TTL pra evitar retry storm
);
CREATE INDEX IF NOT EXISTS idx_relay_directory_fetched ON relay_directory_cache(fetched_at);

-- ── User metadata kind 0 (NIP-01) — opt-in identity ───────────────
-- Cache de eventos kind 0 (perfil público Nostr canônico). Replaceable
-- event: LWW por `event_created_at` na ingestão. Tabela SEPARADA de
-- `users` (que é agregado de eventos Drift) — manifesto §17 sem chave
-- mestra: metadata é claim do user, não atributo derivado.
--
-- IMPORTANTE: nenhum campo aqui participa de score/weight/feed ranking
-- (LOCK_VIA_TEST). É puramente decorativo + opt-in. Default = vazio
-- = modo Anônimo (§5.3 drift-arquitetura-v4).
--
-- Whitelist NIP-01 puro: `name`, `display_name`, `about`, `picture`,
-- `nip05`, `banner`, `website`, `lud16`. Drift NÃO inventa campos
-- próprios em kind 0 (manifesto §30 compat Nostr).
CREATE TABLE IF NOT EXISTS users_metadata (
  npub             TEXT PRIMARY KEY,
  name             TEXT,                 -- handle curto
  display_name     TEXT,                 -- nome de exibição
  about            TEXT,                 -- bio (≤140 chars no client)
  picture          TEXT,                 -- URL avatar (https://, sem data:)
  banner           TEXT,                 -- URL banner (MVP+1)
  website          TEXT,                 -- URL externa (MVP+1)
  nip05            TEXT,                 -- handle@domain (display claim — sem verify externo §28)
  lud16            TEXT,                 -- Lightning address (MVP+1)
  raw_event        TEXT NOT NULL,        -- JSON do kind 0 original (re-broadcast §16)
  event_created_at INTEGER NOT NULL,     -- unix sec — tiebreaker LWW
  fetched_at       INTEGER NOT NULL      -- quando o cliente cacheou
);
CREATE INDEX IF NOT EXISTS idx_users_metadata_nip05 ON users_metadata(nip05);

-- ── Trust Lens (Phase 1 — manifesto §24 view-layer carve-out) ─────
-- "Sua Lente" / "Lente Pessoal" — PPR (Personalized PageRank) local
-- pessoal sobre grafo Nostr. Reordena feed só pra leitor; score canônico
-- de `posts.score` permanece intocado (LOCK_VIA_TEST §22).
--
-- Naming Lily 2026-05-17: `lens_*` (não `trust_*`) pra evitar colisão
-- com "Peso de Perfil" em ProfileModal. Coluna `influence` (não `weight`)
-- pela mesma razão.
--
-- Manifesto check:
--   §17 sem chave mestra — lens é local, sem poder pra terceiros
--   §22 sem reputação subjetiva no protocolo — canônico intocado
--   §24 sem afinidade no feed canônico — carve-out explícito local view
--   §25 sem chave mestra disfarçada — sem oracle único, toggle 1-click
--   §27 auto-classificação — predicate DSL fecha loop classifier-tag
--   §28-30 compat ecossistema — zero novos kinds Nostr
--
-- Plano completo: Docs/plans/trust-lens-phase1-plan.md
-- HIMYM deliberation: nota interna,himym-reviews,
--   L-parameter-ted,multilist-barney,multilist-lily}-2026-05-17.md

-- Edges do grafo de lente. source_npub SEMPRE = active identity
-- (multi-id invariante #15 — mantemos na PK pra coexistir entre identities).
-- components JSON versionado pra forward-compat Phase 2/3.
CREATE TABLE IF NOT EXISTS lens_edges (
  source_npub TEXT NOT NULL,
  target_npub TEXT NOT NULL,
  influence   REAL NOT NULL CHECK (influence >= 0.0 AND influence <= 1.0),
  components  TEXT NOT NULL,         -- JSON {v:1, follow, mutual_spread, my_spread, my_bury, fof_paths}
  updated_at  INTEGER NOT NULL,      -- ms epoch
  created_at  INTEGER,               -- ms epoch — IMUTÁVEL após primeiro INSERT
                                     -- (Satoshi devsec 2026-05-20 Gap B: defesa
                                     -- anti-Sybil edge-refresh. ON CONFLICT NÃO
                                     -- toca em created_at. Nullable em DB pré-
                                     -- migration; backfill via updated_at em
                                     -- db.worker:applyMigrations.)
  PRIMARY KEY (source_npub, target_npub)
);
CREATE INDEX IF NOT EXISTS idx_lens_edges_source_influence
  ON lens_edges(source_npub, influence DESC);
CREATE INDEX IF NOT EXISTS idx_lens_edges_target
  ON lens_edges(target_npub);

-- PPR Monte Carlo cache. Cap 5000 rows/source via LRU eviction
-- (trust-lens/edges.ts:writeWalks aplica cap; conformance test valida).
-- Recompute trigger: follow change, 50 SPREAD/BURYs, 24h TTL.
CREATE TABLE IF NOT EXISTS lens_walks_cache (
  source_npub TEXT NOT NULL,
  target_npub TEXT NOT NULL,
  ppr_score   REAL NOT NULL CHECK (ppr_score >= 0.0 AND ppr_score <= 1.0),
  computed_at INTEGER NOT NULL,      -- ms epoch
  PRIMARY KEY (source_npub, target_npub)
);
CREATE INDEX IF NOT EXISTS idx_lens_walks_source_computed
  ON lens_walks_cache(source_npub, computed_at);

-- Filter rules predicate DSL (Robin §27 loop fix — combina tags
-- content-warning + trust threshold). User-state, NÃO domain.
-- Predicate JSON shape (discriminated union por kind):
--   { v:1, kind:'trust_threshold', op:'lt'|'gte', value:0..1, action }
--   { v:1, kind:'tag_present', tag, tag_value?, action }
--   { v:1, kind:'and'|'or', predicates:[...], action }
--   { v:1, kind:'not', predicate, action }
-- Reader rejeita v != 1 gracefully (retorna null, não throw).
CREATE TABLE IF NOT EXISTS lens_filter_rules (
  rule_id    TEXT PRIMARY KEY,        -- UUIDv4 gerado por trust-lens.ts
  predicate  TEXT NOT NULL,           -- JSON FilterPredicate
  active     INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL         -- ms epoch
);
CREATE INDEX IF NOT EXISTS idx_lens_filter_rules_active
  ON lens_filter_rules(active);
