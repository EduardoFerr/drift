/**
 * QA-F1 / INF-2: quando nenhum relay aceita o post, `createPost` precisa
 * FALHAR (o caller avisa e preserva o texto), em vez de voltar como
 * sucesso. Em dev-seed (publish hermético) ok=0 é proposital e não falha.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'

const { publishMock, hermeticMock } = vi.hoisted(() => ({
  publishMock: vi.fn(),
  hermeticMock: vi.fn(() => false),
}))

vi.mock('../src/lib/nostr', () => ({
  signDriftEvent: vi.fn(async (input: { kind: number; tags: string[][]; content: string }) => ({
    id: '0'.repeat(64),
    pubkey: 'a'.repeat(64),
    created_at: 1714000000,
    kind: input.kind,
    tags: input.tags,
    content: input.content,
    sig: 'f'.repeat(128),
  })),
  publishToRelays: (...args: unknown[]) => publishMock(...args),
  isHermeticPublish: () => hermeticMock(),
}))

import { createPost, PublishFailedError } from '../src/lib/protocol'

const input = { subposts: [{ type: 'text' as const, text: 'oi' }] }

beforeEach(() => {
  publishMock.mockReset()
  hermeticMock.mockReset().mockReturnValue(false)
})

describe('createPost × resultado do publish', () => {
  it('PROVA: 1 relay aceitou → resolve com o evento', async () => {
    publishMock.mockResolvedValue({
      ok: 1,
      failed: 1,
      perRelay: [
        { url: 'wss://a', ok: true },
        { url: 'wss://b', ok: false, error: 'blocked' },
      ],
    })
    const ev = await createPost(input as never)
    expect(ev.kind).toBe(9078)
  })

  it('CONTRAPROVA: todos rejeitaram → PublishFailedError com os motivos', async () => {
    publishMock.mockResolvedValue({
      ok: 0,
      failed: 2,
      perRelay: [
        { url: 'wss://a', ok: false, error: 'blocked: spam' },
        { url: 'wss://b', ok: false, error: 'connection failure' },
      ],
    })
    const err = await createPost(input as never).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(PublishFailedError)
    expect((err as Error).message).toContain('blocked: spam')
    expect((err as PublishFailedError).event.kind).toBe(9078)
  })

  it('CONTRAPROVA: nenhum relay de escrita → falha', async () => {
    publishMock.mockResolvedValue({ ok: 0, failed: 0, perRelay: [] })
    await expect(createPost(input as never)).rejects.toThrow('nenhum relay de escrita')
  })

  it('dev-seed hermético: ok=0 não é falha', async () => {
    hermeticMock.mockReturnValue(true)
    publishMock.mockResolvedValue({ ok: 0, failed: 0, perRelay: [] })
    await expect(createPost(input as never)).resolves.toBeDefined()
  })
})
