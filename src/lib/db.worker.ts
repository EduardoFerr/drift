/**
 * Web Worker do SQLite WASM.
 *
 * OPFS sync access só funciona dentro de um Worker — daí a separação.
 * Main thread fala com este worker via postMessage; ver db.ts para a
 * API ergonômica.
 *
 * Detecta OPFS na inicialização e cai para fallback IndexedDB-VFS
 * (Safari < 17). Em ambos os casos, a API SQL exposta é idêntica.
 *
 * IMPORTANTE: log() envia mensagens ao main thread (sem `id`) que são
 * tratadas como entradas de console. Útil para diagnosticar travamentos
 * — sem isso, console.log dentro do worker some no DevTools.
 */

import sqlite3InitModule, {
  type BindingSpec,
  type Database,
  type JsStorageDb,
  type OpfsDatabase,
} from '@sqlite.org/sqlite-wasm'

// V10.11 — schema importado DENTRO do worker (antes db.ts importava e
// enviava via postMessage). Schema ficava no entry chunk ~13 KB raw +
// 4 KB gz, em memória eternamente após boot. Movendo pra cá: schema
// vive só no chunk do worker (lazy, fora do critical path do FCP/LCP)
// e é garbage-collected após init naturalmente.
import schema from './schema.sql?raw'

type Sqlite3Static = Awaited<ReturnType<typeof sqlite3InitModule>>

/**
 * Tipo unificado dos modos de DB que abrimos. Em ordem de preferência:
 *
 *   1. OpfsDatabase     — persistente, melhor performance, requer OPFS
 *                        (Chromium + Safari 17+).
 *   2. JsStorageDb (kvvfs) — persistente via localStorage. ~5MB hard
 *                        cap (mas chega + serve pra MVP). Safari antigo,
 *                        Firefox sem OPFS habilitado, contextos não-COI.
 *   3. Database (memória) — não-persistente. Último recurso. Banco some
 *                        ao recarregar a página. Avisa via log.
 *
 * `exec` está em todos os 3.
 */
type SqliteDb = Database | OpfsDatabase | JsStorageDb

/** Modo de storage atualmente em uso — relatado ao main thread no boot. */
type StorageMode = 'opfs' | 'kvvfs' | 'memory'

let db: SqliteDb | null = null
let storageMode: StorageMode = 'memory'

interface InMessage {
  id: number
  type: 'init' | 'exec' | 'run' | 'get' | 'rebuild' | 'batch'
  sql?: string
  params?: unknown[]
  /** Para 'batch': lista de writes executados numa única transação. */
  ops?: Array<{ sql: string; params?: unknown[] }>
  // V10.11 — `schema` field removido. Schema é importado direto no
  // worker via `import schema from './schema.sql?raw'` no topo do
  // arquivo. Antes db.ts mandava via postMessage, deixando o string
  // de schema (~13 KB raw) eternamente no entry chunk.
}

interface OutMessage {
  id?: number
  ok?: boolean
  result?: unknown
  error?: string
  log?: string
  /** Etapa do init: 'opened' = o banco abriu (WASM e OPFS ok); daqui em
   *  diante o trabalho é SQL e o main thread não mata o worker por silêncio. */
  stage?: 'opened'
  /** Trabalho longo do init, em linguagem simples, para a tela de boot. */
  progress?: string
}

function reply(msg: OutMessage) {
  ;(self as unknown as Worker).postMessage(msg)
}

function log(message: string) {
  reply({ log: message })
}

/**
 * Várias instruções numa transação só. No OPFS em disco cada transação
 * cria, sincroniza e apaga `drift.db-journal` (~100 ms no Windows, medido
 * em 2026-11-05); o schema tem dezenas de instruções e a reconstrução de
 * domínio, o dobro. Em transações avulsas o primeiro boot passava de 15 s,
 * estourava o prazo do init e o próximo boot refazia tudo (laço).
 */
function inTransaction(run: () => void): void {
  if (!db) throw new Error('DB not initialized — inTransaction')
  try {
    db.exec('BEGIN')
  } catch (err) {
    // uma tentativa anterior deixou a transação aberta (ROLLBACK falhou)
    if (!/within a transaction/i.test(String(err))) throw err
    db.exec('ROLLBACK')
    db.exec('BEGIN')
  }
  try {
    run()
    db.exec('COMMIT')
  } catch (err) {
    try {
      db.exec('ROLLBACK')
    } catch {
      /* transação já abortada */
    }
    throw err
  }
}

/** Erro de E/S ou de trava que pode passar sozinho: o worker de uma página
 *  recém-fechada ainda está soltando os arquivos do OPFS. */
function isTransientIo(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err)
  return /SQLITE_(IOERR|BUSY)|disk I\/O error|database is locked/i.test(msg)
}

/** Até 4 tentativas para erro passageiro de E/S (cada uma dá sinal de vida
 *  ao main thread). */
async function withRetry(what: string, run: () => void): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      run()
      return
    } catch (err) {
      if (attempt >= 4 || !isTransientIo(err)) throw err
      log(`${what}: erro passageiro (${err instanceof Error ? err.message : err}) — nova tentativa ${attempt + 1}/4`)
      await new Promise((r) => setTimeout(r, 500 * attempt))
    }
  }
}

/** `CREATE INDEX IF NOT EXISTS nome ON tabela(...)` do schema (uma linha cada). */
function schemaIndexes(schema: string): Array<{ name: string; table: string; sql: string }> {
  const out: Array<{ name: string; table: string; sql: string }> = []
  const re = /^\s*CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+(\w+)\s+ON\s+(\w+)\s*\([^;]*\);/gim
  for (let m = re.exec(schema); m; m = re.exec(schema)) out.push({ name: m[1]!, table: m[2]!, sql: m[0].trim() })
  return out
}

function sqliteNames(type: 'table' | 'index'): Set<string> {
  const rows = db!.exec({
    sql: `SELECT name FROM sqlite_master WHERE type = ?`,
    bind: [type],
    returnValue: 'resultRows',
    rowMode: 'object',
  }) as Array<{ name: string }>
  return new Set(rows.map((r) => r.name))
}

/**
 * Aplica o schema. Índice novo sobre tabela que já existe (atualização do
 * app num banco com dados) é criado antes, um por vez, cada um na sua
 * transação e com log: num celular lento com tabela grande pode levar
 * dezenas de segundos, e assim o progresso fica salvo entre recargas (nada
 * de refazer tudo do zero) e o main thread vê sinal de vida. O resto do
 * schema (tabelas novas, instruções que já existem) vai numa transação só.
 *
 * Índice é otimização: se um falhar mesmo depois das tentativas (ex.: o
 * aparelho sem espaço), ele fica para o próximo boot e sai do schema deste
 * — senão a transação do schema repetiria o mesmo CREATE INDEX e o boot
 * travaria a cada recarga.
 *
 * Esta etapa roda ANTES das migrações: índice sobre coluna criada por
 * migração vai no SQL da própria migração, não no schema.sql.
 */
async function applySchema(schema: string): Promise<void> {
  // a primeira leitura depois de abrir é a que desfaz um journal deixado
  // por recarga: entra nas novas tentativas também
  let tables = new Set<string>()
  let indexes = new Set<string>()
  await withRetry('leitura do schema', () => {
    tables = sqliteNames('table')
    indexes = sqliteNames('index')
  })
  let toApply = schema
  if (tables.size > 0) {
    const missing = schemaIndexes(schema).filter((ix) => !indexes.has(ix.name) && tables.has(ix.table))
    for (const [i, ix] of missing.entries()) {
      reply({
        log: `criando índice ${ix.name} (${ix.table})…`,
        progress: `organizando os dados deste aparelho (${i + 1} de ${missing.length})…`,
      })
      try {
        await withRetry(`índice ${ix.name}`, () => db!.exec(ix.sql))
      } catch (err) {
        log(`índice ${ix.name} adiado para o próximo boot: ${err instanceof Error ? err.message : err}`)
        toApply = toApply.replace(ix.sql, `-- ${ix.name}: adiado (falhou neste boot)`)
      }
    }
  }
  await withRetry('schema', () => inTransaction(() => db!.exec(toApply)))
}

async function init(schema: string): Promise<{ hasOpfs: boolean; storage: StorageMode }> {
  log('chamando sqlite3InitModule…')
  // O .d.ts em @sqlite.org/sqlite-wasm 3.51.x declara init() sem args,
  // mas o runtime aceita { print, printErr } pra interceptar logs do
  // emscripten. Como queremos os logs aparecendo no console do main
  // thread (debug de inicialização), passamos via cast.
  const sqlite3: Sqlite3Static = await (
    sqlite3InitModule as unknown as (
      opts?: { print?: (...args: unknown[]) => void; printErr?: (...args: unknown[]) => void },
    ) => Promise<Sqlite3Static>
  )({
    print: (...args: unknown[]) => log(`stdout: ${args.join(' ')}`),
    printErr: (...args: unknown[]) => log(`stderr: ${args.join(' ')}`),
  })
  log(`módulo carregado · versão ${(sqlite3 as unknown as { version?: { libVersion?: string } }).version?.libVersion ?? '?'}`)

  // OPFS: persistente, melhor performance.
  // Detecta como em init prévia — namespace `opfs` só presente em
  // ambientes que suportam (Chromium, Safari 17+, contexto crossOriginIsolated).
  const hasOpfs =
    'opfs' in sqlite3 && (sqlite3 as { opfs?: unknown }).opfs !== undefined
  log(`OPFS disponível: ${hasOpfs}`)

  if (hasOpfs) {
    log('abrindo /drift.db via OpfsDb (persistente)…')
    try {
      db = new sqlite3.oo1.OpfsDb('/drift.db')
      storageMode = 'opfs'
    } catch (err) {
      // OPFS permite só 1 SyncAccessHandle por arquivo. Se outra aba do
      // mesmo origin já abriu /drift.db, o handle aqui falha com
      // NoModificationAllowedError. Propaga sinal específico pro main
      // thread renderizar modal educativo (Opção A — pragmático). Sem
      // esse catch, o erro genérico trava o boot em "carregando…".
      if (err instanceof Error && err.name === 'NoModificationAllowedError') {
        log('OPFS já em uso por outra aba — sinalizando MULTI_TAB_CONFLICT')
        throw new Error('MULTI_TAB_CONFLICT')
      }
      throw err
    }
  } else if (typeof localStorage !== 'undefined' && sqlite3.oo1.JsStorageDb) {
    // Fallback persistente: kvvfs em localStorage. ~5MB hard cap.
    // Adequado pra Safari < 17 e contextos sem OPFS.
    log('OPFS indisponível — abrindo /drift.db via JsStorageDb (localStorage, persistente, ~5MB)…')
    try {
      db = new sqlite3.oo1.JsStorageDb('local')
      storageMode = 'kvvfs'
    } catch (err) {
      log(`JsStorageDb falhou (${err instanceof Error ? err.message : err}); caindo pra memória`)
      db = new sqlite3.oo1.DB('/drift.db', 'ct')
      storageMode = 'memory'
    }
  } else {
    log('OPFS e localStorage indisponíveis — /drift.db em memória (NÃO persiste após reload)')
    db = new sqlite3.oo1.DB('/drift.db', 'ct')
    storageMode = 'memory'
  }
  log(`banco aberto (modo: ${storageMode}) · executando schema…`)
  // Daqui em diante é trabalho SQL: o main thread troca o prazo de silêncio
  // pelo teto total (matar no meio só faria o próximo boot refazer tudo).
  reply({ stage: 'opened' })

  // PRAGMA busy_timeout = 5000 — quando uma operação encontra o DB locked
  // (raro em single-worker, mas pode ocorrer em race windows com OPFS sync
  // access handles), retry automático por até 5s antes de falhar com
  // SQLITE_BUSY. Default sqlite-wasm é 0 (fail immediate).
  // User feedback 2026-05-09: "SQLITE_BUSY: result code 5: database is
  // locked" durante uso normal — sem busy_timeout, qualquer contenção
  // momentânea (e.g., schema migration concorrente com first invalidateFeed)
  // explode visivelmente. 5000ms é largo o suficiente pra absorver retries
  // de lock contention típica em OPFS WASM (Drift faz <100 op/s típico).
  // Durante o init vale 1 s (cada tentativa de applySchema fica curta e dá
  // sinal de vida entre elas); volta a 5 s no fim do init.
  db.exec('PRAGMA busy_timeout = 1000')

  try {
    await applySchema(schema)
  } catch (err) {
    // User feedback 2026-05-17: pós-update do app, db.exec(schema) falha
    // com NoModificationAllowedError em /drift.db-journal porque o worker
    // anterior deixou handle órfão no journal. OpfsDb constructor já
    // pegou /drift.db (main file) com sucesso, mas qualquer WRITE precisa
    // acquire handle no journal — e essa é a colisão.
    //
    // Self-heal: fecha db, remove journal + wal do OPFS (main db
    // preservado), reabre. Schema é idempotente (CREATE IF NOT EXISTS) —
    // retry seguro. Sem isso, user fica em loop de "limpar local" sem
    // resolver até fechar TODAS as abas do Drift manualmente.
    if (
      storageMode === 'opfs' &&
      err instanceof Error &&
      (err.name === 'NoModificationAllowedError' ||
        err.message?.includes('NoModificationAllowedError') ||
        err.message?.includes('drift.db-journal'))
    ) {
      log('journal preso — tentando self-heal (remover journal + wal e reabrir)')
      try {
        ;(db as unknown as { close?: () => void }).close?.()
      } catch {
        /* close pode falhar se já corrompido — ignora */
      }
      db = null
      try {
        const root = await navigator.storage.getDirectory()
        for (const name of ['drift.db-journal', 'drift.db-wal']) {
          try {
            // Journal com conteúdo é a cópia de desfazer de uma transação
            // interrompida (recarga ou worker encerrado no meio): apagá-lo
            // corromperia o banco — onde mora a identidade. Só some o vazio;
            // o com conteúdo o próprio SQLite desfaz ao reabrir.
            const file = await (await root.getFileHandle(name)).getFile()
            if (file.size > 0) {
              log(`${name} tem ${file.size} bytes — não apaga (o SQLite desfaz a transação ao reabrir)`)
              continue
            }
            await root.removeEntry(name)
            log(`removed OPFS file ${name}`)
          } catch {
            /* arquivo pode não existir */
          }
        }
      } catch (e) {
        log(`falha ao limpar journal/wal OPFS: ${e instanceof Error ? e.message : e}`)
      }
      try {
        db = new sqlite3.oo1.OpfsDb('/drift.db')
        db.exec('PRAGMA busy_timeout = 1000')
        await applySchema(schema)
        log('self-heal funcionou — schema aplicado após cleanup')
      } catch (retryErr) {
        if (retryErr instanceof Error && retryErr.name === 'NoModificationAllowedError') {
          log('self-heal falhou — lock persiste, provável outra aba aberta')
          throw new Error('MULTI_TAB_CONFLICT')
        }
        throw retryErr
      }
    } else if (storageMode === 'opfs' && /SQLITE_BUSY|database is locked/i.test(String(err))) {
      // Trava que não passou em 4 tentativas: outra aba segura o banco.
      log('schema: banco travado após 4 tentativas — provável outra aba aberta')
      throw new Error('MULTI_TAB_CONFLICT')
    } else {
      throw err
    }
  }
  log('schema aplicado com sucesso')

  // Migrações idempotentes — pra usuários com banco de fases anteriores.
  // CREATE TABLE IF NOT EXISTS preserva a estrutura antiga; ALTER TABLE
  // adiciona colunas novas. Se ALGUMA migração falha (sqlite-wasm em
  // algum device tem quirks com ALTER TABLE), faz auto-rebuild do schema
  // de domínio — descarta dados de posts/spreads/etc (que re-sincronizam
  // dos relays) preservando identity + user_prefs (que NÃO sincronizam
  // pela rede).
  //
  // Trade-off do auto-rebuild: usuário perde o cache local de posts.
  // Eles voltam pelo subscribe via sync.ts. nsec preservado — identidade
  // continua a mesma. Manifesto §3 (identidade portável, dispositivo
  // descartável) faz isso ser aceitável.
  applyMigrations(schema)
  db.exec('PRAGMA busy_timeout = 5000')

  return { hasOpfs: storageMode === 'opfs', storage: storageMode }
}

const DOMAIN_TABLES = [
  'posts',
  'spreads',
  'buries',
  'reports',
  'comments',
  'users',
  'users_metadata', // cache kind 0 NIP-01 — reconstruível via re-fetch
  'relay_directory_cache', // cache NIP-11 — reconstruível via re-fetch
  'follows',
  'sync_log',
  'pinned',
  // Fase 5: relays_user também é cache reconstruível (re-discovery via
  // NIP-65 dos contacts repõe). identities/blocked/muted NÃO entram
  // aqui — são estado local do user (identidade não é descartável).
  'relays_user',
  // Trust Lens Phase 1 (schema_v=11): cache do PPR é derivável de
  // follows + spreads observados. lens_filter_rules NÃO entra aqui —
  // é user-state (escolha explícita do user, igual blocked/muted/identities).
  'lens_edges',
  'lens_walks_cache',
  // OTS (NIP-03): provas e âncoras são re-sincronizáveis da rede; headers
  // são re-buscáveis. `ots_local_stamps` NÃO entra — é estado local.
  'ots_proofs',
  'ots_anchors',
  'btc_headers',
] as const

function rebuildDomainSchema(schema: string) {
  if (!db) throw new Error('DB not initialized — rebuildDomainSchema')
  log('reconstruindo schema de domínio (preserva identity + user_prefs)…')
  // Uma transação só: rápido no OPFS em disco e atômico — se qualquer DROP
  // ou a recriação falhar, tudo é desfeito (as tabelas voltam como estavam)
  // e o erro sobe. Sem try/catch por DROP: um erro que já desfaz a
  // transação (IOERR, FULL) deixaria o resto rodar fora dela.
  inTransaction(() => {
    for (const t of DOMAIN_TABLES) db!.exec(`DROP TABLE IF EXISTS ${t}`)
    // schema.sql usa CREATE TABLE IF NOT EXISTS — recria os DOMAIN_TABLES
    // dropados, mantém identity + user_prefs intactos (não foram dropados).
    db!.exec(schema)
  })
  log('schema de domínio reconstruído com sucesso')
}

/** Banco sem nenhum post nem voto: nada a converter num rebuild de domínio
 *  (o caso de todo primeiro acesso). Na dúvida (tabela ausente), diz não. */
function domainIsEmpty(): boolean {
  if (!db) return false
  try {
    const rows = db.exec({
      sql: `SELECT (EXISTS(SELECT 1 FROM posts) OR EXISTS(SELECT 1 FROM spreads)
              OR EXISTS(SELECT 1 FROM buries) OR EXISTS(SELECT 1 FROM reports)) AS has`,
      returnValue: 'resultRows',
      rowMode: 'object',
    }) as Array<{ has: number }>
    return rows[0]?.has === 0
  } catch {
    return false
  }
}

function tableHasColumn(table: string, column: string): boolean {
  if (!db) return false
  // PRAGMA table_info('posts') retorna [{cid,name,type,notnull,dflt_value,pk}, ...]
  const rows = db.exec({
    sql: `PRAGMA table_info(${table})`,
    returnValue: 'resultRows',
    rowMode: 'object',
  }) as Array<{ name: string }>
  return rows.some((r) => r.name === column)
}

interface ColumnMigration {
  name: string
  table: string
  column: string
  sql: string
}

function applyMigrations(schema: string) {
  if (!db) throw new Error('DB not initialized — applyMigrations')

  const migrations: ColumnMigration[] = [
    {
      // Fase 3 — auto-classificação voluntária (manifesto §27).
      // Posts criados na Fase 2 não têm essa coluna; null é OK.
      name: 'add_content_warning_to_posts',
      table: 'posts',
      column: 'content_warning',
      sql: `ALTER TABLE posts ADD COLUMN content_warning TEXT`,
    },
    {
      // Fase 4 — moderação reativa (manifesto §26). Reports criados
      // antes desta migração não tinham reason. Coluna é nullable na
      // migração (sqlite-wasm em alguns devices/versões falha em
      // ADD COLUMN com NOT NULL DEFAULT). NULL é tratado como 'spam'
      // pela leitura — manifesto §26 trata report sem reason como
      // genérico spam.
      name: 'add_reason_to_reports',
      table: 'reports',
      column: 'reason',
      sql: `ALTER TABLE reports ADD COLUMN reason TEXT`,
    },
    {
      // Fase 5 — multi-identidade (manifesto §4). Coluna `imported`
      // marca identidades trazidas via nsec1 (vs geradas localmente).
      name: 'add_imported_to_identities',
      table: 'identities',
      column: 'imported',
      sql: `ALTER TABLE identities ADD COLUMN imported INTEGER DEFAULT 0`,
    },
    {
      // Fase 5 — relays dinâmicos (manifesto §14). Coluna `last_err`
      // pra rastrear quando o relay deu erro de conexão.
      name: 'add_last_err_to_relays_user',
      table: 'relays_user',
      column: 'last_err',
      sql: `ALTER TABLE relays_user ADD COLUMN last_err TEXT`,
    },
    {
      // Fase 5 — re-broadcast oportunista (manifesto §16). Armazena o
      // evento bruto pra poder republicar quando conecta a relay novo.
      name: 'add_raw_event_to_posts',
      table: 'posts',
      column: 'raw_event',
      sql: `ALTER TABLE posts ADD COLUMN raw_event TEXT`,
    },
    {
      name: 'add_raw_event_to_spreads',
      table: 'spreads',
      column: 'raw_event',
      sql: `ALTER TABLE spreads ADD COLUMN raw_event TEXT`,
    },
    {
      name: 'add_raw_event_to_buries',
      table: 'buries',
      column: 'raw_event',
      sql: `ALTER TABLE buries ADD COLUMN raw_event TEXT`,
    },
    {
      // Fase 4 — geo do espalhamento (manifesto §28 — opt-in).
      // Coluna existe em schema.sql desde Fase 4 mas nenhuma migration
      // a adicionava em bancos pré-Fase-4. Devices antigos persistiam
      // SPREAD sem location → SpreadMap sempre vazio.
      // Bug identificado por Lily peer review 29-04. Idempotente via
      // tableHasColumn check no apply loop.
      name: 'add_location_to_spreads',
      table: 'spreads',
      column: 'location',
      sql: `ALTER TABLE spreads ADD COLUMN location TEXT`,
    },
    {
      // Track C.6.2 — content-warning em comments (manifesto §27, NIP-36
      // reuse). Bancos v8 (Track C.1) criaram comments sem essa coluna;
      // ALTER idempotente via tableHasColumn no apply loop.
      name: 'add_content_warning_to_comments',
      table: 'comments',
      column: 'content_warning',
      sql: `ALTER TABLE comments ADD COLUMN content_warning TEXT`,
    },
    {
      // Relay health (Barney 2026-05-15) — tracking de relays flaky pra
      // demotion adaptativa. Manifesto §20 (defesa local, sem signal global).
      name: 'add_consecutive_fails_to_relays_user',
      table: 'relays_user',
      column: 'consecutive_fails',
      sql: `ALTER TABLE relays_user ADD COLUMN consecutive_fails INTEGER NOT NULL DEFAULT 0`,
    },
    {
      name: 'add_demoted_until_to_relays_user',
      table: 'relays_user',
      column: 'demoted_until',
      sql: `ALTER TABLE relays_user ADD COLUMN demoted_until INTEGER NOT NULL DEFAULT 0`,
    },
    {
      name: 'add_last_err_at_to_relays_user',
      table: 'relays_user',
      column: 'last_err_at',
      sql: `ALTER TABLE relays_user ADD COLUMN last_err_at INTEGER`,
    },
    {
      // Fase A relay moderation 2026-05-17 — kind dual stack (9081 Drift
      // native + 1984 NIP-56 compat). Default 9081 preserva retro compat
      // pra rows existentes pré-migration.
      name: 'add_kind_to_reports',
      table: 'reports',
      column: 'kind',
      sql: `ALTER TABLE reports ADD COLUMN kind INTEGER NOT NULL DEFAULT 9081`,
    },
    {
      // Aba Contágio (revisão em par 2026-11-05): a experiência ruim com o
      // autor sai das denúncias do leitor. Guardar a tag `p` deixa a punição
      // valer mesmo quando o post denunciado sai do cache ou não veio no
      // sync de um aparelho novo. Linhas antigas: null (cai no JOIN com posts).
      name: 'add_target_pub_to_reports',
      table: 'reports',
      column: 'target_pub',
      sql: `ALTER TABLE reports ADD COLUMN target_pub TEXT`,
    },
    {
      // Satoshi devsec 2026-05-20 Gap B — Sybil edge-refresh defense.
      // Antes: temporalDecay usava updated_at (refresh-on-write) — Sybil
      // re-segue/re-drifta pra zerar age. Agora created_at IMUTÁVEL após
      // primeiro INSERT serve como age proxy real. Backfill conservativo
      // pra rows pré-migration: created_at = updated_at (pior caso aceito;
      // edge antigo continua "burlável" 1 vez até próximo refresh, depois
      // trava). Telemetria post-deploy valida.
      name: 'add_created_at_to_lens_edges',
      table: 'lens_edges',
      column: 'created_at',
      sql: `ALTER TABLE lens_edges ADD COLUMN created_at INTEGER`,
    },
    {
      // D1 (auditoria 2026-10-13) — o decay temporal nunca rodava.
      // `score_base` guarda o numerador (invariante no tempo) pra que o
      // divisor `(idade+2)^1.5` possa ser aplicado na leitura.
      //
      // Backfill: DEFAULT 0 deixa posts antigos no fim do feed até o
      // próximo recálculo. `recalcAllScores()` no boot popula todos de
      // uma vez — ver `bootstrap.ts`. Preferido a tentar derivar o
      // numerador do `score` gravado, que é justamente o valor
      // corrompido pelo bug.
      name: 'add_score_base_to_posts',
      table: 'posts',
      column: 'score_base',
      sql: `ALTER TABLE posts ADD COLUMN score_base REAL DEFAULT 0`,
    },
    {
      // Revisão 2026-12-10 (A3): a linha de `spreads` guarda o Drift mais
      // recente (ação líquida); a malha precisa da 1ª chegada de cada
      // pessoa. Linhas antigas ficam null e caem no valor da linha.
      name: 'add_first_at_to_spreads',
      table: 'spreads',
      column: 'first_at',
      sql: `ALTER TABLE spreads ADD COLUMN first_at INTEGER`,
    },
    {
      name: 'add_first_location_to_spreads',
      table: 'spreads',
      column: 'first_location',
      sql: `ALTER TABLE spreads ADD COLUMN first_location TEXT`,
    },
  ]

  let anyFailed = false

  for (const m of migrations) {
    // Check via PRAGMA — mais confiável que try/catch sobre mensagem
    // de erro (que varia entre versões do sqlite-wasm).
    let exists = false
    try {
      exists = tableHasColumn(m.table, m.column)
    } catch (err) {
      // Tabela não existe → schema base não foi aplicado; pula a
      // migração (será irrelevante, schema cuida).
      log(`migração ${m.name}: tabela ${m.table} ainda não existe (skip)`)
      continue
    }

    if (exists) {
      log(`migração ${m.name} já estava aplicada (skip)`)
      continue
    }

    try {
      db.exec(m.sql)
      log(`migração aplicada: ${m.name}`)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      log(`migração ${m.name} FALHOU: ${msg}`)
      anyFailed = true
    }
  }

  // Backfill: lens_edges.created_at = updated_at pra rows pré-Gap-B.
  // Idempotente — UPDATE só toca rows com created_at IS NULL.
  // Conservative pessimista: edge "antigo" assume age desde último update
  // (não desde origem real). Aceitável — 1 vez só; degrada graciosamente.
  try {
    db.exec(`UPDATE lens_edges SET created_at = updated_at WHERE created_at IS NULL`)
    log('backfill lens_edges.created_at concluído (ou no-op)')
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    log(`backfill lens_edges.created_at FALHOU (continuando — defesa em camada via COALESCE): ${msg}`)
  }

  // Migração de dados: copia identity (singular, Fase 1-4) pra
  // identities (plural, Fase 5+) se a nova tabela está vazia. NÃO
  // remove identity — fica como single-source pra `identity.ts` legado
  // até multi-identity completo. Idempotente: roda só quando identities
  // está vazio.
  try {
    db.exec(`
      INSERT OR IGNORE INTO identities (npub, label, nsec_encrypted, created_at, imported)
      SELECT npub, NULL, nsec_encrypted, created_at, 0 FROM identity
      WHERE NOT EXISTS (SELECT 1 FROM identities LIMIT 1)
    `)
    log('migração identity → identities concluída (ou já feita)')
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    log(`migração identity→identities FALHOU (continuando): ${msg}`)
  }

  // schema_v: marker semântico (não estrutural).
  //
  //   v6 (Abril 2026): posts.id deixou de ser UUID local e passou a
  //   ser `event.id` hex 64 (NIP-01). Bancos pré-v6 têm posts com id
  //   em formato UUID que SPREAD/BURY/REPORT não conseguem referenciar
  //   por `e` tag (rejeitado por nostr-tools). Solução: rebuild do
  //   domínio uma vez. Identidades, prefs e relays preservados;
  //   posts/spreads/etc voltam pelo subscribe.
  //
  // Idempotente via marker em user_prefs. A migração de coluna acima
  // já roda; esta cuida da semântica do conteúdo das colunas.
  try {
    const rows = db.exec({
      sql: `SELECT value FROM user_prefs WHERE key = 'schema_v'`,
      returnValue: 'resultRows',
      rowMode: 'object',
    }) as Array<{ value: string }>
    const current = rows.length > 0 ? parseInt(rows[0]!.value, 10) || 0 : 0

    if (current < 6) {
      if (domainIsEmpty()) {
        // Primeiro acesso: o schema acabou de ser criado, não há post com id
        // UUID para converter. Reconstruir aqui só dobrava o tempo do boot.
        log(`schema_v=${current} < 6 num banco sem posts nem votos — nada a converter`)
      } else {
        log(`schema_v=${current} < 6 — rebuild de domínio (posts.id UUID → event.id hex)`)
        rebuildDomainSchema(schema)
      }
    }

    // schema_v=7 (Fase 6.2): peers_known para Peer Registry WebRTC.
    // CREATE TABLE IF NOT EXISTS — não-destrutivo, idempotente.
    // Manifesto §20 (anti-eclipse via path diversity).
    if (current < 7) {
      log(`schema_v=${current} < 7 — criando peers_known (Fase 6.2)`)
      try {
        db.exec(`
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
        `)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        log(`migração peers_known FALHOU (continuando): ${msg}`)
      }
    }

    // schema_v=8 (Track C.1): comments para threads NIP-22 (kind 1111).
    // CREATE TABLE IF NOT EXISTS — não-destrutivo, idempotente. SEM FK
    // pra posts(id) por design (manifesto §16 race comment-antes-do-post).
    if (current < 8) {
      log(`schema_v=${current} < 8 — criando comments (Track C.1)`)
      try {
        db.exec(`
          CREATE TABLE IF NOT EXISTS comments (
            id              TEXT PRIMARY KEY,
            post_id         TEXT NOT NULL,
            reply_to        TEXT NOT NULL,
            author_pub      TEXT NOT NULL,
            content         TEXT NOT NULL,
            created_at      INTEGER NOT NULL,
            raw_event       TEXT NOT NULL,
            score           REAL DEFAULT 0
          );
          CREATE INDEX IF NOT EXISTS idx_comments_post  ON comments(post_id, created_at);
          CREATE INDEX IF NOT EXISTS idx_comments_reply ON comments(reply_to);
        `)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        log(`migração comments FALHOU (continuando): ${msg}`)
      }
    }

    // schema_v=9 (Track C.6.2): content_warning em comments. ALTER
    // idempotente roda no apply loop acima; aqui só bumpa o marker.
    // Sem rebuild de domínio — coluna nullable, dados antigos seguem.

    // schema_v=10 (Round Comments Nav Redesign Phase A — RFC
    // `2026-05-rfc-comments-navigation-redesign`): introduz pref
    // `thread_view_mode` ('list' | 'cards') em user_prefs (key/value).
    // Sem DDL — user_prefs é key/value; o row é criado on-demand pelo
    // primeiro `setPref('thread_view_mode', …)`. Default 'list' aplicado
    // por `prefs.ts:applyRow` (chave ausente → DEFAULT_USER_PREFS).
    // Marker semântico só pra facilitar telemetria de migração futura.

    // schema_v=11 (Trust Lens Phase 1 scaffolding 2026-05-17):
    // Cria lens_edges, lens_walks_cache, lens_filter_rules. Schema.sql
    // tem CREATE TABLE IF NOT EXISTS no apply loop acima — aqui só
    // bumpa marker. Plano: Docs/plans/trust-lens-phase1-plan.md.
    // lens_edges e lens_walks_cache são DOMAIN (deriváveis); lens_filter_rules
    // é user-state (preserva no rebuild).

    db.exec({
      sql: `INSERT INTO user_prefs (key, value) VALUES ('schema_v', '11')
            ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    log(`migração schema_v=11 FALHOU (continuando): ${msg}`)
  }

  // Auto-recuperação: se alguma migração falhou, rebuild do schema de
  // domínio. Boot continua, app funciona; user perde só o cache local
  // (re-sincroniza dos relays). NÃO aborta boot — manifesto §3
  // (dispositivo descartável, identidade não).
  if (anyFailed) {
    log('migração falhou — auto-rebuild do schema de domínio')
    try {
      rebuildDomainSchema(schema)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      log(`auto-rebuild FALHOU: ${msg}`)
      // Mesmo aqui não aborta — código defensivo nos persists pode dar
      // alguma fluência. Boot terminado, banner de recuperação manual
      // aparece na UI via verifySchema (próximo).
    }
  }
}

/** Init em andamento: as outras mensagens esperam por ele (durante as
 *  esperas do init o banco já está aberto, mas o schema ainda não). */
let initRunning: Promise<unknown> | null = null

self.onmessage = async (e: MessageEvent<InMessage>) => {
  const { id, type } = e.data
  try {
    if (type === 'init') {
      // V10.11 — schema importado direto no worker; payload não traz mais.
      const running = init(schema)
      initRunning = running
      try {
        const result = await running
        reply({ id, ok: true, result })
      } finally {
        initRunning = null
      }
      return
    }

    if (initRunning) await initRunning.catch(() => undefined)
    if (!db) throw new Error('DB not initialized')

    if (type === 'rebuild') {
      // Recuperação manual disparada pela UI (Settings →
      // "redefinir cache local"). Drop + recreate dos domain tables;
      // identity + user_prefs intactos. Schema vem do import top-level.
      rebuildDomainSchema(schema)
      reply({ id, ok: true })
      return
    }

    if (type === 'batch') {
      // N writes (INSERT/UPDATE) numa ÚNICA transação + 1 roundtrip. Usado
      // pelo dev-seed pra colapsar ~5500 postMessages (2 por evento × ~2730)
      // em ~dezenas. As mesmas statements que `persist*` rodariam — só
      // agrupadas (invariante #1 preservado: writes vêm de onNostrEvent →
      // persist → buffer → batch). Transação garante atomicidade + é MUITO
      // mais rápida que N execs avulsos (1 fsync no fim, não N).
      const ops = e.data.ops ?? []
      db.exec({ sql: 'BEGIN' })
      try {
        for (const op of ops) {
          db.exec({ sql: op.sql, bind: (op.params ?? []) as BindingSpec })
        }
        db.exec({ sql: 'COMMIT' })
      } catch (err) {
        try {
          db.exec({ sql: 'ROLLBACK' })
        } catch {
          // ignore — transação já abortada
        }
        throw err
      }
      reply({ id, ok: true })
      return
    }

    // exec/run/get exigem sql; valida cedo pra dar erro claro e
    // permitir TS narrowing.
    const sql = e.data.sql
    if (!sql) throw new Error(`${type}: missing sql`)
    const bind = (e.data.params ?? []) as BindingSpec

    if (type === 'exec') {
      const result = db.exec({
        sql,
        bind,
        returnValue: 'resultRows',
        rowMode: 'object',
      })
      reply({ id, ok: true, result })
      return
    }

    if (type === 'run') {
      db.exec({ sql, bind })
      reply({ id, ok: true })
      return
    }

    if (type === 'get') {
      const rows = db.exec({
        sql,
        bind,
        returnValue: 'resultRows',
        rowMode: 'object',
      })
      reply({ id, ok: true, result: rows[0] ?? null })
      return
    }

    throw new Error(`unknown message type: ${type}`)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    log(`ERRO em ${type}: ${message}`)
    reply({ id, ok: false, error: message })
  }
}

// Erros não capturados (ex: import do WASM falha) também ficam visíveis
self.addEventListener('unhandledrejection', (e: PromiseRejectionEvent) => {
  log(`unhandledrejection: ${String(e.reason)}`)
})
