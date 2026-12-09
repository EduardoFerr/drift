/**
 * Rodada 2 · F1 · D1 — foto no card, no app real (Vite + ?dev-seed=photos).
 *
 * O seed `photos` põe só cinco posts com foto sintética (3:4, 9:16, 4:3,
 * 1:1, 3:1, com `dim` no imeta — src/lib/dev-seed/fixtures-photos.ts).
 *
 * Prova, em 320, 390 e 430 px de largura:
 *  - retrato cobre 100% do card (caixa da foto = caixa do card, cover);
 *  - larga encosta no topo (img.top === card.top, ou logo abaixo da faixa
 *    de status quando ela aparece) e o título fica abaixo da foto
 *    (h2.top >= img.bottom);
 *  - com a faixa de status visível, a borda magenta do topo da foto larga
 *    não fica coberta (elementFromPoint), o card não se mexe e o retrato
 *    continua cobrindo o card inteiro.
 * Contraprova:
 *  - a foto nunca é esticada (object-fit cover/contain; na larga, a caixa
 *    tem a proporção do arquivo com tolerância de 1%, ou contain quando a
 *    altura máxima limita);
 *  - na larga as quatro bordas da foto exibida ficam dentro do card.
 */
import { test, expect, type Page } from '@playwright/test'

const FIXTURES = [
  { label: 'Retrato 3:4', shape: 'portrait' },
  { label: 'Retrato 9:16', shape: 'portrait' },
  { label: 'Paisagem 4:3', shape: 'wide' },
  { label: 'Quadrada 1:1', shape: 'wide' },
  { label: 'Panorama 3:1', shape: 'wide' },
] as const

const VIEWPORTS = [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
  { width: 430, height: 932 },
]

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
}

interface Measure {
  label: string
  shape: string | null
  card: DOMRect
  img: DOMRect
  title: DOMRect | null
  fit: string
  naturalW: number
  naturalH: number
  /** recuo do bloco largo por causa da faixa de status (0 sem faixa) */
  inset: number
}

/** Mede o card que está sozinho na tela (espera a troca de card assentar). */
async function measure(page: Page): Promise<Measure | null> {
  for (let tries = 0; tries < 50; tries++) {
    const m = await page.evaluate(() => {
      const shapes = [...document.querySelectorAll<HTMLElement>('[data-shape]')]
      if (shapes.length !== 1) return 'busy'
      const card = shapes[0]!
      const img = [...card.querySelectorAll<HTMLImageElement>('img')].find(
        (i) => !i.closest('[aria-hidden="true"]') && i.getAttribute('aria-hidden') !== 'true',
      )
      if (!img || !img.complete || img.naturalWidth === 0) return 'busy'
      const h2 = card.querySelector('h2')
      const r = (e: Element) => JSON.parse(JSON.stringify(e.getBoundingClientRect())) as DOMRect
      return {
        label: h2?.textContent?.trim() ?? '',
        shape: card.getAttribute('data-shape'),
        card: r(card),
        img: r(img),
        title: h2 ? r(h2) : null,
        fit: getComputedStyle(img).objectFit,
        naturalW: img.naturalWidth,
        naturalH: img.naturalHeight,
        inset: parseFloat(getComputedStyle(card.querySelector('[data-testid="wide-photo"]')?.parentElement ?? card).paddingTop) || 0,
      }
    })
    if (m !== 'busy') return m
    await page.waitForTimeout(100)
  }
  return null
}

async function nextCard(page: Page, before: string): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.locator('body').click({ position: { x: 2, y: 2 } })
    await page.keyboard.press('ArrowUp')
    const changed = await expect
      .poll(async () => (await measure(page))?.label, { timeout: 2_500 })
      .not.toBe(before)
      .then(
        () => true,
        () => false,
      )
    if (changed) return
  }
}

/** Retângulo da imagem desenhada (contain) dentro da caixa do <img>. */
function containRect(m: Measure) {
  const s = Math.min(m.img.width / m.naturalW, m.img.height / m.naturalH)
  const w = m.naturalW * s
  const h = m.naturalH * s
  // object-position: center top
  const left = m.img.left + (m.img.width - w) / 2
  return { left, top: m.img.top, right: left + w, bottom: m.img.top + h, w, h }
}

for (const vp of VIEWPORTS) {
  test(`D1 · foto no card em ${vp.width} px`, async ({ page }) => {
    test.setTimeout(180_000)
    await page.setViewportSize(vp)
    await bootPhotos(page)

    const seen = new Map<string, Measure>()
    for (let i = 0; i < FIXTURES.length + 3 && seen.size < FIXTURES.length; i++) {
      const m = await measure(page)
      expect(m, 'card com foto na tela').not.toBeNull()
      if (FIXTURES.some((f) => f.label === m!.label)) seen.set(m!.label, m!)
      await nextCard(page, m!.label)
    }
    expect([...seen.keys()].sort()).toEqual(FIXTURES.map((f) => f.label).sort())

    for (const f of FIXTURES) {
      const m = seen.get(f.label)!
      expect(m.shape, f.label).toBe(f.shape)
      // contraprova: nunca esticada
      expect(['cover', 'contain'], f.label).toContain(m.fit)

      if (f.shape === 'portrait') {
        // prova: cobre 100% do card
        expect(m.fit, f.label).toBe('cover')
        expect(Math.abs(m.img.left - m.card.left), f.label).toBeLessThanOrEqual(1)
        expect(Math.abs(m.img.top - m.card.top), f.label).toBeLessThanOrEqual(1)
        expect(Math.abs(m.img.width - m.card.width), f.label).toBeLessThanOrEqual(1)
        expect(Math.abs(m.img.height - m.card.height), f.label).toBeLessThanOrEqual(1)
      } else {
        expect(m.fit, f.label).toBe('contain')
        // prova: encosta no topo (abaixo da faixa de status, se houver);
        // título abaixo da foto
        expect(Math.abs(m.img.top - (m.card.top + m.inset)), f.label).toBeLessThanOrEqual(1)
        expect(m.title, f.label).not.toBeNull()
        expect(m.title!.top, f.label).toBeGreaterThanOrEqual(m.img.bottom - 1)
        // contraprova: proporção do arquivo (1%) salvo quando a altura
        // máxima limitou a caixa — aí contain garante sem corte
        const natural = m.naturalW / m.naturalH
        const box = m.img.width / m.img.height
        const limited = m.img.height < (m.img.width / natural) - 1
        if (!limited) expect(Math.abs(box - natural) / natural, f.label).toBeLessThanOrEqual(0.01)
        // contraprova: as quatro bordas da foto desenhada ficam no card
        const c = containRect(m)
        expect(c.left, f.label).toBeGreaterThanOrEqual(m.card.left - 1)
        expect(c.top, f.label).toBeGreaterThanOrEqual(m.card.top - 1)
        expect(c.right, f.label).toBeLessThanOrEqual(m.card.right + 1)
        expect(c.bottom, f.label).toBeLessThanOrEqual(m.card.bottom + 1)
        expect(Math.abs(c.w / c.h - natural) / natural, f.label).toBeLessThanOrEqual(0.01)
      }
    }
  })
}

/** Força a faixa "Funcionando com limites neste aparelho" (modo degradado). */
async function forceStatusBand(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const b = await import('/src/lib/bootstrap.ts')
    b.useBootStore.setState({ degradedReasons: [{ code: 'PROBE_FAILED', message: 'e2e' }] })
  })
  await expect(page.getByTestId('status-band')).toBeVisible()
}

/** 'ok' quando a borda magenta do topo da foto larga está à vista: em três
 *  pontos do topo da imagem desenhada, elementFromPoint cai na foto (não na
 *  faixa), e a faixa termina acima da foto. */
function wideTopUncovered(page: Page): Promise<string> {
  return page.evaluate(() => {
    const band = document.querySelector('[data-testid="status-band"]')!.getBoundingClientRect()
    const wide = document.querySelector<HTMLElement>('main [data-testid="wide-photo"]')
    const img = wide?.querySelector('img')
    if (!wide || !img || !img.complete) return 'sem foto'
    const r = img.getBoundingClientRect()
    const s = Math.min(r.width / img.naturalWidth, r.height / img.naturalHeight)
    const w = img.naturalWidth * s
    const left = r.left + (r.width - w) / 2
    // a borda magenta é desenhada a 2–6 px do topo do arquivo
    const y = r.top + 4 * s
    const misses: string[] = []
    for (const fx of [0.1, 0.5, 0.75]) {
      const hit = document.elementFromPoint(left + w * fx, y)
      if (!hit || !wide.contains(hit)) {
        misses.push(`${fx}: ${hit?.getAttribute('data-testid') ?? hit?.tagName ?? 'nada'}`)
      }
    }
    if (band.bottom > r.top) misses.push(`faixa até ${band.bottom} > foto em ${r.top}`)
    return misses.length ? misses.join('; ') : 'ok'
  })
}

const frameRect = (page: Page) =>
  page.evaluate(() => {
    const f = document.querySelector('main [data-shape]')?.closest('main > div')
      ?? document.querySelector('main [data-testid="post-card-body"]')
    return JSON.parse(JSON.stringify(f!.getBoundingClientRect())) as DOMRect
  })

for (const vp of [VIEWPORTS[0]!, VIEWPORTS[1]!]) {
  test(`D1 · faixa de status não cobre o topo da foto larga em ${vp.width} px`, async ({ page }) => {
    test.setTimeout(180_000)
    await page.setViewportSize(vp)
    await bootPhotos(page)
    expect(await measure(page), 'card com foto na tela').not.toBeNull()
    const before = await frameRect(page)
    await forceStatusBand(page)

    // a faixa continua flutuando: o card não se mexe nem encolhe
    const after = await frameRect(page)
    expect(Math.abs(after.top - before.top)).toBeLessThanOrEqual(1)
    expect(Math.abs(after.height - before.height)).toBeLessThanOrEqual(1)

    const seen = new Set<string>()
    for (let i = 0; i < FIXTURES.length + 3 && seen.size < FIXTURES.length; i++) {
      const m = await measure(page)
      expect(m, 'card com foto na tela').not.toBeNull()
      const f = FIXTURES.find((x) => x.label === m!.label)
      if (f && !seen.has(f.label)) {
        seen.add(f.label)
        if (f.shape === 'portrait') {
          // retrato segue cobrindo o card inteiro (a faixa não o recorta)
          expect(m!.fit, f.label).toBe('cover')
          expect(Math.abs(m!.img.top - m!.card.top), f.label).toBeLessThanOrEqual(1)
          expect(Math.abs(m!.img.height - m!.card.height), f.label).toBeLessThanOrEqual(1)
        } else {
          await expect.poll(() => wideTopUncovered(page), { timeout: 5_000, message: f.label }).toBe('ok')
        }
      }
      await nextCard(page, m!.label)
    }
    expect([...seen].sort()).toEqual(FIXTURES.map((f) => f.label).sort())
  })
}

/**
 * Pendência 1 da rodada 2 — a foto larga não pula quando a faixa aparece.
 *
 * Prova: no primeiro quadro depois da faixa aparecer, a foto larga ainda
 * está onde estava (o translateY compensa o recuo novo); depois ela assenta
 * logo abaixo da faixa, sem transform, e o card não se move. Com "menos
 * movimento" ela já está no lugar novo no primeiro quadro.
 * Contraprova: sem o FLIP, o primeiro quadro já mostra a foto ~42 px abaixo
 * ("pulou N px").
 */
async function wideOnScreen(page: Page): Promise<void> {
  for (let i = 0; i < FIXTURES.length + 3; i++) {
    const m = await measure(page)
    expect(m, 'card com foto na tela').not.toBeNull()
    if (m!.shape === 'wide') return
    await nextCard(page, m!.label)
  }
  throw new Error('nenhuma foto larga na tela')
}

/** Liga a faixa e mede o topo da foto larga antes, no 1º quadro e depois. */
function bandSlide(page: Page) {
  return page.evaluate(async () => {
    const photo = () => document.querySelector<HTMLElement>('main [data-testid="wide-photo"]')!
    const top = () => photo().getBoundingClientRect().top
    const before = top()
    const b = await import('/src/lib/bootstrap.ts')
    b.useBootStore.setState({ degradedReasons: [{ code: 'PROBE_FAILED', message: 'e2e' }] })
    const first = await new Promise<number>((r) => requestAnimationFrame(() => r(top())))
    await new Promise((r) => setTimeout(r, 700))
    const band = document.querySelector('[data-testid="status-band"]')!.getBoundingClientRect()
    return {
      before,
      first,
      after: top(),
      bandBottom: band.bottom,
      transformAfter: getComputedStyle(photo()).transform,
    }
  })
}

for (const reduced of [false, true]) {
  test(`pendência 1 · foto larga ${reduced ? 'assenta direto (menos movimento)' : 'desliza em vez de pular'} quando a faixa aparece`, async ({ page }) => {
    test.setTimeout(180_000)
    await page.setViewportSize(VIEWPORTS[1]!)
    await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' })
    await bootPhotos(page)
    await wideOnScreen(page)
    const frameBefore = await frameRect(page)
    const s = await bandSlide(page)
    if (reduced) {
      expect(Math.abs(s.first - s.after), `1º quadro já no lugar (${s.first} vs ${s.after})`).toBeLessThanOrEqual(1)
    } else {
      // A transição pode já ter começado no 1º quadro medido (~2 px). O pulo
      // que isto barra é o recuo inteiro da faixa (~42 px), então 8 px basta.
      expect(Math.abs(s.first - s.before), `pulou ${s.first - s.before} px`).toBeLessThanOrEqual(8)
      expect(s.after - s.before, 'o recuo é bem maior que a folga').toBeGreaterThan(20)
    }
    // assentou abaixo da faixa, sem transform sobrando
    expect(s.after).toBeGreaterThanOrEqual(s.bandBottom - 1)
    expect(s.after - s.before).toBeGreaterThan(10)
    expect(['none', 'matrix(1, 0, 0, 1, 0, 0)']).toContain(s.transformAfter)
    // o card não se move nem encolhe
    const frameAfter = await frameRect(page)
    expect(Math.abs(frameAfter.top - frameBefore.top)).toBeLessThanOrEqual(1)
    expect(Math.abs(frameAfter.height - frameBefore.height)).toBeLessThanOrEqual(1)
  })
}
