/**
 * Outbox (issue #5) — fila de posts que nenhum relay aceitou.
 * SQLite real (node:sqlite + schema.sql); publishToRelays mockado.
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
  publish: vi.fn(),
  hermetic: false,
  onNostrEvent: vi.fn(async (_e: unknown) => undefined),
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

vi.mock('../src/lib/events', () => ({
  onNostrEvent: (e: unknown) => H.onNostrEvent(e),
}))

vi.mock('../src/lib/nostr', () => ({
  publishToRelays: (...a: unknown[]) => H.publish(...a),
  isHermeticPublish: () => H.hermetic,
}))

import {
  enqueue,
  discard,
  flushOutbox,
  startOutbox,
  useOutboxStore,
  previewOf,
  __resetOutboxForTests,
} from '../src/lib/outbox'

function ev(id: string, text = `post ${id}`) {
  return {
    id: id.padEnd(64, '0'),
    pubkey: 'a'.repeat(64),
    created_at: 1714000000,
    kind: 9078,
    tags: [['drift-version', '1']],
    content: JSON.stringify({ subposts: [{ type: 'text', text }] }),
    sig: 'f'.repeat(128),
  }
}

const OK = { ok: 1, failed: 0, perRelay: [{ url: 'wss://a', ok: true }] }
const FAIL = { ok: 0, failed: 1, perRelay: [{ url: 'wss://a', ok: false, error: 'connection failure' }] }

async function freshDb() {
  const { DatabaseSync } = await import('node:sqlite')
  H.conn = new DatabaseSync(':memory:') as never
  H.conn!.exec(readFileSync(join(__dirname, '../src/lib/schema.sql'), 'utf8'))
}

beforeEach(async () => {
  await freshDb()
  __resetOutboxForTests()
  H.publish.mockReset()
  H.onNostrEvent.mockReset()
  H.onNostrEvent.mockResolvedValue(undefined)
  H.hermetic = false
})

describe('outbox', () => {
  it('PROVA: post que falhou entra na fila e aparece no indicador (store)', async () => {
    await enqueue(ev('1', 'oi mundo') as never, 'connection failure')
    const items = useOutboxStore.getState().items
    expect(items).toHaveLength(1)
    expect(items[0]!.preview).toBe('oi mundo')
    expect(items[0]!.attempts).toBe(1)
    expect(items[0]!.lastError).toBe('connection failure')
  })

  it('PROVA: rede volta → flush envia o MESMO evento e esvazia a fila', async () => {
    const e = ev('2')
    await enqueue(e as never, 'offline')
    H.publish.mockResolvedValue(OK)
    const r = await flushOutbox()
    expect(r).toEqual({ sent: 1, pending: 0 })
    expect(H.publish).toHaveBeenCalledTimes(1)
    expect(H.publish.mock.calls[0]![0]).toEqual(e) // mesmo id, mesma assinatura
    expect(useOutboxStore.getState().items).toHaveLength(0)
  })

  it('achado 3 · PROVA: reenvio com sucesso grava o post local (onNostrEvent), sem depender do eco', async () => {
    const e = ev('2b')
    await enqueue(e as never, 'offline')
    H.publish.mockResolvedValue(OK)
    await flushOutbox()
    expect(H.onNostrEvent).toHaveBeenCalledTimes(1)
    expect(H.onNostrEvent).toHaveBeenCalledWith(e)
  })

  it('achado 3 · CONTRAPROVA: reenvio que falha não grava local', async () => {
    await enqueue(ev('2c') as never, 'offline')
    H.publish.mockResolvedValue(FAIL)
    await flushOutbox()
    expect(H.onNostrEvent).not.toHaveBeenCalled()
  })

  it('achado 3 · CONTRAPROVA: falha ao gravar local não devolve o post à fila', async () => {
    await enqueue(ev('2d') as never, 'offline')
    H.publish.mockResolvedValue(OK)
    H.onNostrEvent.mockRejectedValueOnce(new Error('banco ocupado'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const r = await flushOutbox()
    warn.mockRestore()
    expect(r).toEqual({ sent: 1, pending: 0 })
  })

  it('CONTRAPROVA: continua sem relay → item fica, tentativas sobem, erro atualizado', async () => {
    await enqueue(ev('3') as never, 'offline')
    H.publish.mockResolvedValue(FAIL)
    const r = await flushOutbox()
    expect(r).toEqual({ sent: 0, pending: 1 })
    const it0 = useOutboxStore.getState().items[0]!
    expect(it0.attempts).toBe(2)
    expect(it0.lastError).toContain('connection failure')
  })

  it('CONTRAPROVA: enfileirar o mesmo evento 2× não duplica', async () => {
    const e = ev('4')
    await enqueue(e as never, 'a')
    await enqueue(e as never, 'b')
    expect(useOutboxStore.getState().items).toHaveLength(1)
    expect(useOutboxStore.getState().items[0]!.lastError).toBe('b')
  })

  it('CONTRAPROVA: descartar remove e o evento nunca é publicado', async () => {
    await enqueue(ev('5') as never, 'offline')
    await discard(ev('5').id)
    H.publish.mockResolvedValue(OK)
    await flushOutbox()
    expect(H.publish).not.toHaveBeenCalled()
    expect(useOutboxStore.getState().items).toHaveLength(0)
  })

  it('"tentar agora" num item só não mexe nos outros', async () => {
    await enqueue(ev('6') as never, 'x')
    await enqueue(ev('7') as never, 'x')
    H.publish.mockResolvedValue(OK)
    await flushOutbox(ev('7').id)
    expect(useOutboxStore.getState().items.map((i) => i.id)).toEqual([ev('6').id])
  })

  it('publish que lança fica na fila com o erro', async () => {
    await enqueue(ev('8') as never, 'x')
    H.publish.mockRejectedValue(new Error('pool explodiu'))
    await flushOutbox()
    expect(useOutboxStore.getState().items[0]!.lastError).toBe('pool explodiu')
  })

  it('fila sobrevive a "reload": startOutbox lê do SQLite e tenta reenviar', async () => {
    await enqueue(ev('9') as never, 'offline')
    __resetOutboxForTests() // simula reload: store zerada, SQLite intacto
    expect(useOutboxStore.getState().items).toHaveLength(0)
    H.publish.mockResolvedValue(FAIL)
    await startOutbox()
    expect(useOutboxStore.getState().items).toHaveLength(1)
    await vi.waitFor(() => expect(H.publish).toHaveBeenCalled())
  })

  it('dev-seed hermético: flush não esvazia a fila "de mentira"', async () => {
    await enqueue(ev('10') as never, 'x')
    H.hermetic = true
    const r = await flushOutbox()
    expect(r.sent).toBe(0)
    expect(H.publish).not.toHaveBeenCalled()
  })

  it('previewOf: texto, imagem e lixo', () => {
    expect(previewOf(JSON.stringify({ subposts: [{ type: 'image' }] }))).toBe('(imagem)')
    expect(previewOf('não é json')).toBe('(sem conteúdo)')
    expect(previewOf(JSON.stringify({ subposts: [{ text: 'x'.repeat(100) }] }))).toHaveLength(81)
  })
})
