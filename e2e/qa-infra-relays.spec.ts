/**
 * QA-Infra — app REAL (sem dev-seed) contra relays falsos locais.
 *
 *   npx playwright test -c e2e/qa-infra.config.ts qa-infra-relays
 *
 * `page.routeWebSocket(/^wss:\/\//)` intercepta TODO WebSocket wss:// do app
 * (os 3 seeds: relay.damus.io, nos.lol, relay.primal.net) e liga cada um a
 * um `RelayCore` em memória (`e2e/qa-infra-relay.ts`). Nenhum byte vai para
 * a rede pública. Cada teste roda num BrowserContext limpo (OPFS novo).
 */
import { expect, test } from '@playwright/test'
import { SEEDS, boot, dismissOnboarding, fakeNet, feedText, post, publishViaUi, receivedTexts } from './qa-infra-helpers'
import { openDiagnostic, outboxIndicator, outboxList } from './v31-ui'

/** Contador "Eventos recebidos nesta sessão" (Diagnóstico, v3.1). */
const received = (n: number) => new RegExp(`Eventos recebidos nesta sessão\\s*${n}(?!\\d)`)


test.describe('QA-Infra · relays no app real', () => {
  test('PROVA leitura multi-relay + CONTRAPROVA assinatura inválida', async ({ page }) => {
    const net = await fakeNet(page, { 'relay.damus.io': 'honest', 'nos.lol': 'forger', 'relay.primal.net': 'down' })
    const ok = post('QA-INFRA-VALIDO-damus')
    net.cores['relay.damus.io'].store.set(ok.id, ok)
    const ok2 = post('QA-INFRA-VALIDO-noslol')
    net.cores['nos.lol'].store.set(ok2.id, ok2)
    const real = post('QA-INFRA-FORJADO')
    const forged = { ...real, content: real.content.replace('FORJADO', 'FORJADO-ADULTERADO') }
    const badSig = { ...post('QA-INFRA-SIG-ERRADA'), sig: ok.sig }
    net.cores['nos.lol'].forged.push(forged, badSig)

    await boot(page)
    // Cada relay vivo recebeu as 3 REQs de sync (kinds Drift, NIP-22, NIP-03).
    await expect.poll(() => net.cores['relay.damus.io'].reqs.length).toBeGreaterThanOrEqual(3)
    await expect.poll(() => net.cores['nos.lol'].reqs.length).toBeGreaterThanOrEqual(3)
    // O feed mostra 1 card por vez; o contador "Eventos recebidos nesta sessão"
    // (Diagnóstico) conta o que passou pela verificação do pool. 2 válidos
    // (1 por relay) = 2; forjados = 0.
    await expect(page.getByRole('heading', { name: /QA-INFRA-VALIDO-/ })).toBeVisible({ timeout: 30_000 })
    const diag = await openDiagnostic(page)
    await expect(diag).toContainText(received(2), { timeout: 30_000 })
    // O relay forjador ENVIOU os eventos ruins (evidência)…
    const forgedSent = net.cores['nos.lol'].sent.filter((m) => m.includes(forged.id.slice(0, 8)) || m.includes(badSig.id.slice(0, 8)))
    test.info().annotations.push({ type: 'evidência', description: `forjados enviados pelo relay=${net.cores['nos.lol'].sent.filter((m) => m.startsWith('["EVENT"')).length - 1}` })
    await page.waitForTimeout(3000)
    await expect(diag).toContainText(received(2))
    void forgedSent
    const body = await feedText(page)
    expect(body).not.toContain('FORJADO-ADULTERADO')
    expect(body).not.toContain('QA-INFRA-SIG-ERRADA')
  })

  test('PROVA publish multi-relay: 3 relays honestos recebem; post volta pelo eco', async ({ page }) => {
    const net = await fakeNet(page, { 'relay.damus.io': 'honest', 'nos.lol': 'honest', 'relay.primal.net': 'honest' })
    await boot(page)
    await publishViaUi(page, 'QA-INFRA-PUB-OK')
    for (const s of SEEDS) {
      await expect.poll(() => receivedTexts(net.cores[s]).join('|'), { timeout: 20_000 }).toContain('QA-INFRA-PUB-OK')
    }
    await expect.poll(() => feedText(page), { timeout: 30_000 }).toContain('QA-INFRA-PUB-OK')
    // CONTRAPROVA (issue #5): publicado → nada na fila, sem indicador.
    await expect(outboxIndicator(page)).toHaveCount(0)
  })

  test('PROVA redundância: 1 relay rejeita, 1 caído, 1 honesto → post publicado e visível', async ({ page }) => {
    const net = await fakeNet(page, { 'relay.damus.io': 'reject', 'nos.lol': 'honest', 'relay.primal.net': 'down' })
    await boot(page)
    await publishViaUi(page, 'QA-INFRA-PUB-PARCIAL')
    await expect.poll(() => receivedTexts(net.cores['nos.lol']).join('|'), { timeout: 20_000 }).toContain('QA-INFRA-PUB-PARCIAL')
    await expect.poll(() => feedText(page), { timeout: 30_000 }).toContain('QA-INFRA-PUB-PARCIAL')
  })

  test('CONTRAPROVA (INF-2 corrigido): TODOS os relays rejeitam → post vai para a fila e o indicador mostra 1 pendente', async ({ page }) => {
    const net = await fakeNet(page, { 'relay.damus.io': 'reject', 'nos.lol': 'reject', 'relay.primal.net': 'reject' })
    await boot(page)
    await publishViaUi(page, 'QA-INFRA-PUB-REJEITADO')
    // Os 3 relays receberam o EVENT e responderam OK false…
    for (const s of SEEDS) {
      await expect.poll(() => receivedTexts(net.cores[s]).join('|'), { timeout: 20_000 }).toContain('QA-INFRA-PUB-REJEITADO')
    }
    // …o app avisa que o post ficou pendente (issue #5)…
    await expect(page.getByText(/ficou na fila de reenvio/i).first()).toBeVisible({ timeout: 20_000 })
    await page.getByRole('button', { name: /^ok$/i }).first().click().catch(() => {})
    // …e o indicador mostra 1 pendente; o post não finge estar no feed.
    await expect(outboxIndicator(page, 1)).toBeVisible()
    expect(await feedText(page)).not.toContain('QA-INFRA-PUB-REJEITADO')
  })

  test('OFFLINE (INF-3 corrigido, issue #5): post sem rede vai para a fila; ao voltar a rede é reenviado e o indicador some', async ({ page }) => {
    const net = await fakeNet(page, { 'relay.damus.io': 'honest', 'nos.lol': 'honest', 'relay.primal.net': 'honest' })
    await boot(page)
    await expect.poll(() => net.sockets.length).toBeGreaterThanOrEqual(3)
    await net.cut()
    await publishViaUi(page, 'QA-INFRA-OFFLINE')
    await expect(page.getByText(/ficou na fila de reenvio/i).first()).toBeVisible({ timeout: 30_000 })
    await page.getByRole('button', { name: /^ok$/i }).first().click().catch(() => {})
    const indicator = outboxIndicator(page, 1)
    await expect(indicator).toBeVisible()
    // A fila mostra o post e o último erro.
    await indicator.click()
    await expect(outboxList(page)).toContainText('QA-INFRA-OFFLINE')
    await page.keyboard.press('Escape')
    // Rede volta: o reenvio automático (≤ 30 s) entrega o MESMO evento.
    net.restore()
    await expect
      .poll(() => SEEDS.flatMap((s) => receivedTexts(net.cores[s])).filter((t) => t.includes('QA-INFRA-OFFLINE')).length, { timeout: 60_000 })
      .toBeGreaterThan(0)
    await expect(indicator).toBeHidden({ timeout: 20_000 })
    await expect.poll(() => feedText(page), { timeout: 30_000 }).toContain('QA-INFRA-OFFLINE')
    // Sem duplicata: todos os relays guardaram o mesmo id.
    const ids = new Set(SEEDS.flatMap((s) => [...net.cores[s].store.values()].filter((e) => e.content.includes('QA-INFRA-OFFLINE')).map((e) => e.id)))
    expect(ids.size).toBe(1)
  })

  test('RECONCILIAÇÃO (INF-5 corrigido): após queda, a sync ao vivo volta sozinha e traz o que perdeu', async ({ page }) => {
    const net = await fakeNet(page, { 'relay.damus.io': 'honest', 'nos.lol': 'honest', 'relay.primal.net': 'honest' })
    await boot(page)
    await expect.poll(() => net.sockets.length).toBeGreaterThanOrEqual(3)
    await net.cut()
    await page.waitForTimeout(2000)
    net.restore()
    const reqsBefore = SEEDS.map((s) => net.cores[s].reqs.length)
    const missed = post('QA-INFRA-DURANTE-QUEDA')
    for (const s of SEEDS) net.cores[s].store.set(missed.id, missed)
    // PROVA: o pool reconecta (backoff ~10 s) e reassina sem reload…
    await expect
      .poll(() => SEEDS.reduce((n, s, i) => n + (net.cores[s].reqs.length - reqsBefore[i]!), 0), { timeout: 40_000 })
      .toBeGreaterThan(0)
    // …e o evento publicado durante a queda aparece no feed.
    await expect.poll(() => feedText(page), { timeout: 40_000 }).toContain('QA-INFRA-DURANTE-QUEDA')
  })
})
