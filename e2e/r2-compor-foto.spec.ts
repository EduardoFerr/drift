/**
 * r2-compor-foto.spec.ts — rodada 2 · F2 (D2, D3/item 14, item 15).
 *
 * Fixture: e2e/fixtures/foto-gps.jpg é sintética (600x800, APP1 EXIF com
 * Make "DriftTeste" e GPS falso 12°34'56" S, 65°43'21" O). Nada de foto real.
 * O upload é interceptado por `page.route`: nada sai da máquina.
 *
 * Prova: anexar a foto com GPS, escolher Retrato 4:5 e "Usar" → o corpo
 * enviado não contém "Exif" e o JPEG tem proporção 4:5; a miniatura blob:
 * aparece em menos de 300 ms, mesmo com o upload lento.
 * Contraprova: com a regravação (worker e canvas.toBlob) quebrada de propósito, aparece "Não deu
 * para preparar a foto. Nada foi enviado." e nenhum upload acontece;
 * "Original" mantém a proporção da foto (3:4).
 */
import { test, expect, type Page, type Route } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'foto-gps.jpg')
const UPLOAD = '**/api/v2/upload/files'

/** Lê largura/altura do primeiro SOF de um JPEG dentro de `buf`. */
function jpegSize(buf: Buffer): { width: number; height: number } | null {
  const soi = buf.indexOf(Buffer.from([0xff, 0xd8, 0xff]))
  if (soi < 0) return null
  let i = soi + 2
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) return null
    const m = buf[i + 1]!
    if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) {
      i += 2
      continue
    }
    const len = buf.readUInt16BE(i + 2)
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) }
    }
    i += 2 + len
  }
  return null
}

async function captureUploads(page: Page, delayMs = 0): Promise<Buffer[]> {
  const bodies: Buffer[] = []
  await page.route(UPLOAD, async (route: Route) => {
    bodies.push(route.request().postDataBuffer() ?? Buffer.alloc(0))
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs))
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ status: 'success', data: [{ url: 'https://image.nostr.build/r2-teste.jpg' }] }),
    })
  })
  return bodies
}

async function openCompose(page: Page) {
  await page.goto('/?dev-seed=1')
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Pular', exact: true })
    .click({ timeout: 30_000 })
    .catch(() => {})
  await page.getByRole('button', { name: 'Novo drift' }).click()
  await expect(page.getByRole('heading', { name: 'Novo drift' })).toBeVisible()
}

async function attachFixture(page: Page) {
  await page.locator('input[type="file"]').setInputFiles(FIXTURE)
  await expect(page.getByRole('heading', { name: 'Ajustar foto' })).toBeVisible()
}

test('foto com GPS: Retrato 4:5 sobe sem EXIF, em 4:5, e a miniatura vem antes do upload', async ({ page }) => {
  const bodies = await captureUploads(page, 2_000)
  await openCompose(page)
  await attachFixture(page)
  await page.getByRole('radio', { name: 'Retrato 4:5' }).click()

  // Mede, dentro da página, do toque em "Usar" até a miniatura local existir.
  await page.evaluate(() => {
    const w = window as unknown as { __thumbMs?: number }
    let t0 = 0
    document.addEventListener(
      'click',
      (e) => {
        if ((e.target as HTMLElement).closest('[data-crop-use="true"]')) t0 = performance.now()
      },
      { capture: true },
    )
    new MutationObserver((_m, obs) => {
      if (t0 && document.querySelector('[data-thumb-local="true"]')) {
        w.__thumbMs = performance.now() - t0
        obs.disconnect()
      }
    }).observe(document.body, { subtree: true, childList: true })
  })
  await page.getByRole('button', { name: 'Usar' }).click()
  await expect(page.locator('[data-thumb-local="true"]')).toBeVisible()
  const thumbMs = await page.evaluate(() => (window as unknown as { __thumbMs?: number }).__thumbMs ?? Infinity)
  expect(thumbMs).toBeLessThan(300)
  expect(await page.locator('[data-thumb-local="true"]').getAttribute('src')).toMatch(/^blob:/)
  await expect(page.getByText('Retrato 4:5 · ajustada')).toBeVisible()

  await expect.poll(() => bodies.length, { timeout: 15_000 }).toBe(1)
  const body = bodies[0]!
  expect(body.includes(Buffer.from('Exif')), 'o arquivo enviado não pode ter EXIF').toBe(false)
  expect(body.includes(Buffer.from('DriftTeste')), 'nem o modelo do aparelho').toBe(false)
  const size = jpegSize(body)
  expect(size).not.toBeNull()
  expect(Math.abs(size!.width / size!.height / (4 / 5) - 1)).toBeLessThan(0.005)
})

test('Original mantém a proporção da foto (3:4) e também regrava sem EXIF', async ({ page }) => {
  const bodies = await captureUploads(page)
  await openCompose(page)
  await attachFixture(page)
  await page.getByRole('radio', { name: 'Original' }).click()
  await page.getByRole('button', { name: 'Usar' }).click()
  await expect.poll(() => bodies.length, { timeout: 15_000 }).toBe(1)
  const body = bodies[0]!
  expect(body.includes(Buffer.from('Exif'))).toBe(false)
  const size = jpegSize(body)
  expect(size).toEqual({ width: 600, height: 800 })
})

test('contraprova: regravação quebrada (worker e canvas) → aviso e nenhum upload', async ({ page }) => {
  // renderImage codifica no worker image-encode e, sem ele, no canvas da
  // página: os dois caminhos ficam quebrados de propósito.
  await page.addInitScript(() => {
    const RealWorker = window.Worker
    window.Worker = class extends RealWorker {
      constructor(url: string | URL, opts?: WorkerOptions) {
        if (String(url).includes('image-encode')) throw new Error('worker quebrado de propósito')
        super(url, opts)
      }
    }
    HTMLCanvasElement.prototype.toBlob = function (cb: BlobCallback) {
      cb(null)
    }
  })
  const bodies = await captureUploads(page)
  await openCompose(page)
  await attachFixture(page)
  await page.getByRole('button', { name: 'Usar' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'Não deu para preparar a foto. Nada foi enviado.' })).toBeVisible()
  await page.waitForTimeout(1_000)
  expect(bodies.length, 'nada pode ter sido enviado').toBe(0)
  await expect(page.locator('[data-thumb-local="true"]')).toHaveCount(0)
})

/**
 * Pendência 2 da rodada 2 — foto que não subiu bloqueia "Publicar", com as
 * duas saídas à mão (no Novo drift e na prévia), alvos de 44 px e anúncio.
 * O upload falha com 400 (sem nova tentativa automática); depois passa.
 * Contraprova: "Publicar" bloqueado e descrito pelo aviso; a prévia não
 * mostra a foto. Prova: "Tentar de novo" ao lado de Publicar sobe a foto e
 * libera; "Tirar foto" na prévia libera e a prévia segue sem foto.
 */
async function failingUpload(page: Page): Promise<{ ok: () => void; count: () => number }> {
  let pass = false
  let n = 0
  await page.route(UPLOAD, async (route: Route) => {
    n++
    if (!pass) {
      await route.fulfill({ status: 400, contentType: 'application/json', body: '{"status":"error"}' })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ status: 'success', data: [{ url: 'https://image.nostr.build/r2-teste.jpg' }] }),
    })
  })
  return { ok: () => (pass = true), count: () => n }
}

async function expect44(page: Page, name: RegExp, scope = page.locator('[data-publish-blocked-actions="true"]').first()) {
  const box = await scope.getByRole('button', { name }).boundingBox()
  expect(box, String(name)).not.toBeNull()
  expect(box!.width, `${name} largura`).toBeGreaterThanOrEqual(44)
  expect(box!.height, `${name} altura`).toBeGreaterThanOrEqual(44)
}

test('pendência 2 · foto que não subiu: aviso ao lado de Publicar com Tentar de novo e Tirar foto', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  const up = await failingUpload(page)
  await openCompose(page)
  await page.getByLabel('texto da parte 1 de 1').fill('Feira hoje (teste).')
  await attachFixture(page)
  await page.getByRole('button', { name: 'Usar' }).click()

  const publish = page.locator('[data-publish="true"]')
  const notice = page.locator('#drift-compose-blocked-image')
  await expect(notice).toHaveText('A foto da parte 1 não subiu. Tente de novo ou tire a foto para publicar.')
  await expect(publish).toBeDisabled()
  await expect(publish).toHaveAttribute('aria-describedby', 'drift-compose-blocked-image')
  // a região de anúncio é assertiva e não contém os botões
  await expect(page.locator('[data-publish-blocked-live="true"]').first()).toHaveAttribute('aria-live', 'assertive')
  // as ações ficam à mão, acima do rodapé, sem rolar, com 44 px
  await expect(page.getByRole('button', { name: /^Tentar de novo a foto da parte 1/ })).toBeInViewport()
  await expect(page.getByRole('button', { name: /^Tirar foto da parte 1/ })).toBeInViewport()
  await expect44(page, /^Tentar de novo a foto/)
  await expect44(page, /^Tirar foto da parte/)

  // prévia: mostra o post sem a foto e repete o aviso com as ações
  await page.getByRole('button', { name: 'Prévia' }).click()
  const prev = page.locator('[data-compose-preview="true"]')
  await expect(prev.locator('#drift-preview-blocked-image')).toBeVisible()
  await expect(prev.getByTestId('preview-publish')).toBeDisabled()
  // card de texto: nenhum bloco de foto (retrato ou larga)
  await expect(prev.locator('[data-shape]')).toHaveCount(0)
  await expect44(page, /^Tentar de novo a foto/, prev.locator('[data-publish-blocked-actions="true"]'))

  // tentar de novo (agora passa): a foto sobe e Publicar libera
  up.ok()
  await prev.getByRole('button', { name: /^Tentar de novo a foto/ }).click()
  await expect(prev.getByTestId('preview-publish')).toBeEnabled({ timeout: 15_000 })
  await expect(prev.locator('#drift-preview-blocked-image')).toHaveCount(0)
  expect(up.count()).toBeGreaterThanOrEqual(2)
})

test('pendência 2 · "Tirar foto" na prévia libera Publicar e a prévia segue sem foto', async ({ page }) => {
  await failingUpload(page)
  await openCompose(page)
  await page.getByLabel('texto da parte 1 de 1').fill('Só o texto (teste).')
  await attachFixture(page)
  await page.getByRole('button', { name: 'Usar' }).click()
  await expect(page.locator('#drift-compose-blocked-image')).toBeVisible()
  await page.getByRole('button', { name: 'Prévia' }).click()
  const prev = page.locator('[data-compose-preview="true"]')
  await prev.getByRole('button', { name: /^Tirar foto da parte 1/ }).click()
  await expect(prev.getByTestId('preview-publish')).toBeEnabled()
  await expect(prev.locator('[data-publish-blocked-actions="true"]')).toHaveCount(0)
  await expect(prev.getByText('Só o texto (teste).')).toBeVisible()
})
