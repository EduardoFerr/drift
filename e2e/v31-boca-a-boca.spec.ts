/**
 * BOCA A BOCA (v3.1) — como um post chega a outras pessoas, com PROVA e
 * CONTRAPROVA, em contas, cidades e posts diferentes.
 *
 * Regra (src/lib/contagion.ts; Docs/algoritmos.md §9): um post chega ao
 * leitor quando contatos dele deram Drift nas últimas 48 h e a soma dos
 * vínculos chega a 0,8. Vínculo: só seguir = 0,5; conquistado = 0,8 (segue
 * E o leitor já deu Drift em post da pessoa). Fracos somam no máximo 0,5.
 * Sink de contato vacina (subtrai) por 96 h. Vale a ação mais recente por
 * pessoa (Sink ganha empate). "Não trazer mais por X" desliga o Drift de X.
 *
 * Como o spec prova sem se auto-confirmar:
 *   - TELA: a aba "Boca a boca" do leitor, percorrida card a card (o texto
 *     do post na tela) e a etiqueta "Chegou por X" do card;
 *   - ORÁCULO: reimplementação independente da regra, em SQL cru sobre
 *     `window.__driftDb` + aritmética em décimos AQUI. Não importa
 *     `src/lib/contagion.ts` nem `contagion-data.ts`: as constantes estão
 *     escritas abaixo (ORACULO), então mudar a regra no app sem mudar o spec
 *     quebra o teste (contraprova das regras no relatório);
 *   - EXPECTATIVA do cenário: cada passo diz se o post deve ou não chegar.
 *   Os três têm de concordar.
 *
 * Contas (seed, src/lib/dev-seed/fixtures.ts), cada uma numa cidade:
 *   Alice Brasília · Bob sem local · Carol São Paulo · Dave Rio de Janeiro ·
 *   Erin Lisboa · Frank Berlin · Grace Tokyo · Heidi New York.
 * Eventos novos são assinados com as chaves do seed (fixtures do repo) e
 * entram pelo pipeline real (`onNostrEvent`), como se viessem do relay. O
 * Drift do meio da cadeia (cenário 3) é dado pela INTERFACE (botão Drift):
 * o evento que o app assinou é o que segue para o próximo leitor.
 *
 * Modo fechado: `?dev-seed=lite` liga a publicação hermética (nada vai a
 * relay) e o spec ainda fecha todo WebSocket que não seja o HMR local e
 * anota qualquer pedido HTTP para fora de localhost (tem de ser zero).
 *
 * Duas portas (e2e/v31-boca-a-boca.playwright.config.ts): 5196 com
 * VITE_DRIFT_TIME_SCALE=168 (48 h do app ≈ 17 min 8 s reais) e 5197 sem a
 * variável (tempo real). Os cenários 1–6 rodam na 5196; o 7 compara as duas.
 */

import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { finalizeEvent, generateSecretKey } from 'nostr-tools/pure'
import { hexToBytes } from '@noble/hashes/utils.js'

// ─── Portas e escala ─────────────────────────────────────────────────

const PORTA_ACELERADA = 5196
const PORTA_REAL = 5197
const ESCALA: Record<number, number> = { [PORTA_ACELERADA]: 168, [PORTA_REAL]: 1 }

const HORA = 3600
const MIN = 60

/**
 * Oráculo: a regra escrita de novo, em décimos, a partir do texto do
 * manifesto/algoritmos (não do código). Janelas em tempo do APP; o
 * oráculo divide pela escala da porta.
 */
const ORACULO = {
  LIMIAR: 8, // 0,8
  TETO_FRACOS: 5, // 0,5
  SO_SEGUE: 5, // 0,5
  CONQUISTADO: 8, // 0,8
  PUNICAO: 5, // −0,5 por experiência ruim
  QUARENTENA: 10, // 1,0
  PESO_DIRETO: 10,
  JANELA_DRIFT_H: 48,
  JANELA_DIRETO_H: 72,
  JANELA_DENUNCIA_H: 14 * 24,
  IDADE_MAX_POST_H: 96, // também a validade do Sink
} as const

type Nome = 'alice' | 'bob' | 'carol' | 'dave' | 'erin' | 'frank' | 'grace' | 'heidi'

const NOMES: Nome[] = ['alice', 'bob', 'carol', 'dave', 'erin', 'frank', 'grace', 'heidi']

interface Conta {
  sk: Uint8Array
  pub: string
  geo: { lat: number; lng: number; city: string; country: string } | null
}

/**
 * Contas do seed, lidas do PRÓPRIO app servido pelo vite (beforeAll).
 * Importar `src/lib/dev-seed/fixtures.ts` aqui no Node não dá mais: ele
 * puxa `config/constants.ts` → `config/time-scale.ts`, que lê
 * `import.meta.env.DEV` — indefinido fora do vite (ver relatório).
 */
const SEED = new Map<Nome, Conta>()
const nomeDe = new Map<string, Nome>()

function pessoa(n: Nome): Conta {
  const p = SEED.get(n)
  if (!p) throw new Error(`conta ${n} ausente do seed`)
  return p
}
const pub = (n: Nome) => pessoa(n).pub
const cidade = (n: Nome) => pessoa(n).geo?.city ?? 'sem local'
const rotuloConta = (n: Nome) => `${n[0]!.toUpperCase()}${n.slice(1)} (${cidade(n)})`

test.beforeAll(async ({ browser }) => {
  const context = await browser.newContext({ baseURL: `http://localhost:${PORTA_ACELERADA}` })
  await context.routeWebSocket((url) => !/^wss?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url.href), (ws) => {
    SEGURANCA.wsBloqueados.push(ws.url())
    void ws.close()
  })
  await context.route((url) => !/^(localhost|127\.0\.0\.1)$/.test(url.hostname), (route) => {
    SEGURANCA.httpExterno.push(`${route.request().method()} ${route.request().url()}`)
    void route.abort('blockedbyclient')
  })
  const page = await context.newPage()
  await page.goto('/?dev-seed=lite&as=alice')
  await page.getByText('dados de teste', { exact: true }).waitFor({ state: 'visible' })
  const contas = await page.evaluate(async (nomes) => {
    const f = await import('/src/lib/dev-seed/fixtures.ts')
    const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
    return nomes.map((n) => {
      const id = f.NAMED_BY_NAME[n]!
      return { n, sk: hex(id.sk), pub: id.pub as string, geo: id.geo as Conta['geo'] }
    })
  }, NOMES)
  for (const c of contas) {
    SEED.set(c.n as Nome, { sk: hexToBytes(c.sk), pub: c.pub, geo: c.geo })
    nomeDe.set(c.pub, c.n as Nome)
  }
  await context.close()
})

// ─── Tabela do relatório ─────────────────────────────────────────────

interface Linha {
  cenario: string
  passo: 'prova' | 'contraprova'
  conta: string
  cidade: string
  post: string
  esperado: string
  tela: string
  oraculo: string
}
const RELATORIO: Linha[] = []
const SEGURANCA = { wsBloqueados: [] as string[], httpExterno: [] as string[], sessoes: 0, hermetico: [] as boolean[] }

test.afterAll(() => {
  // Saída lida pelo relatório (stdout do Playwright).
  console.log('\n=== BOCA A BOCA — tabela ===')
  for (const l of RELATORIO) {
    console.log(`| ${l.cenario} | ${l.passo} | ${l.conta} | ${l.cidade} | ${l.post} | esperado: ${l.esperado} | tela: ${l.tela} | oráculo: ${l.oraculo} |`)
  }
  console.log(`=== segurança: sessões=${SEGURANCA.sessoes} ws_bloqueados=${SEGURANCA.wsBloqueados.length} http_externo_barrado=${SEGURANCA.httpExterno.length} hermético=${SEGURANCA.hermetico.every(Boolean)} ===`)
  for (const x of new Set(SEGURANCA.httpExterno)) console.log(`  barrado: ${x}`)
})

// ─── Sessão (boot em modo fechado) ───────────────────────────────────

interface Sessao {
  nome: Nome
  porta: number
  escala: number
  context: BrowserContext
  page: Page
}

async function abrir(browser: Browser, nome: Nome, porta = PORTA_ACELERADA): Promise<Sessao> {
  const geo = pessoa(nome).geo
  const context = await browser.newContext({
    baseURL: `http://localhost:${porta}`,
    // a cidade da conta vira a localização do navegador: o Drift dado
    // pela interface sai com o lugar de quem deu (opt-in ligado abaixo)
    ...(geo ? { geolocation: { latitude: geo.lat, longitude: geo.lng }, permissions: ['geolocation'] } : {}),
  })
  // Cinto de segurança: nenhum WebSocket para fora (relay); só o HMR local.
  await context.routeWebSocket(
    (url) => !/^wss?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url.href),
    (ws) => {
      SEGURANCA.wsBloqueados.push(ws.url())
      void ws.close()
    },
  )
  // …e nenhum HTTP para fora: bloqueado ANTES de sair e anotado. Achado
  // desta rodada: abrir Perfil › Ajustes no modo fechado ainda pede
  // (GET, sem evento) o documento NIP-11 de relays públicos.
  await context.route(
    (url) => /^https?:/.test(url.protocol) && !/^(localhost|127\.0\.0\.1)$/.test(url.hostname),
    (route) => {
      const r = route.request()
      SEGURANCA.httpExterno.push(`${r.method()} ${r.url()} accept=${r.headers()['accept'] ?? ''}`)
      void route.abort('blockedbyclient')
    },
  )
  const page = await context.newPage()
  await page.goto(`/?dev-seed=lite&as=${nome}`)
  await page.getByText('dados de teste', { exact: true }).waitFor({ state: 'visible' })
  await page.waitForFunction(
    () => (window as unknown as { __driftSeedMeta?: { drained?: boolean } }).__driftSeedMeta?.drained === true,
    undefined,
    { timeout: 60_000 },
  )
  await page.waitForTimeout(300)
  await page.getByRole('dialog').getByRole('button', { name: 'Pular', exact: true }).click({ timeout: 5_000 }).catch(() => {})
  const info = await page.evaluate(async (comGeo) => {
    const ts = await import('/src/config/time-scale.ts')
    const n = await import('/src/lib/nostr.ts')
    if (comGeo) {
      const p = await import('/src/lib/prefs.ts')
      await p.setPref('location_granularity', 'city')
    }
    return { escala: ts.TIME_SCALE as number, hermetico: n.isHermeticPublish() as boolean }
  }, !!geo)
  expect(info.escala, `escala ativa na porta ${porta}`).toBe(ESCALA[porta])
  expect(info.hermetico, 'modo fechado: publicação hermética ligada').toBe(true)
  SEGURANCA.sessoes++
  SEGURANCA.hermetico.push(info.hermetico)
  // nome de exibição "Nome (cidade)" para as 8 contas (kind 0 assinado
  // com a chave de cada uma): a etiqueta "Chegou por" fica legível
  await ingerir(page, NOMES.map((n) => finalizeEvent(
    { kind: 0, created_at: agora() - HORA, tags: [], content: JSON.stringify({ name: rotuloConta(n), display_name: rotuloConta(n) }) },
    pessoa(n).sk,
  )))
  return { nome, porta, escala: info.escala, context, page }
}

async function fechar(s: Sessao): Promise<void> {
  // nada saiu: nenhum evento na fila de reenvio foi enviado a relay e
  // nenhum pedido para fora de localhost
  // pedidos para fora foram barrados no navegador; nenhum podia levar evento
  expect(SEGURANCA.httpExterno.filter((x) => !x.startsWith('GET ')), 'HTTP para fora com corpo (POST etc.)').toEqual([])
  // modo fechado: nem o NIP-11 pode sair para relay (corrigido em hermetic.ts)
  expect(
    SEGURANCA.httpExterno.filter((x) => /nostr\+json|relay\.damus\.io|nos\.lol|relay\.primal\.net/.test(x)),
    'pedido HTTP a relay no modo fechado',
  ).toEqual([])
  expect(SEGURANCA.wsBloqueados, 'tentativa de WebSocket para relay').toEqual([])
  await s.context.close()
}

// ─── Eventos assinados com as chaves do seed ─────────────────────────

type Evento = ReturnType<typeof finalizeEvent>
const agora = () => Math.floor(Date.now() / 1000)
let seq = 0

function tagLocal(n: Nome): string[][] {
  const g = pessoa(n).geo
  return g ? [['location', String(g.lat), String(g.lng), g.city, g.country]] : []
}

type Tipo = 'texto' | 'imagem' | 'sensivel' | 'spoiler'

interface PostE2E {
  ev: Evento
  id: string
  texto: string
  autor: Nome
  tipo: Tipo
  rotulo: string
}

function post(autor: Nome, tipo: Tipo, rotulo: string, createdAt = agora() - 5 * MIN): PostE2E {
  const texto = `boca a boca ${rotulo} ${tipo} ${createdAt}-${++seq}`
  const comImagem = tipo === 'imagem'
  const sub = {
    id: `bab-${seq}`,
    type: comImagem ? 'text+image' : 'text',
    text: texto,
    imageUrl: comImagem ? `/dev-seed-media/seed-${(seq % 3) + 1}.jpg` : null,
    order: 0,
    layout: comImagem ? 'landscape' : 'text',
  }
  const tags = [['drift-version', '1'], ['client', 'drift-official'], ...tagLocal(autor)]
  if (tipo === 'sensivel') tags.push(['content-warning', 'nsfw'])
  if (tipo === 'spoiler') tags.push(['content-warning', 'spoiler'])
  const ev = finalizeEvent({ kind: 9078, created_at: createdAt, tags, content: JSON.stringify({ subposts: [sub] }) }, pessoa(autor).sk)
  return { ev, id: ev.id, texto, autor, tipo, rotulo: `${rotulo} (${tipo}, de ${autor}/${cidade(autor)})` }
}

const drift = (quem: Nome, p: PostE2E, at: number): Evento =>
  finalizeEvent({ kind: 9079, created_at: at, tags: [['e', p.id], ['p', pub(p.autor)], ...tagLocal(quem)], content: '' }, pessoa(quem).sk)

const sink = (quem: Nome, p: PostE2E, at: number): Evento =>
  finalizeEvent({ kind: 9080, created_at: at, tags: [['e', p.id]], content: '' }, pessoa(quem).sk)

/** Lista de quem o leitor segue (kind 3, substitui a do seed). */
function segue(leitor: Nome, quem: Nome[]): Evento {
  return finalizeEvent({ kind: 3, created_at: agora(), tags: quem.map((n) => ['p', pub(n)]), content: '' }, pessoa(leitor).sk)
}

/**
 * Vínculo conquistado: o leitor deu Drift, há 5 dias, num post antigo de
 * `alvo` (velho demais para entrar na aba por qualquer caminho).
 */
function conquista(leitor: Nome, alvo: Nome): Evento[] {
  const antigo = post(alvo, 'texto', `vínculo-${leitor}-${alvo}`, agora() - 5 * 24 * HORA)
  return [antigo.ev, drift(leitor, antigo, antigo.ev.created_at + 60)]
}

async function ingerir(page: Page, evs: Evento[]): Promise<void> {
  await page.evaluate(async (evs) => {
    const e = await import('/src/lib/events.ts')
    const f = await import('/src/lib/follows.ts')
    for (const ev of evs) {
      if (ev.kind === 3) await f.applyContactList(ev)
      else await e.onNostrEvent(ev)
    }
    await new Promise((r) => setTimeout(r, 300))
    await e.recalcAllScores()
  }, evs)
}

// ─── SQL e oráculo independente ──────────────────────────────────────

async function sql<R>(page: Page, query: string, params: unknown[] = []): Promise<R[]> {
  return page.evaluate(
    async ({ query, params }) => {
      const w = window as unknown as { __driftDb?: { exec: (s: string, p?: unknown[]) => Promise<unknown[]> } }
      if (!w.__driftDb) throw new Error('window.__driftDb ausente — dev-seed não ativo?')
      return w.__driftDb.exec(query, params)
    },
    { query, params },
  ) as Promise<R[]>
}

interface Veredito {
  chega: boolean
  via: string[]
}

/**
 * O oráculo: lê linhas cruas (follows, spreads, buries, reports, listas
 * locais) e aplica a regra com as constantes de ORACULO. Nada do app
 * além do banco.
 */
async function oraculo(s: Sessao, postId: string): Promise<Veredito> {
  const page = s.page
  const eu = pub(s.nome)
  const now = agora()
  const j = (h: number) => (h * HORA) / s.escala
  const bloqueados = new Set((await sql<{ n: string }>(page, `SELECT npub AS n FROM blocked`)).map((r) => r.n))
  const segue = new Set(
    (await sql<{ p: string }>(page, `SELECT following_pub AS p FROM follows WHERE follower_pub = ?`, [eu]))
      .map((r) => r.p)
      .filter((p) => p !== eu && !bloqueados.has(p)),
  )
  // conquistado: Drift líquido do leitor em post da pessoa (Sink do leitor no mesmo post, igual ou depois, desfaz)
  const meusDrifts = await sql<{ a: string; t: number; pid: string }>(
    page,
    `SELECT p.author_pub AS a, s.created_at AS t, s.post_id AS pid FROM spreads s JOIN posts p ON p.id = s.post_id WHERE s.spreader_pub = ?`,
    [eu],
  )
  const meusSinks = await sql<{ pid: string; t: number }>(page, `SELECT post_id AS pid, created_at AS t FROM buries WHERE burier_pub = ?`, [eu])
  const conquistou = new Set<string>()
  for (const d of meusDrifts) if (!meusSinks.some((b) => b.pid === d.pid && b.t >= d.t)) conquistou.add(d.a)
  // experiências ruins: denúncias do leitor (autor) + registro local
  const ruins = new Map<string, Set<string>>()
  const marca = (p: string | null, pid: string) => {
    if (!p) return
    if (!ruins.has(p)) ruins.set(p, new Set())
    ruins.get(p)!.add(pid)
  }
  for (const r of await sql<{ a: string | null; pid: string }>(
    page,
    `SELECT COALESCE(p.author_pub, r.target_pub) AS a, r.post_id AS pid FROM reports r LEFT JOIN posts p ON p.id = r.post_id WHERE r.reporter_pub = ?`,
    [eu],
  )) marca(r.a, r.pid)
  for (const r of await sql<{ a: string; pid: string }>(page, `SELECT subject_pub AS a, post_id AS pid FROM contagion_bad_experiences WHERE viewer_pub = ?`, [eu])) marca(r.a, r.pid)
  const cortados = new Set((await sql<{ p: string }>(page, `SELECT subject_pub AS p FROM contagion_no_bring WHERE viewer_pub = ?`, [eu])).map((r) => r.p))

  const vinculo = (p: string): number => {
    if (!segue.has(p)) return 0
    const base = conquistou.has(p) ? ORACULO.CONQUISTADO : ORACULO.SO_SEGUE
    return Math.max(0, base - ORACULO.PUNICAO * (ruins.get(p)?.size ?? 0))
  }

  const [p] = await sql<{ a: string; t: number; score: number }>(page, `SELECT author_pub AS a, created_at AS t, score FROM posts WHERE id = ?`, [postId])
  if (!p || p.a === eu || p.score <= -999) return { chega: false, via: [] }
  const idade = now - p.t

  // ação mais recente de cada pessoa (Sink vence empate)
  const ultima = new Map<string, { tipo: 'drift' | 'sink'; t: number }>()
  const acoes = [
    ...(await sql<{ q: string; t: number }>(page, `SELECT spreader_pub AS q, created_at AS t FROM spreads WHERE post_id = ?`, [postId])).map((r) => ({ ...r, tipo: 'drift' as const })),
    ...(await sql<{ q: string; t: number }>(page, `SELECT burier_pub AS q, created_at AS t FROM buries WHERE post_id = ?`, [postId])).map((r) => ({ ...r, tipo: 'sink' as const })),
  ]
  for (const a of acoes) {
    const prev = ultima.get(a.q)
    if (!prev || a.t > prev.t || (a.t === prev.t && a.tipo === 'sink')) ultima.set(a.q, { tipo: a.tipo, t: a.t })
  }
  let fortes = 0
  let fracos = 0
  let vacForte = 0
  let vacFraco = 0
  const quem: { p: string; v: number }[] = []
  for (const [q, a] of ultima) {
    if (q === eu || q === p.a) continue
    const v = vinculo(q)
    if (v <= 0) continue
    if (a.tipo === 'sink') {
      if (now - a.t > j(ORACULO.IDADE_MAX_POST_H)) continue
      if (v > ORACULO.SO_SEGUE && !cortados.has(q)) vacForte += v
      else vacFraco += v
      continue
    }
    if (now - a.t > j(ORACULO.JANELA_DRIFT_H) || cortados.has(q)) continue
    if (v > ORACULO.SO_SEGUE) fortes += v
    else fracos += v
    quem.push({ p: q, v })
  }
  let quar = 0
  let quarFraco = 0
  for (const r of await sql<{ q: string; t: number }>(page, `SELECT reporter_pub AS q, created_at AS t FROM reports WHERE post_id = ?`, [postId])) {
    if (r.q === eu || now - r.t > j(ORACULO.JANELA_DENUNCIA_H)) continue
    const v = vinculo(r.q)
    if (v <= 0) continue
    if (v > ORACULO.SO_SEGUE && !cortados.has(r.q)) quar += v
    else quarFraco += v
  }
  const direto = idade <= j(ORACULO.JANELA_DIRETO_H) && vinculo(p.a) > 0
  const pontos = fortes + Math.min(fracos, ORACULO.TETO_FRACOS)
  const vacina = vacForte + Math.min(vacFraco, ORACULO.TETO_FRACOS)
  const liquido = (direto ? ORACULO.PESO_DIRETO : 0) + pontos - vacina
  const novo = idade <= j(ORACULO.IDADE_MAX_POST_H)
  const chega = quar + Math.min(quarFraco, ORACULO.TETO_FRACOS) < ORACULO.QUARENTENA && liquido > 0 && (direto || (novo && pontos >= ORACULO.LIMIAR))
  if (direto || quem.length === 0) return { chega, via: [] }
  const max = Math.max(...quem.map((x) => x.v))
  return { chega, via: quem.filter((x) => x.v === max).map((x) => x.p).sort() }
}

// ─── Tela ────────────────────────────────────────────────────────────

const TAB_ID: Record<string, string> = { Global: 'global', 'Boca a boca': 'contagio' }

async function abrirAba(page: Page, label: 'Global' | 'Boca a boca'): Promise<void> {
  const tab = page.getByRole('tab', { name: label })
  await tab.click()
  await expect(tab).toHaveAttribute('aria-selected', 'true')
  await expect
    .poll(() => page.evaluate(async () => {
      const f = await import('/src/lib/feed.ts')
      const s = f.useFeedStore.getState()
      return s.loaded ? s.tab : null
    }), { timeout: 15_000 })
    .toBe(TAB_ID[label])
}

/** Relê a aba (Global → Boca a boca): recalcula com o relógio de agora. */
async function relerAba(page: Page): Promise<void> {
  await abrirAba(page, 'Global')
  await abrirAba(page, 'Boca a boca')
  // a aba guarda a posição: volta ao topo (toque na aba ativa) até o card
  // na tela ser o primeiro da lista
  for (let i = 0; i < 6; i++) {
    const primeiro = await page.evaluate(async () => (await import('/src/lib/feed.ts')).useFeedStore.getState().posts[0]?.id ?? null)
    if (primeiro === null) return
    const ok = await expect.poll(() => cardNaTela(page), { timeout: 2_000 }).toBe(primeiro).then(() => true, () => false)
    if (ok) return
    await page.locator('[role="tab"][aria-selected="true"]').click()
    await page.waitForTimeout(600)
  }
  throw new Error('a aba não voltou ao topo')
}

/** Post do card na tela, pelo texto exato (espera sobrar um card só). */
async function cardNaTela(page: Page): Promise<string | null> {
  for (let i = 0; i < 40; i++) {
    const ids = await page.evaluate(async () => {
      const f = await import('/src/lib/feed.ts')
      const linhas = new Set(document.body.innerText.split('\n').map((s) => s.trim()))
      return f.useFeedStore.getState().posts
        .filter((p: { subposts: { text?: string }[] }) => { const t = p.subposts[0]?.text; return !!t && linhas.has(t) })
        .map((p: { id: string }) => p.id)
    })
    if (ids.length <= 1) return ids[0] ?? null
    await page.waitForTimeout(100)
  }
  throw new Error('dois cards na tela por mais de 4 s')
}

async function proximo(page: Page): Promise<boolean> {
  const antes = await cardNaTela(page)
  for (let t = 0; t < 3; t++) {
    await page.locator('body').click({ position: { x: 5, y: 5 } })
    await page.keyboard.press('ArrowUp')
    const mudou = await expect.poll(() => cardNaTela(page), { timeout: 2_000 }).not.toBe(antes).then(() => true, () => false)
    if (mudou) return true
  }
  return false
}

/**
 * Percorre a aba inteira na TELA (do topo ao fim, seta ↑) e devolve os
 * posts que apareceram. É a visão do leitor, não a store.
 */
async function percorrerAba(page: Page): Promise<string[]> {
  await relerAba(page)
  const vistos: string[] = []
  for (let i = 0; i < 60; i++) {
    const id = await cardNaTela(page)
    if (id === null || vistos.includes(id)) break
    vistos.push(id)
    if (!(await proximo(page))) break
  }
  return vistos
}

/** Vai do topo até o card `postId` (ele precisa estar na aba). */
async function irAoCard(page: Page, postId: string): Promise<void> {
  await relerAba(page)
  for (let i = 0; i < 60; i++) {
    if ((await cardNaTela(page)) === postId) return
    if (!(await proximo(page))) break
  }
  throw new Error(`card ${postId.slice(0, 8)} não apareceu na tela`)
}

async function nomeExibido(page: Page, p: string): Promise<string> {
  const [m] = await sql<Record<string, string | null>>(page, `SELECT * FROM users_metadata WHERE npub = ?`, [p])
  const n = (m?.display_name ?? '').trim() || (m?.name ?? '').trim()
  return n || `anon…${p.slice(-6)}`
}

/** Texto da etiqueta "Chegou por" do card na tela ('' se não há). */
async function etiqueta(page: Page): Promise<string> {
  const chip = page.getByTestId('contagion-via')
  if ((await chip.count()) === 0) return ''
  return ((await chip.first().locator('.sr-only').textContent()) ?? '').trim()
}

/** "N espalharam" do card na tela (null se o card não mostra alcance). */
async function espalharamNaTela(page: Page): Promise<number | null> {
  const pill = page.getByTestId('reach-pill').first()
  if ((await pill.count()) === 0) return null
  const label = (await pill.getAttribute('aria-label')) ?? (await pill.textContent()) ?? ''
  const m = /(\d+)\s+espalh/.exec(label)
  return m ? Number(m[1]) : null
}

/**
 * Oráculo do "N espalharam": pessoas distintas (sem o autor) cujo Drift
 * vale — peso ≥ 4 e antiguidade (peso − engajamento) ≥ 2 semanas —, fora
 * bloqueados e quem deu Sink depois. SQL cru, sem post-reach.ts.
 */
async function espalharamOraculo(page: Page, postId: string): Promise<number> {
  const [r] = await sql<{ n: number }>(
    page,
    `SELECT COUNT(DISTINCT s.spreader_pub) AS n FROM spreads s JOIN posts p ON p.id = s.post_id
      JOIN users u ON u.npub = s.spreader_pub
     WHERE s.post_id = ? AND s.spreader_pub != p.author_pub
       AND u.weight >= 4 AND u.weight - u.engagement >= 2 - 1e-9
       AND s.spreader_pub NOT IN (SELECT npub FROM blocked)
       AND NOT EXISTS (SELECT 1 FROM buries b WHERE b.post_id = s.post_id AND b.burier_pub = s.spreader_pub AND b.created_at >= s.created_at)`,
    [postId],
  )
  return Number(r?.n ?? 0)
}

/**
 * O coração do spec: confere UM post para UM leitor em três fontes —
 * expectativa do cenário, oráculo e TELA (aba percorrida + etiqueta) — e
 * anota a linha do relatório.
 */
async function conferir(
  s: Sessao,
  p: PostE2E,
  cenario: string,
  passo: 'prova' | 'contraprova',
  esperado: { chega: boolean; via?: Nome[] },
): Promise<void> {
  const o = await oraculo(s, p.id)
  const vistos = await percorrerAba(s.page)
  const naTela = vistos.includes(p.id)
  let tela = naTela ? 'chegou' : 'não chegou'
  if (naTela) {
    await irAoCard(s.page, p.id)
    const et = await etiqueta(s.page)
    tela += et ? ` (${et})` : ' (sem etiqueta)'
    const n = await espalharamNaTela(s.page)
    tela += n === null ? '; sem "espalharam"' : `; "${n} espalharam" (SQL: ${await espalharamOraculo(s.page, p.id)})`
  }
  const viaO = o.via.map((x) => nomeDe.get(x) ?? x.slice(0, 8))
  RELATORIO.push({
    cenario,
    passo,
    conta: s.nome,
    cidade: cidade(s.nome),
    post: p.rotulo,
    esperado: esperado.chega ? `chega${esperado.via ? ` por ${esperado.via.join(', ')}` : ''}` : 'não chega',
    tela,
    oraculo: o.chega ? `chega por ${viaO.join(', ') || 'direto'}` : 'não chega',
  })
  expect(o.chega, `[${cenario}/${passo}] oráculo × expectativa para ${s.nome}`).toBe(esperado.chega)
  expect(naTela, `[${cenario}/${passo}] tela × oráculo para ${s.nome} (vistos ${vistos.length})`).toBe(o.chega)
  if (naTela) {
    // etiqueta "Chegou por X" = quem o oráculo diz que trouxe
    const et = await etiqueta(s.page)
    if (o.via.length === 0) expect(et, 'post direto não tem etiqueta').toBe('')
    for (const v of o.via) expect(et, 'etiqueta "chegou por" × oráculo').toContain(await nomeExibido(s.page, v))
    if (esperado.via) expect(viaO.sort()).toEqual([...esperado.via].sort())
    // "N espalharam" (com a trava de conta nova) × SQL
    const n = await espalharamNaTela(s.page)
    if (n !== null) expect(n, '"N espalharam" × oráculo SQL').toBe(await espalharamOraculo(s.page, p.id))
  }
}

/** Dá Drift pela INTERFACE no card `p` e devolve o evento que o app assinou. */
async function driftPelaTela(s: Sessao, p: PostE2E): Promise<Evento> {
  await irAoCard(s.page, p.id)
  await s.page.getByRole('button', { name: 'Drift', exact: true }).click()
  await expect
    .poll(() => sql<{ n: number }>(s.page, `SELECT COUNT(*) AS n FROM spreads WHERE post_id = ? AND spreader_pub = ?`, [p.id, pub(s.nome)]).then((r) => r[0]!.n), { timeout: 15_000 })
    .toBe(1)
  const [row] = await sql<{ raw: string }>(s.page, `SELECT raw_event AS raw FROM spreads WHERE post_id = ? AND spreader_pub = ?`, [p.id, pub(s.nome)])
  return JSON.parse(row!.raw) as Evento
}

// ─── Cenários ────────────────────────────────────────────────────────

test.describe('Boca a boca: prova e contraprova', () => {
  test('1. chegada por vínculo conquistado (Erin/Lisboa recebe; Frank/Berlin, que só segue, não)', async ({ browser }) => {
    const p = post('heidi', 'texto', 'c1')
    const d = drift('dave', p, agora() - MIN)
    // prova: Erin segue o Dave e já deu Drift em post dele (0,8)
    const erin = await abrir(browser, 'erin')
    try {
      await ingerir(erin.page, [segue('erin', ['dave']), ...conquista('erin', 'dave'), p.ev, d])
      await conferir(erin, p, '1', 'prova', { chega: true, via: ['dave'] })
      // trava de conta nova do "N espalharam" (peso ≥ 4 e 2 semanas; com
      // ×168, 2 h reais): o Drift de uma chave recém-criada não sobe o número
      const nova = finalizeEvent({ kind: 9079, created_at: agora() - 30, tags: [['e', p.id], ['p', pub('heidi')]], content: '' }, generateSecretKey())
      await ingerir(erin.page, [nova])
      await conferir(erin, p, '1 (conta nova)', 'contraprova', { chega: true, via: ['dave'] })
      expect(await sql<{ n: number }>(erin.page, `SELECT COUNT(*) AS n FROM spreads WHERE post_id = ?`, [p.id]), 'o Drift da conta nova está no banco').toEqual([{ n: 2 }])
      expect(await espalharamNaTela(erin.page), '"espalharam" não conta a conta nova').toBe(1)
    } finally { await fechar(erin) }
    // contraprova: Frank só segue o Dave (0,5; nunca deu Drift em post dele
    // no seed): o mesmo Drift não basta
    const frank = await abrir(browser, 'frank')
    try {
      await ingerir(frank.page, [segue('frank', ['dave']), p.ev, d])
      await conferir(frank, p, '1', 'contraprova', { chega: false })
    } finally { await fechar(frank) }
  })

  test('2. teto dos fracos: 4 Drifts de quem só é seguido não passam; 1 conquistado passa (Dave/Rio)', async ({ browser }) => {
    const p = post('alice', 'imagem', 'c2')
    const t = agora() - 2 * MIN
    const dave = await abrir(browser, 'dave')
    try {
      // prova do teto: 4 × 0,5 = 2,0, mas fracos valem no máximo 0,5 < 0,8
      // (no seed o Dave já deu Drift em post da Erin: ela ficaria 0,8; por
      // isso os quatro aqui são Bob, Carol, Heidi e Frank)
      await ingerir(dave.page, [segue('dave', ['bob', 'carol', 'heidi', 'frank']), p.ev, drift('bob', p, t), drift('carol', p, t + 1), drift('heidi', p, t + 2), drift('frank', p, t + 3)])
      await conferir(dave, p, '2', 'prova', { chega: false })
      // contraprova: o Dave conquista o vínculo com o Frank → 0,8 + teto 0,5 = 1,3
      await ingerir(dave.page, conquista('dave', 'frank'))
      await conferir(dave, p, '2', 'contraprova', { chega: true, via: ['frank'] })
    } finally { await fechar(dave) }
  })

  test('3. cruzado / multi-salto: o mesmo post atravessa Brasília → São Paulo → Rio → Lisboa; elo só-seguir não propaga (Tokyo, sem local)', async ({ browser }) => {
    test.setTimeout(300_000)
    const p = post('frank', 'sensivel', 'c3')
    const cadeia: Evento[] = [p.ev, drift('alice', p, agora() - 3 * MIN)]
    // Carol (São Paulo) segue a Alice com vínculo conquistado → chega pela Alice; ela dá Drift pela tela
    const elos: [Nome, Nome][] = [['carol', 'alice'], ['dave', 'carol'], ['erin', 'dave']]
    for (const [leitor, contato] of elos) {
      const s = await abrir(browser, leitor)
      try {
        await ingerir(s.page, [segue(leitor, [contato]), ...conquista(leitor, contato), ...cadeia])
        await conferir(s, p, '3', 'prova', { chega: true, via: [contato] })
        if (leitor !== 'erin') {
          const ev = await driftPelaTela(s, p)
          // o Drift dado pela tela leva a cidade de quem deu
          const loc = ev.tags.find((t) => t[0] === 'location')
          RELATORIO.push({ cenario: '3', passo: 'prova', conta: leitor, cidade: cidade(leitor), post: p.rotulo, esperado: 'Drift pela tela com local', tela: `Drift assinado ${loc ? `com local ${loc[1]},${loc[2]}` : 'SEM local'}`, oraculo: '—' })
          cadeia.push(ev)
        }
      } finally { await fechar(s) }
    }
    // o alcance cruzou 3+ cidades: o oráculo SQL lê os lugares dos Drifts
    // contraprova 1: Grace (Tokyo) só segue a Carol: um Drift de 0,5 não basta
    const grace = await abrir(browser, 'grace')
    let graceViu = false
    try {
      await ingerir(grace.page, [segue('grace', ['carol']), ...cadeia])
      await conferir(grace, p, '3', 'contraprova', { chega: false })
      const locais = await sql<{ l: string | null }>(grace.page, `SELECT location AS l FROM spreads WHERE post_id = ?`, [p.id])
      const cidades = new Set(locais.map((r) => r.l).filter(Boolean).map((l) => { const v = JSON.parse(l!) as { lat: number; lng: number }; return `${v.lat.toFixed(1)},${v.lng.toFixed(1)}` }))
      expect(cidades.size, 'Drifts do post vêm de 3 lugares ou mais').toBeGreaterThanOrEqual(3)
      graceViu = (await percorrerAba(grace.page)).includes(p.id)
    } finally { await fechar(grace) }
    // contraprova 2: Bob (sem local) tem vínculo conquistado só com a Grace,
    // que não recebeu e não deu Drift: o elo só-seguir cortou a cadeia
    expect(graceViu).toBe(false)
    const bob = await abrir(browser, 'bob')
    try {
      await ingerir(bob.page, [segue('bob', ['grace']), ...conquista('bob', 'grace'), ...cadeia])
      await conferir(bob, p, '3', 'contraprova', { chega: false })
    } finally { await fechar(bob) }
  })

  test('4. Sink forte zera o líquido (Heidi/New York); Sink fraco não impede (Alice/Brasília)', async ({ browser }) => {
    const p = post('carol', 'spoiler', 'c4')
    const d = drift('grace', p, agora() - 3 * MIN)
    const k = sink('erin', p, agora() - 2 * MIN)
    const heidi = await abrir(browser, 'heidi')
    try {
      await ingerir(heidi.page, [segue('heidi', ['grace', 'erin']), ...conquista('heidi', 'grace'), ...conquista('heidi', 'erin'), p.ev, d])
      await conferir(heidi, p, '4', 'prova', { chega: true, via: ['grace'] })
      // Sink de 0,8 contra Drift de 0,8 → líquido 0
      await ingerir(heidi.page, [k])
      await conferir(heidi, p, '4', 'prova', { chega: false })
    } finally { await fechar(heidi) }
    const alice = await abrir(browser, 'alice')
    try {
      // Erin só seguida: o Sink dela vale 0,5 → líquido 0,3 > 0
      await ingerir(alice.page, [segue('alice', ['grace', 'erin']), ...conquista('alice', 'grace'), p.ev, d, k])
      await conferir(alice, p, '4', 'contraprova', { chega: true, via: ['grace'] })
    } finally { await fechar(alice) }
  })

  test('5. trocar Drift por Sink tira o post; Drift de novo devolve; empate é do Sink (Grace/Tokyo)', async ({ browser }) => {
    const p = post('erin', 'texto', 'c5')
    const t = agora() - 4 * MIN
    const grace = await abrir(browser, 'grace')
    try {
      await ingerir(grace.page, [segue('grace', ['frank', 'heidi']), ...conquista('grace', 'frank'), ...conquista('grace', 'heidi'), p.ev, drift('frank', p, t)])
      await conferir(grace, p, '5', 'prova', { chega: true, via: ['frank'] })
      await ingerir(grace.page, [sink('frank', p, t + 60)])
      await conferir(grace, p, '5', 'prova', { chega: false })
      // contraprova: a ação mais recente vence nos dois sentidos
      await ingerir(grace.page, [drift('frank', p, t + 120)])
      await conferir(grace, p, '5', 'contraprova', { chega: true, via: ['frank'] })
      // empate exato Drift × Sink da Heidi num outro post: Sink vence → não chega
      const q = post('erin', 'imagem', 'c5-empate')
      await ingerir(grace.page, [q.ev, drift('heidi', q, t + 30), sink('heidi', q, t + 30)])
      await conferir(grace, q, '5', 'contraprova', { chega: false })
    } finally { await fechar(grace) }
  })

  test('6. "não trazer mais por X" e desfazer (Bob, sem local)', async ({ browser }) => {
    const p = post('dave', 'imagem', 'c6')
    const q = post('heidi', 'texto', 'c6-outro')
    const bob = await abrir(browser, 'bob')
    const page = bob.page
    try {
      await ingerir(page, [segue('bob', ['alice', 'carol']), ...conquista('bob', 'alice'), ...conquista('bob', 'carol'), p.ev, q.ev, drift('alice', p, agora() - 2 * MIN), drift('carol', q, agora() - 2 * MIN)])
      await conferir(bob, p, '6', 'prova', { chega: true, via: ['alice'] })
      // gesto pela tela: etiqueta → folha "chegou por" → Não trazer mais
      await irAoCard(page, p.id)
      await page.getByTestId('contagion-via').first().getByRole('button').click()
      const folha = page.getByRole('dialog', { name: 'chegou por' })
      await folha.getByRole('button', { name: /^Não trazer mais por/ }).click()
      await expect(folha.getByRole('status')).toHaveText(/não traz mais/)
      await folha.getByRole('button', { name: 'fechar' }).click()
      await expect(folha).toHaveCount(0)
      await conferir(bob, p, '6', 'prova', { chega: false })
      // contraprova: o gesto vale só para a Alice — o que a Carol trouxe fica
      await conferir(bob, q, '6', 'contraprova', { chega: true, via: ['carol'] })
      // desfazer: Perfil › Ajustes › Pessoas e listas › Não trazem › Voltar a trazer
      await page.getByRole('button', { name: 'Perfil', exact: true }).click()
      await page.getByRole('button', { name: 'Ajustes', exact: true }).click()
      await page.getByRole('button', { name: /^Pessoas e listas/ }).click()
      await page.getByRole('tablist', { name: 'listas' }).getByRole('tab', { name: /^Não trazem/ }).click()
      const lista = page.getByTestId('nobring-list')
      await lista.getByRole('button', { name: 'Voltar a trazer' }).click()
      await expect(lista).toHaveCount(0)
      await page.keyboard.press('Escape')
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Início', exact: true }).click().catch(() => {})
      await conferir(bob, p, '6', 'contraprova', { chega: true, via: ['alice'] })
    } finally { await fechar(bob) }
  })

  // ─── 7. Expiração com a escala ─────────────────────────────────────
  // Drift de ~18 min atrás: com ×168 são ~50 h do app (> 48 h) → expirou;
  // com ×1 são 18 min → vale. Sink de ~36 min atrás: com ×168 ~101 h do
  // app (> 96 h) → expirou e o post chega; com ×1 vacina e o post não chega.

  for (const porta of [PORTA_ACELERADA, PORTA_REAL]) {
    const acel = porta === PORTA_ACELERADA
    test(`7a. Drift de 18 min atrás na porta ${porta} (×${ESCALA[porta]}): ${acel ? 'expirou (≈50 h do app)' : 'vale'} — Grace/Tokyo`, async ({ browser }) => {
      // posts com o mesmo conteúdo nas duas portas têm id diferente (seq)
      const p = post('bob', 'texto', `c7a-${porta}`, agora() - 20 * MIN)
      const s = await abrir(browser, 'grace', porta)
      try {
        await ingerir(s.page, [segue('grace', ['heidi']), ...conquista('grace', 'heidi'), p.ev, drift('heidi', p, agora() - 18 * MIN)])
        await conferir(s, p, `7a ×${s.escala}`, acel ? 'prova' : 'contraprova', acel ? { chega: false } : { chega: true, via: ['heidi'] })
      } finally { await fechar(s) }
    })

    test(`7b. Sink de 36 min atrás na porta ${porta} (×${ESCALA[porta]}): ${acel ? 'expirou, o post chega' : 'vacina, o post não chega'} — Erin/Lisboa`, async ({ browser }) => {
      // o post diz ter 30 min (relógio do autor atrasado): fica dentro das
      // 96 h do app mesmo com ×168 (≈84 h), e o Sink de 36 min fica fora
      const p = post('alice', 'sensivel', `c7b-${porta}`, agora() - 30 * MIN)
      const s = await abrir(browser, 'erin', porta)
      try {
        await ingerir(s.page, [segue('erin', ['frank', 'grace']), ...conquista('erin', 'frank'), ...conquista('erin', 'grace'), p.ev, sink('frank', p, agora() - 36 * MIN), drift('grace', p, agora() - MIN)])
        await conferir(s, p, `7b ×${s.escala}`, acel ? 'prova' : 'contraprova', acel ? { chega: true, via: ['grace'] } : { chega: false })
      } finally { await fechar(s) }
    })
  }

  test('7c. espera real na porta 5196: Drift de 16,5 min some ao passar de 17 min 8 s (48 h do app) — Carol/São Paulo', async ({ browser }) => {
    test.setTimeout(240_000)
    const janela = (48 * HORA) / ESCALA[PORTA_ACELERADA]! // 1028,57 s
    const p = post('heidi', 'spoiler', 'c7c', agora() - 17 * MIN)
    const s = await abrir(browser, 'carol')
    try {
      const t = agora() - Math.floor(janela - 45)
      await ingerir(s.page, [segue('carol', ['dave']), ...conquista('carol', 'dave'), p.ev, drift('dave', p, t)])
      await conferir(s, p, '7c', 'prova', { chega: true, via: ['dave'] })
      // espera de verdade até a idade do Drift passar da janela (+3 s)
      const falta = (t + janela + 3) * 1000 - Date.now()
      expect(falta, 'a espera é curta (< 60 s)').toBeLessThan(60_000)
      await s.page.waitForTimeout(Math.max(0, falta))
      await conferir(s, p, '7c', 'contraprova', { chega: false })
    } finally { await fechar(s) }
  })
})

