/**
 * UX v3.1 · item 10 — "tocar num post do perfil não abre".
 *
 * Causa: `getPostById` montava a SQL com `POST_SELECT`, que carrega o `?`
 * do relógio (SCORE_NOW) no SELECT, mas passava só `[id]`. O id caía no
 * lugar do relógio e `p.id = ?` ficava NULL: a busca voltava SEMPRE vazia.
 * O teste antigo só olhava se as funções usavam `POST_SELECT` (texto) e
 * deixou passar.
 *
 * Aqui as consultas RODAM num SQLite real (node:sqlite + schema.sql), e o
 * mock do banco é ESTRITO: qualquer consulta cujo número de `?` não bata
 * com o número de parâmetros falha na hora. O SQLite, sozinho, não acusa
 * parâmetro faltando — ele liga NULL em silêncio, que foi o bug.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const H = vi.hoisted(() => ({
  conn: null as null | {
    prepare: (sql: string) => {
      all: (...p: unknown[]) => unknown[]
      get: (...p: unknown[]) => unknown
      run: (...p: unknown[]) => unknown
    }
    exec: (sql: string) => void
  },
  mismatches: [] as string[],
}))

vi.mock('../src/lib/db', () => {
  const norm = (p?: unknown[]) => (p ?? []).map((v) => (v === undefined ? null : v))
  const strict = (sql: string, params?: unknown[]) => {
    // As consultas do feed não têm `?` dentro de literais de texto.
    const marks = (sql.match(/\?/g) ?? []).length
    const got = params?.length ?? 0
    if (marks !== got) {
      const msg = `consulta com ${marks} "?" recebeu ${got} parâmetro(s): ${sql.replace(/\s+/g, ' ').slice(0, 120)}`
      H.mismatches.push(msg)
      throw new Error(msg)
    }
  }
  const c = () => H.conn!
  return {
    db: {
      exec: async (sql: string, params?: unknown[]) => {
        strict(sql, params)
        return c().prepare(sql).all(...norm(params))
      },
      get: async (sql: string, params?: unknown[]) => {
        strict(sql, params)
        return c().prepare(sql).get(...norm(params)) ?? undefined
      },
      run: async (sql: string, params?: unknown[]) => {
        strict(sql, params)
        c().prepare(sql).run(...norm(params))
      },
      batch: async (ops: Array<{ sql: string; params?: unknown[] }>) => {
        for (const o of ops) {
          strict(o.sql, o.params)
          c().prepare(o.sql).run(...norm(o.params))
        }
      },
    },
  }
})

import { getPostById, getGlobalFeed, getTrendingFeed, getFollowingFeed } from '../src/lib/feed'
import { useFollowsStore } from '../src/lib/follows'

const SCHEMA = readFileSync(join(__dirname, '..', 'src/lib/schema.sql'), 'utf8')
const NOW_MS = 1_790_000_000_000
const NOW = NOW_MS / 1000
const pk = (t: string) => t.padEnd(64, '0')
const ANA = pk('a0')
const BIA = pk('b0')
const POST_A = pk('1a')
const POST_B = pk('2b')

function insertPost(id: string, author: string, at: number, text: string) {
  H.conn!.prepare(
    `INSERT INTO posts (id, author_pub, content, created_at, score, score_base, raw_event) VALUES (?, ?, ?, ?, 1, 1, '{}')`,
  ).run(id, author, JSON.stringify({ subposts: [{ id: 's0', order: 0, type: 'text', text, imageUrl: null }] }), at)
}

beforeEach(async () => {
  const { DatabaseSync } = await import('node:sqlite')
  H.conn = new DatabaseSync(':memory:') as never
  H.conn!.exec(SCHEMA)
  H.mismatches = []
  insertPost(POST_A, ANA, NOW - 3600, 'primeiro')
  insertPost(POST_B, BIA, NOW - 7200, 'segundo')
})

describe('getPostById (item 10)', () => {
  it('PROVA: acha um post que está no banco', async () => {
    const post = await getPostById(POST_A, NOW_MS)
    expect(post).not.toBeNull()
    expect(post!.id).toBe(POST_A)
    expect(post!.authorPub).toBe(ANA)
    expect(H.mismatches).toEqual([])
  })

  it('PROVA: o score devolvido é o decaído (o relógio entrou no lugar certo)', async () => {
    const post = await getPostById(POST_A, NOW_MS)
    // score_base 1, idade 1 h → 1 / (1 + 2)^1.5
    expect(post!.score).toBeCloseTo(1 / Math.pow(3, 1.5), 6)
  })

  it('CONTRAPROVA: id que não existe devolve null, sem erro', async () => {
    expect(await getPostById(pk('ff'), NOW_MS)).toBeNull()
    expect(H.mismatches).toEqual([])
  })
})

describe('consultas do feed: número de "?" bate com o de parâmetros', () => {
  it('global e trending rodam e trazem os posts', async () => {
    const g = await getGlobalFeed(10, NOW_MS)
    expect(g.map((p) => p.id)).toEqual([POST_A, POST_B])
    const t = await getTrendingFeed(10, NOW_MS)
    expect(t.map((p) => p.id)).toEqual([POST_A, POST_B])
    expect(H.mismatches).toEqual([])
  })

  it('seguindo roda e filtra pelo conjunto seguido', async () => {
    useFollowsStore.setState({ following: new Set([BIA]) })
    const f = await getFollowingFeed(10, NOW_MS)
    expect(f.map((p) => p.id)).toEqual([POST_B])
    expect(H.mismatches).toEqual([])
  })
})
