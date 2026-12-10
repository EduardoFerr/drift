// @vitest-environment jsdom
/**
 * Redesign v3.1 — leva 2 · ações do post (F31–F37, F40–F41, F44–F46,
 * apagar). Telas 02a (menu), 02c (por que está aqui), 02d (menu do seu
 * post) e 01d (aviso de conteúdo).
 *
 * Prova: o menu tem os itens certos para post de outra pessoa e para o
 * próprio; Silenciar/Bloquear dizem a consequência; "Ver caminho" abre o
 * Caminho; apagar manda o kind 5 assinado pela chave do autor e o post
 * não volta; o aviso de conteúdo deixa Mostrar ou Pular.
 * Contraprova: nenhum número de sink nem nota final; post próprio não tem
 * seguir/silenciar/bloquear/denunciar; sem o relay aceitar, o post não sai
 * do aparelho; bloqueado não se mostra com um toque; o mini-mapa e as
 * bibliotecas de mapa externas saíram.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const H = vi.hoisted(() => ({
  conn: null as null | {
    prepare: (sql: string) => {
      all: (...p: unknown[]) => unknown[]
      get: (...p: unknown[]) => unknown
      run: (...p: unknown[]) => unknown
    }
    exec: (sql: string) => void
  },
  sign: vi.fn(),
  publish: vi.fn(),
  hermetic: false,
}))

vi.mock('../src/lib/db', () => {
  const norm = (p?: unknown[]) => (p ?? []).map((v) => (v === undefined ? null : v))
  const c = () => H.conn!
  return {
    db: {
      exec: async (sql: string, params?: unknown[]) => c().prepare(sql).all(...norm(params)),
      get: async (sql: string, params?: unknown[]) => c().prepare(sql).get(...norm(params)) ?? undefined,
      run: async (sql: string, params?: unknown[]) => {
        c().prepare(sql).run(...norm(params))
      },
    },
  }
})
vi.mock('../src/lib/nostr', () => ({
  signDriftEvent: (...a: unknown[]) => H.sign(...a),
  publishToRelays: (...a: unknown[]) => H.publish(...a),
  isHermeticPublish: () => H.hermetic,
}))
vi.mock('../src/lib/feed', () => ({ invalidateFeed: vi.fn() }))

import { buildPostMenu, firstName, reachMenuLine, DELETE_POST_CONSEQUENCE } from '../src/lib/post-menu'
import { whyHereLines, type WhyHereInput } from '../src/lib/why-here'
import { requestOwnPostRemoval, PublishFailedError } from '../src/lib/protocol'
import { deleteOwnPost } from '../src/lib/post-deletion'
import { ContentWarningGate, contentWarningTitle } from '../src/components/Post/ContentWarningGate'
import { PostMenuSheet } from '../src/components/Post/PostMenuSheet'

const SRC = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8')
const POST_VIEWER = SRC('src/components/Post/PostViewer.tsx')

const OK = { ok: 1, failed: 0, perRelay: [{ url: 'wss://a', ok: true }] }
const FAIL = { ok: 0, failed: 1, perRelay: [{ url: 'wss://a', ok: false, error: 'offline' }] }

const OTHER = {
  isMine: false,
  pinned: false,
  isFollowing: false,
  authorFirst: 'Ana',
  viaFirst: 'lara',
  reachLine: reachMenuLine(214, 31),
  currentHasImage: false,
} as const
const MINE = { ...OTHER, isMine: true, viaFirst: null } as const

async function freshDb() {
  // Arquivo roda em jsdom (ambiente "client" do Vite). Ali o Vitest só
  // externaliza os built-ins listados em `module.builtinModules` do Node em
  // execução — e no Node 22 essa lista NÃO inclui módulos só-com-prefixo
  // (`node:sqlite`, `node:test`). Um `import('node:sqlite')` estático vira
  // "Cannot bundle Node.js built-in" no CI (Node 22). `getBuiltinModule`
  // carrega em runtime, sem passar pelo resolver do Vite.
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
  H.conn = new DatabaseSync(':memory:') as never
  H.conn!.exec(SRC('src/lib/schema.sql'))
}

// ─── 02a · menu de post de outra pessoa ──────────────────────────────

describe('02a menu do post — prova', () => {
  it('atalhos: Compartilhar, Copiar link, Fixar, Seguir Ana', () => {
    const { tiles } = buildPostMenu(OTHER)
    expect(tiles.map((t) => t.label)).toEqual(['Compartilhar', 'Copiar link', 'Fixar', 'Seguir Ana'])
  })

  it('linhas na ordem do design, com caminho, por que, ordem, não trazer, silenciar, bloquear, denunciar', () => {
    const { rows } = buildPostMenu(OTHER)
    expect(rows.map((r) => r.key)).toEqual(['path', 'why', 'order', 'no-bring', 'mute', 'block', 'report'])
    expect(rows[0]!.sub).toBe('214 espalharam em 31 cidades')
    expect(rows.find((r) => r.key === 'no-bring')!.label).toBe('Não trazer mais por lara')
  })

  it('Silenciar e Bloquear dizem a consequência na própria linha', () => {
    const { rows } = buildPostMenu(OTHER)
    expect(rows.find((r) => r.key === 'mute')!.sub).toMatch(/somem só para você; a ordem não muda para ninguém/)
    expect(rows.find((r) => r.key === 'block')!.sub).toMatch(/nem os drifts; ela não é avisada/)
  })

  it('Seguindo vira o atalho quando já segue; Link copiado depois de copiar', () => {
    const { tiles } = buildPostMenu({ ...OTHER, isFollowing: true, linkCopied: true })
    expect(tiles.map((t) => t.label)).toContain('Seguindo Ana')
    expect(tiles.map((t) => t.label)).toContain('Link copiado')
  })

  it('imagem no subpost atual → linha "Compartilhar imagem"', () => {
    expect(buildPostMenu({ ...OTHER, currentHasImage: true }).rows.map((r) => r.key)).toContain('share-image')
  })
})

describe('02a menu do post — contraprova', () => {
  it('sem quem trouxe → sem "Não trazer mais por"', () => {
    expect(buildPostMenu({ ...OTHER, viaFirst: null }).rows.map((r) => r.key)).not.toContain('no-bring')
  })

  it('sem imagem → sem "Compartilhar imagem"', () => {
    expect(buildPostMenu(OTHER).rows.map((r) => r.key)).not.toContain('share-image')
  })

  it('Fixar desabilitado enquanto carrega (pinned === null)', () => {
    expect(buildPostMenu({ ...OTHER, pinned: null }).tiles.find((t) => t.key === 'pin')!.disabled).toBe(true)
  })

  it('nenhum número de sink, nenhuma nota, nenhum "drifts" como contagem', () => {
    for (const input of [OTHER, MINE]) {
      const { tiles, rows } = buildPostMenu(input)
      const all = [...tiles.map((t) => t.label), ...rows.flatMap((r) => [r.label, r.sub ?? ''])].join(' | ')
      expect(all).not.toMatch(/\d+\s*sinks?/i)
      expect(all).not.toMatch(/\d+\s*drifts/i)
      expect(all).not.toMatch(/nota|score|pontua/i)
      expect(all).not.toMatch(/contágio/i)
    }
  })

  it('consequências sem gênero presumido do autor', () => {
    const { rows } = buildPostMenu(OTHER)
    for (const r of rows) expect(r.sub ?? '').not.toMatch(/\b(dela|dele)\b/)
  })
})

// ─── 02d · menu do seu post ──────────────────────────────────────────

describe('02d menu do seu post — prova', () => {
  it('"Fixar no perfil" e sem atalho de seguir', () => {
    expect(buildPostMenu(MINE).tiles.map((t) => t.label)).toEqual(['Compartilhar', 'Copiar link', 'Fixar no perfil'])
  })

  it('linhas: caminho, ordem e Apagar post (em ocre) com a consequência', () => {
    const { rows } = buildPostMenu(MINE)
    expect(rows.map((r) => r.key)).toEqual(['path', 'order', 'delete'])
    const del = rows.at(-1)!
    expect(del.tone).toBe('warning')
    expect(del.sub).toBe(DELETE_POST_CONSEQUENCE)
    expect(DELETE_POST_CONSEQUENCE).toMatch(/cópias já espalhadas podem continuar existindo/)
  })
})

describe('02d menu do seu post — contraprova', () => {
  it('post próprio não tem seguir, por que, não trazer, silenciar, bloquear nem denunciar', () => {
    const { tiles, rows } = buildPostMenu({ ...MINE, viaFirst: 'lara' })
    expect(tiles.map((t) => t.key)).not.toContain('follow')
    for (const k of ['why', 'no-bring', 'mute', 'block', 'report'] as const) {
      expect(rows.map((r) => r.key)).not.toContain(k)
    }
  })

  it('post de outra pessoa nunca tem "Apagar post"', () => {
    expect(buildPostMenu(OTHER).rows.map((r) => r.key)).not.toContain('delete')
  })
})

describe('textos auxiliares', () => {
  it('reachMenuLine: plural, singular e sem cidade', () => {
    expect(reachMenuLine(214, 31)).toBe('214 espalharam em 31 cidades')
    expect(reachMenuLine(1, 1)).toBe('1 espalhou em 1 cidade')
    expect(reachMenuLine(5, 0)).toBe('5 espalharam')
  })
  it('firstName', () => {
    expect(firstName('Ana Ribeiro')).toBe('Ana')
    expect(firstName('  ')).toBe('anon')
    expect(firstName(undefined)).toBe('anon')
  })
})

// ─── PostMenuSheet (desenho) ─────────────────────────────────────────

describe('PostMenuSheet — desenho', () => {
  const noop = () => {}
  const html = (input: typeof OTHER | typeof MINE, heading: string) => {
    const { tiles, rows } = buildPostMenu(input)
    return renderToStaticMarkup(
      createElement(PostMenuSheet, { heading, initials: 'AR', snippet: 'Pôr do sol', tiles, rows, onTile: noop, onRow: noop, onClose: noop }),
    )
  }

  it('prova: alvos de toque ≥ 44 px e rótulos escritos', () => {
    const h = html(OTHER, 'Ana Ribeiro')
    expect(h).toMatch(/min-h-\[64px\]/)
    expect(h).toMatch(/min-h-\[52px\]/)
    expect(h).toContain('Ver caminho deste post')
    expect(h).toContain('Bloquear Ana')
  })

  it('prova: "Seu post" e "Apagar post" em ocre', () => {
    const h = html(MINE, 'Seu post')
    expect(h).toContain('Seu post')
    expect(h).toMatch(/text-drift-warning[^>]*>Apagar post/)
  })

  it('contraprova: sem MAIÚSCULAS forçadas com tracking largo', () => {
    expect(html(OTHER, 'Ana')).not.toMatch(/uppercase|tracking-widest|tracking-meta/)
  })
})

// ─── 02c · por que está aqui ─────────────────────────────────────────

describe('02c Por que está aqui — prova', () => {
  const base: WhyHereInput = {
    viaName: 'lara',
    followsVia: true,
    viaAgo: '40 min',
    followsAuthor: false,
    authorFirst: 'Ana',
    lensStrength: 0.3,
    followsDrifted: 3,
  }

  it('chegou por quem, há quanto tempo; lente com força e efeito; ordem pública', () => {
    const lines = whyHereLines(base)
    expect(lines.map((l) => l.key)).toEqual(['arrival', 'lens', 'order'])
    expect(lines[0]!.title).toBe('Chegou por lara')
    expect(lines[0]!.body).toBe('Você segue lara. lara deu drift há 40 min.')
    expect(lines[1]!.title).toBe('Sua lente: 30%')
    expect(lines[1]!.body).toMatch(/3 pessoas que você segue deram drift\. Isso sobe o post só no seu feed\./)
  })

  it('sem via: segue o autor, ou veio pela ordem pública', () => {
    expect(whyHereLines({ ...base, viaName: null, followsAuthor: true })[0]!.title).toBe('Você segue Ana')
    expect(whyHereLines({ ...base, viaName: null })[0]!.title).toBe('Chegou pela ordem pública')
  })

  it('lente desligada é dita como desligada', () => {
    expect(whyHereLines({ ...base, lensStrength: 0 })[1]!.title).toBe('Sua lente está desligada')
  })
})

describe('02c Por que está aqui — contraprova', () => {
  it('não inventa posição nem nota: nada de "12º", score ou sink', () => {
    const txt = whyHereLines({
      viaName: null,
      followsVia: false,
      viaAgo: null,
      followsAuthor: false,
      authorFirst: 'Ana',
      lensStrength: 0.5,
      followsDrifted: 0,
    })
      .flatMap((l) => [l.title, l.body])
      .join(' ')
    expect(txt).not.toMatch(/\d+º|score|nota|sink/i)
    expect(txt).toMatch(/a lente não mexeu neste post/)
  })

  it('quem trouxe mas o leitor não segue: não diz "Você segue"', () => {
    const l = whyHereLines({
      viaName: 'lara',
      followsVia: false,
      viaAgo: null,
      followsAuthor: false,
      authorFirst: 'Ana',
      lensStrength: 0,
      followsDrifted: 0,
    })[0]!
    expect(l.body).toBe('lara deu drift.')
  })
})

// ─── 01d · aviso de conteúdo ─────────────────────────────────────────

describe('01d aviso de conteúdo — prova', () => {
  it('títulos por motivo, em português', () => {
    expect(contentWarningTitle('violence')).toBe('Aviso: violência')
    expect(contentWarningTitle('nsfw')).toBe('Aviso: conteúdo sensível')
    expect(contentWarningTitle('spoiler')).toBe('Aviso: spoiler')
    expect(contentWarningTitle('ad')).toBe('Aviso: publicidade')
  })

  it('Mostrar e Pular, com o texto de quem marcou', () => {
    const h = renderToStaticMarkup(createElement(ContentWarningGate, { reason: 'violence', onShow: () => {}, onSkip: () => {} }))
    expect(h).toContain('Aviso: violência')
    expect(h).toContain('Quem publicou marcou este post. Você escolhe se quer ver.')
    expect(h).toContain('>Mostrar<')
    expect(h).toContain('>Pular<')
    expect(h.match(/min-h-11/g)?.length).toBe(2)
  })

  it('silenciado pode mostrar', () => {
    const h = renderToStaticMarkup(createElement(ContentWarningGate, { reason: null, modReason: 'muted', onShow: () => {} }))
    expect(h).toContain('Você silenciou esta pessoa')
    expect(h).toContain('>Mostrar<')
  })
})

describe('01d aviso de conteúdo — contraprova', () => {
  it('bloqueado não se mostra com um toque', () => {
    const h = renderToStaticMarkup(createElement(ContentWarningGate, { reason: null, modReason: 'blocked', onShow: () => {}, onSkip: () => {} }))
    expect(h).toContain('Você bloqueou esta pessoa')
    expect(h).not.toContain('>Mostrar<')
  })

  it('sem próximo post → sem Pular', () => {
    const h = renderToStaticMarkup(createElement(ContentWarningGate, { reason: 'nsfw', onShow: () => {} }))
    expect(h).not.toContain('>Pular<')
  })

  it('o aviso antigo ("toque pra revelar", "settings") saiu do card', () => {
    expect(POST_VIEWER).not.toMatch(/toque pra revelar|mudar isso em settings/)
    expect(POST_VIEWER).toMatch(/<ContentWarningGate/)
  })
})

// ─── Apagar post (kind 5) ────────────────────────────────────────────

describe('Apagar post — prova', () => {
  beforeEach(async () => {
    H.sign.mockReset()
    H.publish.mockReset()
    H.hermetic = false
    H.sign.mockImplementation(async (input: { kind: number; tags: string[][] }) => ({ id: 'd'.repeat(64), sig: 's', pubkey: 'a'.repeat(64), created_at: 1, content: '', ...input }))
    await freshDb()
  })

  it('kind 5 com e = post e k = 9078, assinado pela chave de quem escreveu', async () => {
    H.publish.mockResolvedValue(OK)
    await requestOwnPostRemoval({ postId: 'p'.repeat(64), authorPub: 'a'.repeat(64) })
    const [input, opts] = H.sign.mock.calls[0]!
    expect(input).toEqual({ kind: 5, tags: [['e', 'p'.repeat(64)], ['k', '9078']], content: '' })
    expect(opts).toEqual({ signWithNpub: 'a'.repeat(64) })
  })

  it('relay aceitou → o post sai do aparelho e entra na lista de apagados', async () => {
    H.publish.mockResolvedValue(OK)
    const id = 'p'.repeat(64)
    H.conn!.prepare(`INSERT INTO posts (id, author_pub, content, created_at, raw_event) VALUES (?, ?, '{}', 1, '{}')`).run(id, 'a'.repeat(64))
    H.conn!.prepare(`INSERT INTO pinned (post_id, pinned_at) VALUES (?, 1)`).run(id)
    await deleteOwnPost(id, 'a'.repeat(64))
    expect(H.conn!.prepare(`SELECT COUNT(*) AS n FROM posts WHERE id = ?`).get(id)).toEqual({ n: 0 })
    expect(H.conn!.prepare(`SELECT COUNT(*) AS n FROM pinned WHERE post_id = ?`).get(id)).toEqual({ n: 0 })
    expect(H.conn!.prepare(`SELECT COUNT(*) AS n FROM deleted_posts WHERE post_id = ?`).get(id)).toEqual({ n: 1 })
  })

  it('o post apagado não volta pelo relay (guarda do INSERT em events.ts)', () => {
    const events = SRC('src/lib/events.ts')
    const sql = events.match(/`(INSERT OR IGNORE INTO posts[\s\S]*?deleted_posts[\s\S]*?)`/)![1]!
    const id = 'p'.repeat(64)
    const args = (pid: string) => [pid, 'a'.repeat(64), '{}', 1, null, null, null, null, '{}', pid]
    H.conn!.prepare(`INSERT INTO deleted_posts (post_id, deleted_at) VALUES (?, 1)`).run(id)
    H.conn!.prepare(sql).run(...args(id))
    expect(H.conn!.prepare(`SELECT COUNT(*) AS n FROM posts WHERE id = ?`).get(id)).toEqual({ n: 0 })
    // e um post qualquer continua entrando normalmente
    H.conn!.prepare(sql).run(...args('q'.repeat(64)))
    expect(H.conn!.prepare(`SELECT COUNT(*) AS n FROM posts WHERE id = ?`).get('q'.repeat(64))).toEqual({ n: 1 })
  })
})

describe('Apagar post — contraprova', () => {
  beforeEach(async () => {
    H.sign.mockReset()
    H.publish.mockReset()
    H.hermetic = false
    H.sign.mockImplementation(async (input: object) => ({ id: 'd'.repeat(64), ...input }))
    await freshDb()
  })

  it('nenhum relay aceitou → erro e o post continua no aparelho', async () => {
    H.publish.mockResolvedValue(FAIL)
    const id = 'p'.repeat(64)
    H.conn!.prepare(`INSERT INTO posts (id, author_pub, content, created_at, raw_event) VALUES (?, ?, '{}', 1, '{}')`).run(id, 'a'.repeat(64))
    await expect(deleteOwnPost(id, 'a'.repeat(64))).rejects.toBeInstanceOf(PublishFailedError)
    expect(H.conn!.prepare(`SELECT COUNT(*) AS n FROM posts WHERE id = ?`).get(id)).toEqual({ n: 1 })
    expect(H.conn!.prepare(`SELECT COUNT(*) AS n FROM deleted_posts`).get()).toEqual({ n: 0 })
  })

  it('a lista de apagados não é limpa no rebuild do domínio', () => {
    const worker = SRC('src/lib/db.worker.ts')
    const list = worker.match(/const DOMAIN_TABLES = \[([\s\S]*?)\]/)![1]!
    expect(list).not.toMatch(/deleted_posts/)
  })

  it('não existe função que apague post de outra pessoa (sem chave mestra)', () => {
    const protocol = SRC('src/lib/protocol.ts')
    expect(protocol).not.toMatch(/function deletePost\b/)
    expect(protocol).toMatch(/signWithNpub: input\.authorPub/)
  })
})

// ─── Ligação no card e remoção do mapa antigo ────────────────────────

describe('PostViewer — ligação da leva 2', () => {
  it('prova: menu em folha; "Ver caminho" abre o Caminho; "Por que está aqui" e Ajustar lente', () => {
    expect(POST_VIEWER).toMatch(/<PostMenuSheet/)
    expect(POST_VIEWER).toMatch(/case 'path':\s*openPostPath\(post\.id\)/)
    expect(POST_VIEWER).toMatch(/<WhyHereSheet/)
    expect(POST_VIEWER).toMatch(/id: 'sua-lente'/)
  })

  it('prova: apagar confirma antes, com a consequência', () => {
    expect(POST_VIEWER).toMatch(/dialog\.confirm\(DELETE_POST_CONSEQUENCE/)
  })

  it('contraprova: leque, modal de moderação, chip da lente e mini-mapa saíram', () => {
    expect(POST_VIEWER).not.toMatch(/ActionsFan|ModerationModal|LensInspector|SpreadMap|showMap/)
    for (const f of [
      'src/components/Post/ActionsFan.tsx',
      'src/lib/actions-fan.ts',
      'src/components/Feed/SpreadMap.tsx',
      'src/components/Feed/useMapDeps.ts',
    ]) {
      expect(existsSync(join(__dirname, '..', f)), f).toBe(false)
    }
  })

  // Rodada 3: MapLibre + deck.gl voltaram, mas só na tela Mapa (chunk
  // preguiçoso). O post continua sem mini-mapa.
  it('contraprova: MapLibre e deck.gl só no mapa da tela Mapa, nunca no post', () => {
    const pkg = JSON.parse(SRC('package.json')) as { dependencies?: Record<string, string> }
    const deps = Object.keys(pkg.dependencies ?? {})
    expect(deps).toContain('maplibre-gl')
    expect(POST_VIEWER).not.toMatch(/maplibre|deck\.gl|SpreadMap|useMapDeps/)
    expect(existsSync(join(__dirname, '..', 'src/components/Map/SpreadMap.tsx'))).toBe(true)
  })
})

// ─── Esc nas folhas ──────────────────────────────────────────────────

describe('Folhas 02a/02c — Esc', () => {
  it('prova: Esc fecha a folha; contraprova: não chega ao Esc do post (que fecharia o post)', async () => {
    const { render, cleanup } = await import('@testing-library/react')
    const onClose = vi.fn()
    const postEsc = vi.fn()
    const onPostKey = (e: KeyboardEvent) => e.key === 'Escape' && postEsc()
    window.addEventListener('keydown', onPostKey)
    const { tiles, rows } = buildPostMenu(OTHER)
    render(createElement(PostMenuSheet, { heading: 'Ana', initials: 'A', snippet: '', tiles, rows, onTile: () => {}, onRow: () => {}, onClose }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(postEsc).not.toHaveBeenCalled()
    window.removeEventListener('keydown', onPostKey)
    cleanup()
  })
})

// ─── "⋯" não fica coberto pela faixa de status ───────────────────────

describe('Faixa de status sobre o card — "⋯" alcançável', () => {
  const BAND = SRC('src/components/Feed/StatusBand.tsx')
  it('prova: a faixa avisa quando aparece e o "⋯" desce para baixo dela', () => {
    expect(BAND).toMatch(/useStatusBandShown\.setState\(\{ shown \}\)/)
    expect(POST_VIEWER).toMatch(/bandShown \? 'top-\[56px\]' : 'top-2\.5'/)
  })
  it('contraprova: sem faixa, o "⋯" fica no canto; a faixa continua fora do fluxo (sem CLS)', async () => {
    const { useStatusBandShown } = await import('../src/components/Feed/StatusBand')
    expect(useStatusBandShown.getState().shown).toBe(false)
    expect(SRC('src/App.tsx')).toMatch(/pointer-events-none absolute inset-x-0 top-full px-4">\s*<StatusBand/)
  })
})
