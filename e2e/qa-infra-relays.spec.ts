/**
 * QA-Infra — app REAL (sem dev-seed) contra relays falsos locais.
 *
 *   npx playwright test -c e2e/qa-infra.config.ts qa-infra-relays
 *
 * `page.routeWebSocket(/^wss:\/\//)` intercepta TODO WebSocket wss:// do app
 * (os 3 seeds: relay.damus.io, nos.lol, relay.nostr.band) e liga cada um a
 * um `RelayCore` em memória (`e2e/qa-infra-relay.ts`). Nenhum byte vai para
 * a rede pública. Cada teste roda num BrowserContext limpo (OPFS novo).
 */
import { expect, test } from '@playwright/test'
import { SEEDS, boot, dismissOnboarding, fakeNet, feedText, post, publishViaUi, receivedTexts } from './qa-infra-helpers'


test.describe('QA-Infra · relays no app real', () => {
  test('PROVA leitura multi-relay + CONTRAPROVA assinatura inválida', async ({ page }) => {
    const net = await fakeNet(page, { 'relay.damus.io': 'honest', 'nos.lol': 'forger', 'relay.nostr.band': 'down' })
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
    // O feed mostra 1 card por vez; o contador "N eventos recebidos" conta o que
    // passou pela verificação do pool. 2 válidos (1 por relay) = 2; forjados = 0.
    await expect(page.getByRole('button', { name: /^2 eventos recebidos/ })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('heading', { name: /QA-INFRA-VALIDO-/ })).toBeVisible()
    // O relay forjador ENVIOU os eventos ruins (evidência)…
    const forgedSent = net.cores['nos.lol'].sent.filter((m) => m.includes(forged.id.slice(0, 8)) || m.includes(badSig.id.slice(0, 8)))
    test.info().annotations.push({ type: 'evidência', description: `forjados enviados pelo relay=${net.cores['nos.lol'].sent.filter((m) => m.startsWith('["EVENT"')).length - 1}` })
    await page.waitForTimeout(3000)
    await expect(page.getByRole('button', { name: /^2 eventos recebidos/ })).toBeVisible()
    void forgedSent
    const body = await feedText(page)
    expect(body).not.toContain('FORJADO-ADULTERADO')
    expect(body).not.toContain('QA-INFRA-SIG-ERRADA')
  })

  test('PROVA publish multi-relay: 3 relays honestos recebem; post volta pelo eco', async ({ page }) => {
    const net = await fakeNet(page, { 'relay.damus.io': 'honest', 'nos.lol': 'honest', 'relay.nostr.band': 'honest' })
    await boot(page)
    await publishViaUi(page, 'QA-INFRA-PUB-OK')
    for (const s of SEEDS) {
      await expect.poll(() => receivedTexts(net.cores[s]).join('|'), { timeout: 20_000 }).toContain('QA-INFRA-PUB-OK')
    }
    await expect.poll(() => feedText(page), { timeout: 30_000 }).toContain('QA-INFRA-PUB-OK')
  })

  test('PROVA redundância: 1 relay rejeita, 1 caído, 1 honesto → post publicado e visível', async ({ page }) => {
    const net = await fakeNet(page, { 'relay.damus.io': 'reject', 'nos.lol': 'honest', 'relay.nostr.band': 'down' })
    await boot(page)
    await publishViaUi(page, 'QA-INFRA-PUB-PARCIAL')
    await expect.poll(() => receivedTexts(net.cores['nos.lol']).join('|'), { timeout: 20_000 }).toContain('QA-INFRA-PUB-PARCIAL')
    await expect.poll(() => feedText(page), { timeout: 30_000 }).toContain('QA-INFRA-PUB-PARCIAL')
  })

  test('CONTRAPROVA: TODOS os relays rejeitam → app não avisa e o post some', async ({ page }) => {
    const net = await fakeNet(page, { 'relay.damus.io': 'reject', 'nos.lol': 'reject', 'relay.nostr.band': 'reject' })
    let dialogs = 0
    page.on('dialog', () => dialogs++)
    await boot(page)
    await publishViaUi(page, 'QA-INFRA-PUB-REJEITADO')
    // Os 3 relays receberam o EVENT e responderam OK false…
    for (const s of SEEDS) {
      await expect.poll(() => receivedTexts(net.cores[s]).join('|'), { timeout: 20_000 }).toContain('QA-INFRA-PUB-REJEITADO')
    }
    // …o compose fechou como sucesso (sem diálogo de erro)…
    await expect(page.getByPlaceholder(/escreva o que vai derivar/)).toBeHidden({ timeout: 15_000 })
    const alertVisible = await page.getByText(/falha ao publicar/i).isVisible().catch(() => false)
    // …e o post nunca aparece (não é gravado localmente; depende do eco).
    await page.waitForTimeout(8000)
    const body = await feedText(page)
    test.info().annotations.push({ type: 'evidência', description: `alert=${alertVisible} dialogs=${dialogs} postNoFeed=${body.includes('QA-INFRA-PUB-REJEITADO')}` })
    expect(alertVisible).toBe(false)
    expect(body).not.toContain('QA-INFRA-PUB-REJEITADO')
  })

  test('OFFLINE: post criado sem rede é perdido; ao voltar não há reenvio', async ({ page }) => {
    const net = await fakeNet(page, { 'relay.damus.io': 'honest', 'nos.lol': 'honest', 'relay.nostr.band': 'honest' })
    await boot(page)
    await expect.poll(() => net.sockets.length).toBeGreaterThanOrEqual(3)
    await net.cut()
    await publishViaUi(page, 'QA-INFRA-OFFLINE')
    await expect(page.getByPlaceholder(/escreva o que vai derivar/)).toBeHidden({ timeout: 20_000 })
    const alertVisible = await page.getByText(/falha ao publicar/i).isVisible().catch(() => false)
    net.restore()
    await page.waitForTimeout(20_000)
    const got = SEEDS.flatMap((s) => receivedTexts(net.cores[s])).filter((t) => t.includes('QA-INFRA-OFFLINE'))
    const body = await feedText(page)
    test.info().annotations.push({ type: 'evidência', description: `alert=${alertVisible} relaysReceberam=${got.length} noFeed=${body.includes('QA-INFRA-OFFLINE')}` })
    expect(alertVisible).toBe(false)
    expect(got.length).toBe(0)
  })

  test('RECONCILIAÇÃO: após queda, sync ao vivo não volta sozinha; reload recupera pelo cursor', async ({ page }) => {
    const net = await fakeNet(page, { 'relay.damus.io': 'honest', 'nos.lol': 'honest', 'relay.nostr.band': 'honest' })
    await boot(page)
    await expect.poll(() => net.sockets.length).toBeGreaterThanOrEqual(3)
    // Controle: com a rede de pé, evento ao vivo chega (servido em nova REQ? não — injetamos via store + nova sub).
    await net.cut()
    await page.waitForTimeout(2000)
    net.restore()
    const reqsBefore = SEEDS.map((s) => net.cores[s].reqs.length)
    const missed = post('QA-INFRA-DURANTE-QUEDA')
    for (const s of SEEDS) net.cores[s].store.set(missed.id, missed)
    await page.waitForTimeout(25_000)
    const reqsAfter = SEEDS.map((s) => net.cores[s].reqs.length)
    const liveBody = await feedText(page)
    test.info().annotations.push({
      type: 'evidência',
      description: `reqsAntes=${reqsBefore} reqsDepois=${reqsAfter} viuSemReload=${liveBody.includes('QA-INFRA-DURANTE-QUEDA')}`,
    })
    expect(reqsAfter).toEqual(reqsBefore) // ninguém re-assinou
    expect(liveBody).not.toContain('QA-INFRA-DURANTE-QUEDA')
    // Contraprova: reload → startSync com cursor → evento recuperado.
    await page.reload()
    await dismissOnboarding(page)
    await expect.poll(() => feedText(page), { timeout: 30_000 }).toContain('QA-INFRA-DURANTE-QUEDA')
  })
})
