/**
 * QA-Infra — diagnóstico da falha de `p2p-helia.spec.ts` (§16, "Grace pina →
 * Alice offline → Heidi via malha"), repassada pela sessão QA.
 *
 *   npx playwright test -c e2e/qa-infra.config.ts qa-infra-p2p
 *
 * Hipótese: em `src/lib/dev-seed/mock-helia.ts`, `addBlob()` só grava no Map
 * local e NÃO chama `ensureChannel()`. A página da Alice (autora) nunca
 * escuta o BroadcastChannel → o `request` da Grace não tem resposta → timeout
 * de 1 s. Falha do MOCK, não do Helia real nem do conceito §16.
 *
 * PROVA da hipótese (rodada 1): com o fluxo original, a falha era no passo
 * Alice→Grace. CONTRAPROVA: se a página da Alice abrir o canal (via
 * `pinBlob`, que anuncia), o resto do cenário §16 passa — inclusive Heidi
 * buscando da Grace com a Alice já fechada.
 *
 * CORRIGIDO (INF-9): `addBlob()` agora chama `ensureChannel()`. O primeiro
 * teste virou a prova da correção — só `addBlob`, sem `pinBlob`, e a Grace
 * busca da Alice — e mantém a contraprova honesta: CID que ninguém serve
 * continua dando "timeout na malha".
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test'

interface HeliaHooks {
  driftHelia: {
    addBlob: (b: Uint8Array) => Promise<string>
    getBlob: (cid: string) => Promise<Uint8Array>
    pinBlob: (cid: string) => Promise<void>
  }
}

async function openUser(context: BrowserContext, name: string): Promise<Page> {
  const page = await context.newPage()
  await page.goto(`/?dev-seed=lite&as=${name}`)
  await page.getByText('dados de teste', { exact: true }).waitFor({ state: 'visible', timeout: 60_000 })
  await page.waitForFunction(() => !!(window as unknown as Partial<HeliaHooks>).driftHelia)
  return page
}

const bytesFor = (label: string) => Array.from(new TextEncoder().encode(`qa-infra::${label}`))

async function add(page: Page, b: number[]) {
  return page.evaluate((x) => (window as unknown as HeliaHooks).driftHelia.addBlob(Uint8Array.from(x)), b)
}
async function get(page: Page, cid: string): Promise<{ ok: true; len: number } | { ok: false; err: string }> {
  return page.evaluate(async (c) => {
    try {
      const got = await (window as unknown as HeliaHooks).driftHelia.getBlob(c)
      return { ok: true as const, len: got.byteLength }
    } catch (e) {
      return { ok: false as const, err: String(e) }
    }
  }, cid)
}

test.describe('QA-Infra · Helia mock §16', () => {
  test('PROVA (INF-9 corrigido): só com addBlob a Alice serve a Grace; CID que ninguém tem continua falhando', async ({ browser }) => {
    const context = await browser.newContext()
    const grace = await openUser(context, 'grace')
    const alice = await openUser(context, 'alice')
    const b = bytesFor('original')
    const cid = await add(alice, b)
    const r = await get(grace, cid)
    test.info().annotations.push({ type: 'evidência', description: JSON.stringify(r) })
    expect(r).toEqual({ ok: true, len: b.length })
    // CONTRAPROVA: um CID que nenhuma página adicionou não aparece do nada.
    const orphan = await add(grace, bytesFor('so-da-grace'))
    await grace.close()
    const miss = await get(alice, orphan)
    expect(miss.ok).toBe(false)
    if (!miss.ok) expect(miss.err).toContain('timeout na malha')
    await context.close()
  })

  test('CONTRAPROVA: se Alice abre o canal (pinBlob anuncia), §16 funciona — Heidi busca da Grace com Alice fechada', async ({ browser }) => {
    const context = await browser.newContext()
    const grace = await openUser(context, 'grace')
    const alice = await openUser(context, 'alice')
    const b = bytesFor('com-canal')
    const cid = await add(alice, b)
    await alice.evaluate((c) => (window as unknown as HeliaHooks).driftHelia.pinBlob(c), cid)
    const g = await get(grace, cid)
    expect(g).toEqual({ ok: true, len: b.length })
    await grace.evaluate((c) => (window as unknown as HeliaHooks).driftHelia.pinBlob(c), cid)
    await alice.close()
    const heidi = await openUser(context, 'heidi')
    const h = await get(heidi, cid)
    expect(h).toEqual({ ok: true, len: b.length })
    // Contraprova extra: se a Grace também sai, ninguém serve → falha honesta.
    await grace.close()
    const erin = await openUser(context, 'erin')
    // Heidi ainda tem o blob (replicou no fetch) → Erin consegue via Heidi.
    const e = await get(erin, cid)
    expect(e).toEqual({ ok: true, len: b.length })
    await heidi.close()
    const frank = await openUser(context, 'frank')
    const f = await get(frank, cid)
    test.info().annotations.push({ type: 'evidência', description: `frank(sem ninguém servindo além de erin)=${JSON.stringify(f)}` })
    await context.close()
  })
})
