/**
 * QA-Infra — helpers compartilhados pelos specs `e2e/qa-infra-*.spec.ts`:
 * rede falsa de relays (routeWebSocket), eventos de teste, boot e publish via UI.
 */
import { expect, type Page, type WebSocketRoute } from '@playwright/test'
import { finalizeEvent, generateSecretKey } from 'nostr-tools/pure'
import { attachToRoute, createRelayCore, type RelayCore, type RelayMode } from './qa-infra-relay'

export const SEEDS = ['relay.damus.io', 'nos.lol', 'relay.primal.net'] as const
export type Seed = (typeof SEEDS)[number]

export interface Net {
  cores: Record<Seed, RelayCore>
  sockets: WebSocketRoute[]
  /** Pedidos HTTP(S) a hosts externos (todos bloqueados/respondidos localmente). */
  external: string[]
  /** Derruba todas as conexões abertas e recusa as novas ("rede caiu"). */
  cut(): Promise<void>
  /** Volta a aceitar conexões com os modos dados. */
  restore(modes?: Partial<Record<Seed, RelayMode>>): void
}

export async function fakeNet(page: Page, modes: Record<Seed, RelayMode>): Promise<Net> {
  const cores = Object.fromEntries(SEEDS.map((s) => [s, createRelayCore(s, modes[s])])) as Record<Seed, RelayCore>
  const sockets: WebSocketRoute[] = []
  const external: string[] = []
  let offline = false
  // Hermético: nada de HTTP(S) para fora. Pré-probe/NIP-11 dos relays recebe
  // um NIP-11 falso; qualquer outro host externo é abortado e registrado.
  await page.route(/^https?:\/\/(?!localhost[:/]|127\.0\.0\.1[:/])/, async (route) => {
    const u = new URL(route.request().url())
    external.push(u.host + u.pathname)
    if ((SEEDS as readonly string[]).includes(u.host) && !offline) {
      await route.fulfill({ status: 200, contentType: 'application/nostr+json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ name: `fake ${u.host}` }) })
    } else {
      await route.abort('internetdisconnected')
    }
  })
  await page.routeWebSocket(/^wss:\/\//, (ws) => {
    const host = new URL(ws.url()).host as Seed
    const core = cores[host]
    if (!core || offline) {
      void ws.close({ code: 1011, reason: 'qa-infra: desconhecido/offline' })
      return
    }
    sockets.push(ws)
    attachToRoute(ws, core)
  })
  return {
    cores,
    sockets,
    external,
    async cut() {
      offline = true
      for (const s of sockets.splice(0)) await s.close({ code: 1006, reason: 'qa-infra cut' }).catch(() => {})
    },
    restore(m = {}) {
      offline = false
      for (const [k, v] of Object.entries(m)) cores[k as Seed].mode = v as RelayMode
    },
  }
}

const stranger = generateSecretKey()
export function post(text: string, sk = stranger) {
  return finalizeEvent(
    {
      kind: 9078,
      created_at: Math.floor(Date.now() / 1000) - 60,
      tags: [
        ['drift-version', '1'],
        ['client', 'qa-infra'],
      ],
      content: JSON.stringify({ subposts: [{ id: 's0', type: 'text', text, imageUrl: null, order: 0 }] }),
    },
    sk,
  )
}

export async function boot(page: Page) {
  await page.goto('/')
  await dismissOnboarding(page)
}

export async function dismissOnboarding(page: Page) {
  // v3.1: o onboarding é um dialog nomeado pelo título da tela; "Pular" em todas.
  const skip = page.getByRole('dialog').getByRole('button', { name: 'Pular', exact: true })
  const create = page.getByRole('button', { name: 'Novo drift' })
  await expect(skip.or(create).first()).toBeVisible({ timeout: 60_000 })
  if (await skip.isVisible().catch(() => false)) await skip.click()
  await expect(create).toBeVisible({ timeout: 30_000 })
}

export async function publishViaUi(page: Page, text: string) {
  await page.getByRole('button', { name: 'Novo drift' }).click()
  await page.getByRole('dialog', { name: 'Novo drift' }).getByRole('textbox').first().fill(text)
  await page.getByRole('button', { name: /^publicar/i }).first().click()
  // Pode existir passo de revisão/confirmação; clica de novo se aparecer.
  const again = page.getByRole('button', { name: /^publicar/i })
  if (await again.first().isVisible({ timeout: 1500 }).catch(() => false)) await again.first().click().catch(() => {})
}

export const feedText = (page: Page) => page.locator('body').innerText()
export const receivedTexts = (c: RelayCore) => c.received.map((e) => String(e.content))
