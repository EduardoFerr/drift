/**
 * Captura de tela com conteúdo realista (redesign / de-para).
 *
 * Não é teste de regressão: só roda com DESIGN_CAPTURA=1.
 *   DESIGN_CAPTURA=1 QA_INFRA_MATCH=design-captura npx playwright test -c e2e/qa-infra.config.ts
 * Saída: DESIGN_OUT (padrão: test-results/design-captura).
 *
 * O relay local em memória é pré-carregado com `buildContent()` (8 pessoas,
 * 16 posts, DRIFT/SINK de várias cidades, comentários e follows); as imagens
 * vêm de e2e/fixtures/conteudo/img servidas como https://img.drift.test.
 */
import { test, expect, type Page } from '@playwright/test'
import { readFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fakeNet, dismissOnboarding, SEEDS } from './qa-infra-helpers'
import { buildContent, IMAGE_HOST } from './fixtures/conteudo-realista'

test.skip(process.env.DESIGN_CAPTURA !== '1', 'só sob demanda (DESIGN_CAPTURA=1)')

const OUT = process.env.DESIGN_OUT ?? 'test-results/design-captura'
const IMG = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'conteudo', 'img')

test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, actionTimeout: 8000 })

async function prepare(page: Page) {
  const net = await fakeNet(page, { 'relay.damus.io': 'honest', 'nos.lol': 'honest', 'relay.nostr.band': 'honest' })
  const { events } = buildContent()
  for (const s of SEEDS) for (const e of events) net.cores[s].store.set(e.id, e)
  // Registrada depois do fakeNet: a última rota vence.
  await page.route(`${IMAGE_HOST}/**`, async (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop() ?? ''
    try {
      await route.fulfill({
        status: 200,
        contentType: 'image/jpeg',
        headers: { 'cross-origin-resource-policy': 'cross-origin', 'access-control-allow-origin': '*' },
        body: readFileSync(join(IMG, name)),
      })
    } catch {
      await route.fulfill({ status: 404, body: '' })
    }
  })
  return net
}

test('captura das superfícies com conteúdo realista', async ({ page }) => {
  test.setTimeout(600_000)
  mkdirSync(OUT, { recursive: true })
  const log: string[] = []
  const shot = async (name: string, fn: () => Promise<unknown> = async () => {}, full = false) => {
    try {
      await fn()
      await page.waitForTimeout(1200)
      await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: full })
      log.push(`OK ${name}`)
    } catch (e) {
      log.push(`FAIL ${name} ${String(e).split('\n')[0]}`)
    }
  }
  const esc = async () => {
    for (let k = 0; k < 3; k++) {
      await page.keyboard.press('Escape')
      await page.waitForTimeout(200)
    }
  }
  const btn = (n: string | RegExp) => page.getByRole('button', { name: n }).first()
  const tab = (n: string) => page.getByRole('tab', { name: n }).or(page.getByRole('button', { name: n, exact: true })).first()

  await prepare(page)
  await page.goto('/')
  await shot('00-onboarding')
  await dismissOnboarding(page)
  await expect(page.locator('h2').first()).toBeVisible({ timeout: 60_000 })
  await page.waitForTimeout(5000)

  await shot('01-feed')
  for (let i = 1; i <= 6; i++) await shot(`01-feed-${i}`, async () => { await page.keyboard.press('ArrowDown'); await page.waitForTimeout(700) })
  await shot('02-subpost', async () => { await page.keyboard.press('ArrowRight') })
  for (const t of ['seguindo', 'em alta', 'contágio', 'global']) await shot(`03-tab-${t.replace(/\W/g, '')}`, async () => { await tab(t).click(); await page.waitForTimeout(2000) })

  const H: [string, string | RegExp][] = [
    ['10-acoes', 'abrir ações'],
    ['11-comentarios', 'abrir comentários'],
    ['12-mapa', /abrir mapa de propagação/],
    ['20-perfil', 'abrir perfil'],
    ['21-rede', /abrir modo de rede/],
    ['22-gps', /abrir granularidade de gps/],
    ['24-status', /abrir painel de status/],
    ['25-guia', /abrir guia/],
    ['30-compose', 'criar post'],
    ['40-config', /abrir config/],
  ]
  for (const [n, label] of H) {
    await shot(n, async () => { await btn(label).click() })
    await esc()
  }
  await shot('13-moderar', async () => { await btn('abrir ações').click(); await btn(/moderar/i).click() })
  await esc()
  await shot('14-chegou-por', async () => { await page.getByTestId('contagion-via').first().click() })
  await esc()
  await shot('50-desktop', async () => { await page.setViewportSize({ width: 1280, height: 800 }) })

  console.log(log.join('\n'))
  expect(log.filter((l) => l.startsWith('OK')).length).toBeGreaterThan(5)
})
