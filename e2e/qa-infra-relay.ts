/**
 * QA-Infra — relay Nostr em memória, com "personalidades" adversariais.
 *
 * Arquivo de TESTE (sessão QA-Infra). Não é código de produção.
 *
 * Usado de dois jeitos:
 *  1. Node (vitest): `startWsRelay()` sobe um WebSocketServer real (pacote
 *     `ws`) numa porta local — o `SimplePool` do nostr-tools fala com ele
 *     por TCP de verdade.
 *  2. Browser (Playwright): `attachToRoute(route, core)` liga o mesmo núcleo
 *     a `page.routeWebSocket('wss://relay.damus.io', …)` — o app acha que
 *     fala com o relay público, mas nenhum byte sai da máquina.
 *
 * Modos (`RelayMode`):
 *  - `honest`   aceita EVENT (OK true), guarda, serve REQ + EOSE.
 *  - `reject`   responde OK false ("blocked: qa-infra") e não guarda.
 *  - `silent`   recebe EVENT e nunca responde OK (timeout do cliente).
 *  - `liar`     responde OK true mas NÃO guarda (mente sobre persistência).
 *  - `forger`   serve, além dos eventos guardados, `forged` (assinatura inválida).
 *  - `down`     recusa a conexão (só no modo Node: servidor não sobe;
 *               no Playwright: `route.close()`).
 */

import { matchFilters, type Filter } from 'nostr-tools'

export type RelayMode = 'honest' | 'reject' | 'silent' | 'liar' | 'forger' | 'down'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type NostrEvent = any

export interface RelayCore {
  name: string
  mode: RelayMode
  /** Eventos guardados (id → evento). */
  store: Map<string, NostrEvent>
  /** Todo EVENT recebido (mesmo os rejeitados) — evidência de que o cliente tentou. */
  received: NostrEvent[]
  /** Todo REQ recebido — [subId, ...filters]. */
  reqs: unknown[][]
  /** Eventos extras servidos no modo `forger`. */
  forged: NostrEvent[]
  /** Mensagens enviadas ao cliente (debug/evidência). */
  sent: string[]
  handle(raw: string, send: (msg: string) => void): void
}

export function createRelayCore(name: string, mode: RelayMode = 'honest', seed: NostrEvent[] = []): RelayCore {
  const store = new Map<string, NostrEvent>()
  for (const e of seed) store.set(e.id, e)
  // Assinaturas vivas: conexão (função send) → subId → filtros.
  const live = new Map<(m: string) => void, Map<string, Filter[]>>()
  const push = (ev: NostrEvent) => {
    for (const [snd, subs] of live) {
      for (const [subId, filters] of subs) {
        if (matchFilters(filters, ev)) snd(JSON.stringify(['EVENT', subId, ev]))
      }
    }
  }
  const core: RelayCore = {
    name,
    mode,
    store,
    received: [],
    reqs: [],
    forged: [],
    sent: [],
    handle(raw, rawSend) {
      const send = (m: string) => {
        core.sent.push(m.slice(0, 120))
        rawSend(m)
      }
      let msg: unknown[]
      try {
        msg = JSON.parse(raw)
      } catch {
        send(JSON.stringify(['NOTICE', 'invalid json']))
        return
      }
      if (!Array.isArray(msg)) return
      const [type, ...rest] = msg as [string, ...unknown[]]
      if (type === 'EVENT') {
        const ev = rest[0] as NostrEvent
        core.received.push(ev)
        switch (core.mode) {
          case 'reject':
            send(JSON.stringify(['OK', ev.id, false, 'blocked: qa-infra reject']))
            return
          case 'silent':
            return
          case 'liar':
            send(JSON.stringify(['OK', ev.id, true, '']))
            return
          default:
            store.set(ev.id, ev)
            send(JSON.stringify(['OK', ev.id, true, '']))
            push(ev)
            return
        }
      }
      if (type === 'REQ') {
        const [subId, ...filters] = rest as [string, ...Filter[]]
        core.reqs.push([subId, ...filters])
        if (!live.has(rawSend)) live.set(rawSend, new Map())
        live.get(rawSend)!.set(subId, filters)
        const pool = [...store.values(), ...(core.mode === 'forger' ? core.forged : [])]
        for (const ev of pool) {
          if (matchFilters(filters, ev)) send(JSON.stringify(['EVENT', subId, ev]))
        }
        send(JSON.stringify(['EOSE', subId]))
        return
      }
      if (type === 'CLOSE') {
        live.get(rawSend)?.delete(rest[0] as string)
        return
      }
      // AUTH / COUNT: ignora silenciosamente.
    },
  }
  return core
}

// ─── Node: servidor WebSocket real ──────────────────────────────────

export interface WsRelay {
  url: string
  core: RelayCore
  close(): Promise<void>
}

export async function startWsRelay(core: RelayCore, port = 0): Promise<WsRelay> {
  const { WebSocketServer } = await import('ws')
  const wss = new WebSocketServer({ port, host: '127.0.0.1' })
  await new Promise<void>((r) => wss.once('listening', () => r()))
  wss.on('connection', (sock) => {
    const send = (m: string) => sock.send(m)
    sock.on('message', (data) => core.handle(String(data), send))
  })
  const addr = wss.address() as { port: number }
  return {
    url: `ws://127.0.0.1:${addr.port}`,
    core,
    close: () =>
      new Promise<void>((r) => {
        for (const c of wss.clients) c.terminate()
        wss.close(() => r())
      }),
  }
}

/** Porta TCP livre que NINGUÉM escuta — simula relay fora do ar. */
export async function deadRelayUrl(): Promise<string> {
  const net = await import('node:net')
  const port = await new Promise<number>((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const p = (s.address() as { port: number }).port
      s.close(() => resolve(p))
    })
  })
  return `ws://127.0.0.1:${port}`
}

// ─── Browser: ligação ao routeWebSocket do Playwright ───────────────

interface WebSocketRouteLike {
  onMessage(handler: (message: string | Buffer) => void): void
  send(message: string): void
  close(opts?: { code?: number; reason?: string }): Promise<void> | void
}

export function attachToRoute(ws: WebSocketRouteLike, core: RelayCore): void {
  if (core.mode === 'down') {
    void ws.close({ code: 1011, reason: 'qa-infra down' })
    return
  }
  const send = (out: string) => ws.send(out)
  ws.onMessage((m) => core.handle(String(m), send))
}
