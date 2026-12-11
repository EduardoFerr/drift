// @vitest-environment jsdom
/**
 * De-para aprovado em 2026-12-11: Caminho deste post (Linha do tempo e
 * Anéis) com Drifts de conta nova, como no Mapa › Este post.
 *
 * Exemplo do de-para: Ana publica em São Paulo; Bia (Rio), Caio (Brasília)
 * e Duda (Lisboa) dão Drift em cadeia, as três com conta nova; Bia também
 * comenta. Edu só comenta.
 *
 *  - Linha do tempo: "deu Drift · conta nova" / "deu Drift e conversou ·
 *    conta nova", ponto claro; "conversou, sem espalhar" só para quem só
 *    comentou (antes Bia saía assim e Caio e Duda sumiam).
 *  - Anéis: ponto e linha claros; quem conta nunca é ligado por conta nova.
 *  - Números e escala continuam só com quem conta.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { cleanup, render } from '@testing-library/react'
import { derivePostPath, pathTimelineRows, type PathInput } from '../src/lib/post-path'
import { PathRings } from '../src/components/Path/PathRings'
import { PathBody } from '../src/components/Path/PostPathScreen'

afterEach(cleanup)

const T0 = 1_800_000_000
const SP = { lat: -23.55, lng: -46.63 }
const RJ = { lat: -22.9, lng: -43.2 }
const DF = { lat: -15.79, lng: -47.88 }
const LIS = { lat: 38.72, lng: -9.14 }
const names: Record<string, string> = { ana: 'Ana', bia: 'Bia', caio: 'Caio', duda: 'Duda', edu: 'Edu', gil: 'Gil' }
const nameOf = (p: string) => names[p] ?? p

const base: PathInput = {
  post: { id: 'p', authorPub: 'ana', createdAt: T0, location: SP },
  spreads: [],
  comments: [{ pub: 'bia', createdAt: T0 + 420 }, { pub: 'edu', createdAt: T0 + 1080 }],
}
const novas = [
  { pub: 'bia', createdAt: T0 + 400, location: RJ, faint: true },
  { pub: 'caio', createdAt: T0 + 540, location: DF, faint: true },
  { pub: 'duda', createdAt: T0 + 720, location: LIS, faint: true },
]
const path = derivePostPath(base)
const drawPath = derivePostPath({ ...base, spreads: novas })

describe('Linha do tempo com conta nova', () => {
  const rows = pathTimelineRows(drawPath, nameOf)
  const byWho = Object.fromEntries(rows.map((r) => [r.who, r]))

  it('PROVA: cada Drift de conta nova tem linha própria, clara, com lugar', () => {
    expect(byWho.Bia!.kind).toBe('faint')
    expect(byWho.Bia!.detail).toBe('deu Drift e conversou · conta nova')
    expect(byWho.Caio!.detail).toBe('deu Drift · conta nova')
    expect(byWho.Duda!.detail).toBe('deu Drift · conta nova')
    expect(byWho.Caio!.place).not.toBeNull()
  })

  it('PROVA: "conversou, sem espalhar" fica só para quem só comentou', () => {
    expect(rows.filter((r) => r.detail === 'conversou, sem espalhar').map((r) => r.who)).toEqual(['Edu'])
  })

  it('PROVA: a tela mostra as linhas e a legenda; o título continua "Ninguém espalhou ainda."', () => {
    const { container, getByTestId } = render(
      createElement(PathBody, { path, drawPath, text: 'oi', nameOf, tab: 'timeline', onTab: () => {} }),
    )
    expect(getByTestId('path-headline').textContent).toBe('Ninguém espalhou ainda.')
    expect(container.querySelectorAll('li[data-kind="faint"]')).toHaveLength(3)
    expect(getByTestId('path-faint-note').textContent).toMatch(/conta nova, ainda não entra em “espalharam”/)
  })

  it('CONTRAPROVA: sem conta nova, nada muda (sem linha clara nem legenda)', () => {
    const { container, queryByTestId } = render(
      createElement(PathBody, { path, text: 'oi', nameOf, tab: 'timeline', onTab: () => {} }),
    )
    expect(container.querySelectorAll('li[data-kind="faint"]')).toHaveLength(0)
    expect(queryByTestId('path-faint-note')).toBeNull()
    expect(pathTimelineRows(path, nameOf).find((r) => r.who === 'Bia')!.detail).toBe('conversou, sem espalhar')
  })
})

describe('Anéis com conta nova', () => {
  it('PROVA: ponto e linha claros para cada Drift de conta nova; legenda aparece', () => {
    const { container, getByTestId } = render(
      createElement(PathBody, { path, drawPath, text: 'oi', nameOf, tab: 'rings', onTab: () => {} }),
    )
    expect(container.querySelectorAll('g[data-faint="true"]')).toHaveLength(3)
    expect(container.querySelectorAll('path[data-faint="true"]')).toHaveLength(3)
    expect(getByTestId('rings-faint-note')).toBeTruthy()
    // Leitura de tela segue os números de quem conta.
    expect(getByTestId('path-rings').getAttribute('aria-label')).toMatch(/ninguém espalhou ainda/)
  })

  it('PROVA: a escala é só de quem conta, e com a barra no fim todo ponto aparece', () => {
    const contando = derivePostPath({ ...base, spreads: [{ pub: 'gil', createdAt: T0 + 120, location: RJ }] })
    const comNova = derivePostPath({ ...base, spreads: [{ pub: 'gil', createdAt: T0 + 120, location: RJ }, ...novas] })
    // Escala termina no último acontecimento de quem conta (comentário do Edu, 1080 s).
    const { container } = render(createElement(PathRings, { path: contando, drawPath: comNova, cursorSec: 1080, spanSec: 1080 }))
    expect(container.querySelectorAll('g[data-faint="true"]')).toHaveLength(3)
  })

  it('CONTRAPROVA: quem conta nunca é ligado através de conta nova, e conta nova não soma em "a partir de"', () => {
    const misto = derivePostPath({
      ...base,
      spreads: [...novas, { pub: 'gil', createdAt: T0 + 800, location: LIS }],
    })
    const gil = misto.people.find((p) => p.pub === 'gil')!
    expect(misto.people[gil.parent!]!.faint).toBeFalsy()
    expect(misto.people[0]!.descendants).toBe(1)
    const rows = pathTimelineRows(misto, nameOf)
    expect(rows.find((r) => r.who === 'Gil')!.kind).toBe('spread')
  })
})
