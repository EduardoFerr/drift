/**
 * Rodada 3 · Mapa — o mapa de fundo (MapLibre + deck.gl) com a malha.
 *
 * O mapa externo (OpenFreeMap) nunca sai para a rede aqui: `page.route`
 * responde com um style mínimo (o mapa carrega) ou derruba o pedido (o mapa
 * tem que voltar ao desenho local). Dados sintéticos do `?dev-seed=1`.
 *
 *   1. tiles respondem → aparece o canvas do MapLibre, com os créditos
 *      OSM/OpenFreeMap e o aviso "tiles externos" (sem WebGL: desenho local);
 *   2. tiles falham → desenho local (SVG) com o aviso;
 *   3. "Sem mapa externo" → desenho local e NENHUM pedido de tile.
 *
 * Rodar: npx playwright test e2e/r3-mapa-malha.spec.ts
 */

import { test, expect, type Page } from '@playwright/test'
import { blockExternalWs } from './v31-ui'

const TILE = /tiles\.openfreemap\.org/
// Style mínimo (só o fundo): o MapLibre carrega sem pedir tile nenhum.
const STYLE = JSON.stringify({ version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#111' } }] })

const navButton = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'navegação principal' }).getByRole('button', { name, exact: true })

async function boot(page: Page): Promise<void> {
  await blockExternalWs(page)
  await page.goto('/?dev-seed=1')
  await page.getByRole('tablist', { name: 'feed', includeHidden: true }).waitFor({ state: 'visible', timeout: 45_000 })
  await page.getByRole('dialog').getByRole('button', { name: 'Pular', exact: true }).click({ timeout: 10_000 }).catch(() => {})
}

async function openMap(page: Page): Promise<void> {
  await navButton(page, 'Mapa').click()
  await expect(page.getByRole('heading', { name: 'Mapa', exact: true, level: 1 })).toBeVisible({ timeout: 20_000 })
  // Sem nenhum post com local nas últimas 24 h o Mapa mostra o vazio; o
  // dev-seed traz posts recentes com local.
  await expect(page.getByTestId('map-empty')).toHaveCount(0, { timeout: 20_000 })
}

function hasWebGL(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const c = document.createElement('canvas')
    return !!(c.getContext('webgl2') || c.getContext('webgl'))
  })
}

test.describe('Mapa · mapa de fundo com a malha', () => {
  test('tiles respondem → canvas do MapLibre, créditos e "tiles externos"', async ({ page }) => {
    let tiles = 0
    await page.route(TILE, (route) => {
      tiles += 1
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: STYLE,
        headers: { 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' },
      })
    })
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(String(e)))
    await boot(page)
    await openMap(page)
    if (!(await hasWebGL(page))) {
      // Navegador sem WebGL: o desenho local entra no lugar, com aviso.
      await expect(page.getByTestId('city-map')).toBeVisible()
      await expect(page.getByTestId('map-fallback-note')).toContainText('não desenha o mapa de fundo')
      test.info().annotations.push({ type: 'webgl', description: 'sem WebGL neste navegador: conferido o desenho local' })
      return
    }
    await expect(page.locator('[data-testid="spread-map"] canvas.maplibregl-canvas')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('map-attribution')).toContainText('OpenStreetMap')
    await expect(page.getByTestId('map-attribution')).toContainText('OpenFreeMap')
    await expect(page.getByRole('button', { name: /Tiles externos/ })).toBeVisible()
    await expect(page.getByTestId('map-fallback-note')).toHaveCount(0)
    expect(tiles).toBeGreaterThan(0)
    // A barra do tempo continua lá e mexe na malha sem erro.
    const slider = page.getByRole('slider', { name: 'Tempo nas últimas 24 horas' })
    await slider.fill('300')
    await slider.fill('1000')
    await expect(page.locator('[data-testid="spread-map"] canvas.maplibregl-canvas')).toBeVisible()
    expect(errors, errors.join('\n')).toEqual([])
  })

  test('tiles falham → desenho local (SVG) com aviso', async ({ page }) => {
    await page.route(TILE, (route) => route.abort('failed'))
    await boot(page)
    await openMap(page)
    await expect(page.getByTestId('city-map')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('map-fallback-note')).toBeVisible()
    await expect(page.getByTestId('spread-map')).toHaveCount(0)
  })

  test('"Sem mapa externo" → desenho local e nenhum pedido de tile', async ({ page }) => {
    const tileRequests: string[] = []
    page.on('request', (r) => { if (TILE.test(r.url())) tileRequests.push(r.url()) })
    await page.route(TILE, (route) => route.abort('blockedbyclient'))
    await boot(page)
    await page.evaluate(async () => {
      const w = window as unknown as { __driftDb: { run: (sql: string, p?: unknown[]) => Promise<void> } }
      await w.__driftDb.run(
        `INSERT INTO user_prefs (key, value) VALUES ('map_external_off', '1')
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
    })
    await openMap(page)
    await expect(page.getByTestId('city-map')).toBeVisible()
    await expect(page.getByTestId('map-fallback-note')).toHaveCount(0)
    await expect(page.getByTestId('map-attribution')).toHaveCount(0)
    await page.waitForTimeout(1500)
    expect(tileRequests).toEqual([])
    const mapChunks = await page.evaluate(() =>
      performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /maplibre-gl|spreadMapLayers|SpreadMap/.test(n)),
    )
    expect(mapChunks).toEqual([])
  })
})
