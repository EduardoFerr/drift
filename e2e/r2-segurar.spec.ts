/**
 * Rodada 2 · F1 · D5 — segurar o post (anel de 500 ms), no app real
 * (Vite + ?dev-seed=photos).
 *
 * Prova: mouse.down por 550 ms mostra o anel (data-testid="hold-ring") e
 * abre o menu do post; mexer 9 px (dentro da folga de 10 px) mantém.
 * Contraprova: mover 15 px cancela (menu não abre, anel some); soltar em
 * 300 ms não abre; com reduced-motion o card não encolhe (transform none).
 */
import { test, expect, type Page } from '@playwright/test'

async function bootPhotos(page: Page): Promise<void> {
  await page.goto('/?dev-seed=photos&as=heidi')
  await page.getByText('dados de teste', { exact: true }).waitFor({ state: 'visible', timeout: 60_000 })
  await expect
    .poll(
      () =>
        page.evaluate(
          () => (window as unknown as { __driftSeedMeta?: { drained?: boolean } }).__driftSeedMeta?.drained === true,
        ),
      { timeout: 60_000 },
    )
    .toBe(true)
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Pular', exact: true })
    .click({ timeout: 5_000 })
    .catch(() => {})
  await expect(page.locator('[data-testid="post-card-body"]')).toHaveCount(1, { timeout: 30_000 })
}

/** Ponto do card longe do trilho, do autor e do ⋯ (área da foto). */
async function holdPoint(page: Page): Promise<{ x: number; y: number }> {
  const box = await page.locator('[data-testid="post-card-body"]').boundingBox()
  expect(box).not.toBeNull()
  return { x: box!.x + box!.width * 0.3, y: box!.y + box!.height * 0.3 }
}

const menuOpen = (page: Page) => page.getByRole('button', { name: 'fechar menu do post' })

test.describe('D5 · segurar o post', () => {
  test.beforeEach(async ({ page }) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width: 390, height: 844 })
  })

  test('prova: segurar 550 ms mostra o anel e abre o menu', async ({ page }) => {
    await bootPhotos(page)
    const p = await holdPoint(page)
    await page.mouse.move(p.x, p.y)
    await page.mouse.down()
    await expect(page.locator('[data-testid="hold-ring"]')).toHaveCount(1)
    await page.waitForTimeout(550)
    await page.mouse.up()
    await expect(menuOpen(page)).toBeVisible()
  })

  test('prova: mexer 9 px mantém o segurar e abre o menu (folga do dedo)', async ({ page }) => {
    await bootPhotos(page)
    const p = await holdPoint(page)
    await page.mouse.move(p.x, p.y)
    await page.mouse.down()
    await page.waitForTimeout(100)
    await page.mouse.move(p.x + 9, p.y, { steps: 3 })
    await expect(page.locator('[data-testid="hold-ring"]')).toHaveCount(1)
    await page.waitForTimeout(550)
    await page.mouse.up()
    await expect(menuOpen(page)).toBeVisible()
  })

  test('contraprova: mover 15 px cancela; o anel some e o menu não abre', async ({ page }) => {
    await bootPhotos(page)
    const p = await holdPoint(page)
    await page.mouse.move(p.x, p.y)
    await page.mouse.down()
    await page.waitForTimeout(100)
    await page.mouse.move(p.x + 15, p.y, { steps: 3 })
    await page.waitForTimeout(600)
    await page.mouse.up()
    await expect(menuOpen(page)).toHaveCount(0)
    await expect(page.locator('[data-testid="hold-ring"]')).toHaveCount(0, { timeout: 1_000 })
  })

  test('contraprova: soltar em 300 ms não abre o menu', async ({ page }) => {
    await bootPhotos(page)
    const p = await holdPoint(page)
    await page.mouse.move(p.x, p.y)
    await page.mouse.down()
    await page.waitForTimeout(300)
    await page.mouse.up()
    await page.waitForTimeout(500)
    await expect(menuOpen(page)).toHaveCount(0)
  })

  test('contraprova: com reduced-motion o card não encolhe', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await bootPhotos(page)
    const p = await holdPoint(page)
    await page.mouse.move(p.x, p.y)
    await page.mouse.down()
    await page.waitForTimeout(250)
    const transform = await page
      .locator('[data-testid="post-card-body"]')
      .evaluate((el) => getComputedStyle(el).transform)
    await page.mouse.up()
    expect(transform).toBe('none')
  })

  test('sem reduced-motion o card vai a 98% enquanto segura', async ({ page }) => {
    await bootPhotos(page)
    const p = await holdPoint(page)
    await page.mouse.move(p.x, p.y)
    await page.mouse.down()
    await page.waitForTimeout(400)
    const transform = await page
      .locator('[data-testid="post-card-body"]')
      .evaluate((el) => getComputedStyle(el).transform)
    await page.mouse.up()
    expect(transform).not.toBe('none')
  })
})
