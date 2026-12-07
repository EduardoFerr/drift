/**
 * QA-Infra — o app funciona SEM a Vercel (build servido por um servidor estático local).
 *
 *   npm run build   (ou um build reproduzível copiado para dist/)
 *   QA_INFRA_STATIC=1 QA_INFRA_DIST=<pasta> npx playwright test -c e2e/qa-infra.config.ts qa-infra-static
 *
 * Só roda com QA_INFRA_STATIC=1 (a config troca o webServer pelo
 * `e2e/qa-infra-static-server.mjs`, que aplica os headers do vercel.json).
 */
import { expect, test } from '@playwright/test'
import { boot, dismissOnboarding, fakeNet, feedText, post, publishViaUi, receivedTexts } from './qa-infra-helpers'

test.skip(process.env.QA_INFRA_STATIC !== '1', 'só no modo build estático (QA_INFRA_STATIC=1)')

test.describe('QA-Infra · build estático local (sem Vercel)', () => {
  test('PROVA: boota isolado, publica e lê via relays, sem depender da Vercel', async ({ page }) => {
    const hosts = new Set<string>()
    page.on('request', (r) => {
      const u = new URL(r.url())
      if (u.protocol.startsWith('http')) hosts.add(u.host)
    })
    const net = await fakeNet(page, { 'relay.damus.io': 'honest', 'nos.lol': 'honest', 'relay.nostr.band': 'down' })
    const p = post('QA-INFRA-STATIC-LEITURA')
    net.cores['relay.damus.io'].store.set(p.id, p)
    await boot(page)
    expect(await page.evaluate(() => window.crossOriginIsolated)).toBe(true)
    await expect(page.getByRole('heading', { name: 'QA-INFRA-STATIC-LEITURA' })).toBeVisible({ timeout: 30_000 })
    await publishViaUi(page, 'QA-INFRA-STATIC-PUB')
    await expect.poll(() => receivedTexts(net.cores['nos.lol']).join('|'), { timeout: 20_000 }).toContain('QA-INFRA-STATIC-PUB')
    // Feed mostra 1 card por vez: o eco do próprio post aparece como 2º evento recebido.
    await expect(page.getByRole('button', { name: /^2 eventos recebidos/ })).toBeVisible({ timeout: 30_000 })
    test.info().annotations.push({ type: 'evidência', description: `hosts http(s) pedidos=${[...hosts].join(',')} · externos=${[...new Set(net.external)].join(',')}` })
    // Nenhum pedido a domínio da Vercel / do deploy oficial: o app roda inteiro do host local.
    expect([...hosts].filter((h) => /vercel|drift\./i.test(h))).toEqual([])
  })

  test.describe('com Service Worker', () => {
    test.use({ serviceWorkers: 'allow' })

    // ESPERADO (falha hoje): o precache do Workbox (vite.config.ts → globPatterns)
    // não inclui assets/vendor-*.js, assets/nostr-extras-*.js nem assets/sqlite3-*.wasm,
    // e não há runtimeCaching para eles. Offline, o SW entrega index.html mas os
    // chunks modulepreload falham (ERR_INTERNET_DISCONNECTED) → tela preta.
    // Quando corrigirem, este teste passa a "passar inesperadamente": tire o test.fail().
    test('ESPERADO (falha hoje) offline-first: depois de 1 visita, o app abre SEM rede e mostra o que já tinha', async ({ page, context }) => {
      test.fail()
      const logs: string[] = []
      page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`${m.type()}: ${m.text().slice(0, 200)}`) })
      page.on('pageerror', (e) => logs.push(`pageerror: ${e.message.slice(0, 200)}`))
      page.on('requestfailed', (r) => logs.push(`reqfail: ${r.url().slice(-80)} ${r.failure()?.errorText}`))
      test.info().annotations.push({ type: 'logs', description: '' })
      const flush = () => { test.info().annotations[test.info().annotations.length - 1]!.description = logs.slice(-25).join(' || ') }
      page.on('close', flush)
      const net = await fakeNet(page, { 'relay.damus.io': 'honest', 'nos.lol': 'honest', 'relay.nostr.band': 'honest' })
      const p = post('QA-INFRA-ANTES-DO-OFFLINE')
      net.cores['relay.damus.io'].store.set(p.id, p)
      try {
      await test.step('1ª visita online', async () => {
      await boot(page)
      await expect(page.getByRole('heading', { name: 'QA-INFRA-ANTES-DO-OFFLINE' })).toBeVisible({ timeout: 30_000 })
      })
      await page.waitForFunction(async () => !!(await navigator.serviceWorker?.ready)?.active, null, { timeout: 30_000 })
      await test.step('reload online com SW controlando', async () => {
        await page.reload()
        await dismissOnboarding(page)
      })
      await net.cut()
      await context.setOffline(true)
      await test.step('reload OFFLINE', async () => {
        await page.reload()
        await dismissOnboarding(page)
        await expect(page.getByRole('heading', { name: 'QA-INFRA-ANTES-DO-OFFLINE' })).toBeVisible({ timeout: 30_000 })
      })
      await context.setOffline(false)
      } finally { flush() }
    })
  })

  test('CONTRAPROVA: sem Service Worker, recarregar offline não abre o app', async ({ page, context }) => {
    await fakeNet(page, { 'relay.damus.io': 'honest', 'nos.lol': 'honest', 'relay.nostr.band': 'honest' })
    await boot(page)
    await context.setOffline(true)
    const err = await page.reload().then(() => null, (e: Error) => e.message)
    test.info().annotations.push({ type: 'evidência', description: `reload offline sem SW → ${err}` })
    expect(err).toMatch(/ERR_INTERNET_DISCONNECTED|net::/)
    await context.setOffline(false)
  })
})
