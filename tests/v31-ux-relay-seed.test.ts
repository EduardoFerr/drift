/**
 * UX v3.1 · item 5 — relay.nostr.band parou de responder.
 *
 * PROVA: a lista de seeds não tem mais o nostr.band e tem um substituto vivo
 * (relay.primal.net), sem repetir url. Quem já tinha o seed antigo gravado
 * (source 'seed') recebe o substituto na abertura.
 * CONTRAPROVA: se a pessoa adicionou o nostr.band à mão (source 'user'),
 * ele fica — o cliente não mexe no que a pessoa escolheu.
 *
 * Banco: SQLite real em memória (node:sqlite) com o schema do app.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const H = vi.hoisted(() => ({
  conn: null as null | {
    prepare: (sql: string) => { all: (...p: unknown[]) => unknown[]; get: (...p: unknown[]) => unknown; run: (...p: unknown[]) => unknown }
    exec: (sql: string) => void
  },
}))

vi.mock('../src/lib/db', () => {
  const norm = (p?: unknown[]) => (p ?? []).map((v) => (v === undefined ? null : v))
  const c = () => H.conn!
  return {
    db: {
      exec: async (sql: string, params?: unknown[]) => c().prepare(sql).all(...norm(params)),
      get: async (sql: string, params?: unknown[]) => c().prepare(sql).get(...norm(params)) ?? undefined,
      run: async (sql: string, params?: unknown[]) => { c().prepare(sql).run(...norm(params)) },
    },
  }
})

import { RELAYS, RETIRED_SEED_RELAYS } from '../src/config/relays'

const SCHEMA = readFileSync(join(__dirname, '..', 'src/lib/schema.sql'), 'utf8')

async function freshRelays() {
  vi.resetModules()
  return import('../src/lib/relays')
}

function urls(): Array<{ url: string; source: string; consecutive_fails: number }> {
  return H.conn!.prepare(`SELECT url, source, consecutive_fails FROM relays_user ORDER BY url`).all() as never
}

beforeEach(async () => {
  const { DatabaseSync } = await import('node:sqlite')
  H.conn = new DatabaseSync(':memory:') as never
  H.conn!.exec(SCHEMA)
})

describe('seeds de relay (item 5)', () => {
  it('PROVA: nostr.band saiu, primal entrou, sem url repetida', () => {
    expect(RELAYS).not.toContain('wss://relay.nostr.band')
    expect(RELAYS).toContain('wss://relay.primal.net')
    expect(new Set(RELAYS).size).toBe(RELAYS.length)
    for (const next of Object.values(RETIRED_SEED_RELAYS)) expect(RELAYS).toContain(next)
  })

  it('PROVA: instalação nova grava os seeds atuais', async () => {
    const { loadRelays } = await freshRelays()
    await loadRelays()
    expect(urls().map((r) => r.url).sort()).toEqual([...RELAYS].sort())
  })

  it('PROVA: quem tinha o seed antigo recebe o substituto, com a saúde zerada', async () => {
    const ins = H.conn!.prepare(
      `INSERT INTO relays_user (url, source, added_at, consecutive_fails, demoted_until) VALUES (?, 'seed', 1, ?, ?)`,
    )
    ins.run('wss://relay.damus.io', 0, 0)
    ins.run('wss://nos.lol', 0, 0)
    ins.run('wss://relay.nostr.band', 9, 9_999_999_999_999)
    const { loadRelays } = await freshRelays()
    await loadRelays()
    const rows = urls()
    expect(rows.map((r) => r.url)).not.toContain('wss://relay.nostr.band')
    const primal = rows.find((r) => r.url === 'wss://relay.primal.net')
    expect(primal?.source).toBe('seed')
    expect(primal?.consecutive_fails).toBe(0)
  })

  it('PROVA: se o substituto já estava na lista, o antigo só sai', async () => {
    const ins = H.conn!.prepare(`INSERT INTO relays_user (url, source, added_at) VALUES (?, ?, 1)`)
    ins.run('wss://relay.nostr.band', 'seed')
    ins.run('wss://relay.primal.net', 'user')
    const { loadRelays } = await freshRelays()
    await loadRelays()
    const rows = urls()
    expect(rows.map((r) => r.url)).toEqual(['wss://relay.primal.net'])
    expect(rows[0]!.source).toBe('user')
  })

  it('CONTRAPROVA: nostr.band adicionado à mão fica', async () => {
    H.conn!.prepare(`INSERT INTO relays_user (url, source, added_at) VALUES (?, 'user', 1)`).run('wss://relay.nostr.band')
    const { loadRelays } = await freshRelays()
    await loadRelays()
    expect(urls().map((r) => r.url)).toEqual(['wss://relay.nostr.band'])
  })
})
