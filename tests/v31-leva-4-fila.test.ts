// @vitest-environment jsdom
/**
 * Redesign v3.1 — leva 4 · Fila de reenvio (F72–F78; tela 12).
 *
 * Prova: sem rede o item assinado entra na fila; a rede volta → sai
 * sozinho; a tela Fila mostra os itens (Post/Drift/Comentário, "há N min")
 * com "Tentar agora" e "Descartar" (descartar confirma).
 * Contraprova: N = 0 → o indicador não existe e a tela diz que está vazia;
 * nunca sai duplicado (reenvio usa o mesmo evento e não roda em paralelo);
 * descartar cancelado mantém o item.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react'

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
  confirm: vi.fn(),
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
  publishToRelays: (...a: unknown[]) => H.publish(...a),
  isHermeticPublish: () => false,
}))
vi.mock('../src/lib/dialog', () => ({
  dialog: { confirm: (...a: unknown[]) => H.confirm(...a), alert: vi.fn(), prompt: vi.fn() },
}))

import { enqueue, flushOutbox, startOutbox, useOutboxStore, __resetOutboxForTests } from '../src/lib/outbox'
import {
  OutboxScreen,
  outboxKindInfo,
  outboxBannerText,
  queuedAgo,
  openOutboxScreen,
  OUTBOX_LAYER_ID,
} from '../src/components/Outbox/OutboxScreen'
import { OutboxIndicator } from '../src/components/Outbox/OutboxIndicator'
import { useLayerStack, clearLayers } from '../src/lib/layer-stack'

const OK = { ok: 1, failed: 0, perRelay: [{ url: 'wss://a', ok: true }] }
const FAIL = { ok: 0, failed: 1, perRelay: [{ url: 'wss://a', ok: false, error: 'offline' }] }

function ev(id: string, kind = 9078, text = `post ${id}`) {
  return {
    id: id.padEnd(64, '0'),
    pubkey: 'a'.repeat(64),
    created_at: 1714000000,
    kind,
    tags: [],
    content: kind === 9078 ? JSON.stringify({ subposts: [{ type: 'text', text }] }) : text,
    sig: 'f'.repeat(128),
  }
}

beforeEach(async () => {
  // Arquivo roda em jsdom (ambiente "client" do Vite). Ali o Vitest só
  // externaliza os built-ins listados em `module.builtinModules` do Node em
  // execução — e no Node 22 essa lista NÃO inclui módulos só-com-prefixo
  // (`node:sqlite`, `node:test`). Um `import('node:sqlite')` estático vira
  // "Cannot bundle Node.js built-in" no CI (Node 22). `getBuiltinModule`
  // carrega em runtime, sem passar pelo resolver do Vite.
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
  H.conn = new DatabaseSync(':memory:') as never
  H.conn!.exec(readFileSync(join(__dirname, '../src/lib/schema.sql'), 'utf8'))
  __resetOutboxForTests()
  H.publish.mockReset()
  H.confirm.mockReset()
  clearLayers()
})
afterEach(() => {
  cleanup()
  __resetOutboxForTests()
})

describe('leva 4 · fila — prova', () => {
  it('offline: o item assinado entra na fila; a rede volta → sai sozinho', async () => {
    await enqueue(ev('1') as never, 'offline')
    expect(useOutboxStore.getState().items).toHaveLength(1)
    H.publish.mockResolvedValue(FAIL)
    await startOutbox()
    await flushOutbox() // boot tenta e falha: continua na fila
    expect(useOutboxStore.getState().items).toHaveLength(1)
    H.publish.mockResolvedValue(OK)
    await act(async () => {
      window.dispatchEvent(new Event('online'))
      await flushOutbox()
    })
    expect(useOutboxStore.getState().items).toHaveLength(0)
  })

  it('tela Fila: itens com tipo, tempo, "Tentar agora" e "Descartar"', async () => {
    await enqueue(ev('1', 9078, 'A feira da Ceilândia abre às 6h') as never, 'offline')
    await enqueue(ev('2', 1111, 'Verdade. Amanhã volto 10 min antes.') as never, 'offline')
    render(createElement(OutboxScreen, { onClose: vi.fn() }))
    expect(screen.getByRole('heading', { name: 'Fila de reenvio' })).toBeTruthy()
    expect(screen.getByText('Post')).toBeTruthy()
    expect(screen.getByText('Comentário')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Tentar agora' })).toHaveLength(2)
    expect(screen.getAllByRole('button', { name: 'Descartar' })).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'Tentar tudo agora' })).toBeTruthy()
    expect(document.body.textContent).toContain('Um item nunca sai duas vezes.')
  })

  it('descartar confirma antes e, confirmado, tira da fila', async () => {
    await enqueue(ev('1') as never, 'offline')
    H.confirm.mockResolvedValue(true)
    render(createElement(OutboxScreen, { onClose: vi.fn() }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Descartar' }))
    })
    expect(H.confirm).toHaveBeenCalledTimes(1)
    expect(useOutboxStore.getState().items).toHaveLength(0)
  })

  it('rótulos e textos da tela', () => {
    expect(outboxKindInfo(9078).label).toBe('Post')
    expect(outboxKindInfo(9079).label).toBe('Drift')
    expect(outboxKindInfo(1111).label).toBe('Comentário')
    expect(outboxBannerText(3, false)).toBe('Sem conexão · 3 itens na fila')
    expect(outboxBannerText(1, true)).toBe('1 item na fila')
    expect(queuedAgo(Date.now() - 4 * 60_000)).toBe('há 4 min')
  })

  it('indicador com fila abre a tela Fila (camada)', async () => {
    await enqueue(ev('1') as never, 'offline')
    render(createElement(OutboxIndicator))
    fireEvent.click(screen.getByRole('button', { name: /1 item na fila de reenvio/ }))
    expect(useLayerStack.getState().layers.map((l) => l.id)).toEqual([OUTBOX_LAYER_ID])
    openOutboxScreen() // de novo: não empilha duas
    expect(useLayerStack.getState().layers).toHaveLength(1)
  })
})

describe('leva 4 · fila — contraprova', () => {
  it('N = 0: o indicador não existe', () => {
    const { container } = render(createElement(OutboxIndicator))
    expect(container.innerHTML).toBe('')
  })

  it('N = 0: a tela não lista nada nem oferece "Tentar tudo agora"', () => {
    render(createElement(OutboxScreen, { onClose: vi.fn() }))
    expect(screen.getByText('A fila está vazia.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Tentar tudo agora' })).toBeNull()
  })

  it('nunca sai duplicado: reenvios simultâneos publicam o item uma vez', async () => {
    const e = ev('9')
    await enqueue(e as never, 'offline')
    let resolve!: (v: unknown) => void
    H.publish.mockImplementation(() => new Promise((r) => (resolve = r)))
    const a = flushOutbox()
    const b = flushOutbox(e.id) // "Tentar agora" durante o reenvio automático
    await vi.waitFor(() => expect(H.publish).toHaveBeenCalled())
    resolve(OK)
    await Promise.all([a, b])
    expect(H.publish).toHaveBeenCalledTimes(1)
    expect(H.publish.mock.calls[0]![0]).toEqual(e)
    expect(useOutboxStore.getState().items).toHaveLength(0)
  })

  it('descartar cancelado mantém o item', async () => {
    await enqueue(ev('1') as never, 'offline')
    H.confirm.mockResolvedValue(false)
    render(createElement(OutboxScreen, { onClose: vi.fn() }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Descartar' }))
    })
    expect(useOutboxStore.getState().items).toHaveLength(1)
  })
})
