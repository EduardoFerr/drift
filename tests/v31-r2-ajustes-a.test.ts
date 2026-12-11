// @vitest-environment jsdom
/**
 * Rodada 2 · F5 — Ajustes v3.1, parte A (item 12).
 *
 * Telas: Identidades, Sua identidade (backup/importar/passkey), Local
 * padrão, Mapa, Aparência, Detalhes nas telas, Servidores próprios,
 * Reconstruir banco local, diálogo (alert/confirm/prompt, ex.: "Publicar
 * perfil?") e Editar perfil.
 *
 * Prova (varredura no DOM montado): nenhuma caixa alta forçada com
 * tracking largo; nenhum jargão (OFF, THRESHOLD, ENDPOINT, compose,
 * SCORE, WEIGHT, PPR, stale, RE-SUBSCRIBE, cursor, §N, emoji); todo
 * botão/campo com nome acessível; todo botão com alvo ≥ 44 px; a palavra
 * "contágio" nunca aparece.
 *
 * Contraprova (comportamento): as preferências continuam sendo gravadas;
 * trocar tema chama applyTheme; dialog.confirm resolve true/false/Esc;
 * o interruptor "refração líquida" não existe mais.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { createElement, type ReactElement } from 'react'
import { readFileSync } from 'node:fs'
import { render, cleanup, act, fireEvent, screen } from '@testing-library/react'
import { computeAccessibleName } from 'dom-accessibility-api'

const dbRun = vi.fn(async (..._args: unknown[]) => {})
vi.mock('../src/lib/db', () => ({
  db: {
    get: vi.fn(async () => null),
    exec: vi.fn(async () => []),
    run: (...args: unknown[]) => dbRun(...args),
    rebuildDomainSchema: vi.fn(async () => {}),
  },
}))

const applyThemeSpy = vi.fn()
vi.mock('../src/lib/theme', async (orig) => {
  const real = await orig<typeof import('../src/lib/theme')>()
  return {
    ...real,
    applyTheme: (id: Parameters<typeof real.applyTheme>[0]) => {
      applyThemeSpy(id)
      real.applyTheme(id)
    },
  }
})

import { IdentitySwitcher } from '../src/components/Identity/IdentitySwitcher'
import { IdentityPanel } from '../src/components/Identity/IdentityPanel'
import {
  LocationCard,
  MapViewCard,
  MenuDetailCard,
  SovereigntyCard,
  DiagnosticCard,
} from '../src/components/Settings/SettingsCards'
import { AppearanceCard } from '../src/components/Settings/AppearanceCard'
import { DialogHost } from '../src/components/UI/DialogHost'
import { EditProfileCard } from '../src/components/Profile/EditProfileCard'
import { dialog, useDialogStore } from '../src/lib/dialog'
import { usePrefsStore } from '../src/lib/prefs'
import { useIdentitiesStore } from '../src/lib/identities'

const identity = {
  nsec: '00',
  npub: 'a'.repeat(64),
  nsecBech32: 'nsec1xyz',
  npubBech32: 'npub1q8xaaaaaaaaaaaaaaaaaaaa4k2m',
  createdAt: 0,
}

const JARGON =
  /\bOFF\b|THRESHOLD|\bcompose\b|SCORE|WEIGHT|PPR|stale|RE-SUBSCRIBE|\bcursor\b|ENDPOINT|§\s?\d|\p{Extended_Pictographic}/u

beforeEach(() => {
  useIdentitiesStore.setState({
    list: [
      { npub: 'a'.repeat(64), npubBech32: 'npub1aaaa', label: 'Pública', createdAt: 1, imported: false },
      { npub: 'b'.repeat(64), npubBech32: 'npub1bbbb', label: null, createdAt: 2, imported: true },
    ],
    activeNpub: 'a'.repeat(64),
    loaded: true,
  })
})

afterEach(() => {
  cleanup()
  useDialogStore.setState({ current: null, queue: [] } as never)
  dbRun.mockClear()
  applyThemeSpy.mockClear()
})

async function mount(el: ReactElement) {
  let r!: ReturnType<typeof render>
  await act(async () => {
    r = render(el)
  })
  return r
}

async function click(el: Element) {
  await act(async () => {
    fireEvent.click(el)
  })
}

/** Alvo de toque ≥ 44 px pela classe (h/min-h ≥ 11 ou [≥44px]). */
function hasTouchTarget(cls: string): boolean {
  for (const tok of cls.split(/\s+/)) {
    const m = tok.match(/^(?:min-)?(h|w)-(\d+)$/)
    if (m && Number(m[2]) >= 11) return true
    const px = tok.match(/^(?:min-)?h-\[(\d+)px\]$/)
    if (px && Number(px[1]) >= 44) return true
  }
  return false
}

/** Varredura: devolve a lista de problemas (vazia = ok). */
function scan(root: ParentNode): string[] {
  const problems: string[] = []
  const all = Array.from(root.querySelectorAll<HTMLElement>('*'))
  for (const el of all) {
    const cls = typeof el.className === 'string' ? el.className : el.getAttribute('class') ?? ''
    if (/\buppercase\b/.test(cls) && /\btracking-/.test(cls)) {
      problems.push(`caixa alta + tracking: <${el.tagName.toLowerCase()} class="${cls}">${el.textContent?.slice(0, 40)}`)
    }
    for (const attr of ['aria-label', 'title', 'placeholder']) {
      const v = el.getAttribute(attr)
      if (v && JARGON.test(v)) problems.push(`jargão em ${attr}: "${v}"`)
      if (v && /cont[áa]gio/i.test(v)) problems.push(`"contágio" em ${attr}`)
    }
  }
  const text = (root as Element).textContent ?? ''
  const j = text.match(JARGON)
  if (j) problems.push(`jargão no texto: "${j[0]}" em …${text.slice(Math.max(0, (j.index ?? 0) - 30), (j.index ?? 0) + 30)}…`)
  if (/cont[áa]gio/i.test(text)) problems.push('"contágio" no texto')

  const controls = Array.from(root.querySelectorAll<HTMLElement>('button, input, textarea, select'))
  for (const c of controls) {
    if (c instanceof HTMLInputElement && c.type === 'hidden') continue
    const name = computeAccessibleName(c).trim()
    if (!name) problems.push(`sem nome acessível: ${c.outerHTML.slice(0, 120)}`)
    if (c.tagName === 'BUTTON') {
      const cls = c.getAttribute('class') ?? ''
      if (!hasTouchTarget(cls)) problems.push(`botão < 44 px: "${name}" class="${cls}"`)
    }
  }
  return problems
}

function expectClean(root: ParentNode, where: string) {
  const p = scan(root)
  expect(p, `${where}:\n${p.join('\n')}`).toEqual([])
}

describe('F5 · varredura das telas — prova', () => {
  it('Identidades: lista e cada modo de criar/importar', async () => {
    const r = await mount(createElement(IdentitySwitcher, { onRequestExport: () => {}, onClose: () => {} }))
    expectClean(r.container, 'Identidades · lista')
    expect(screen.getByRole('button', { name: /Usar esta/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Exportar/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Apagar/ })).toBeTruthy()
    for (const label of [/Criar nova/, /Criar com 12 palavras/, /Importar chave/, /Importar 12 palavras/]) {
      await click(screen.getByRole('button', { name: label }))
      expectClean(r.container, `Identidades · ${label}`)
      await click(screen.getByRole('button', { name: 'Cancelar' }))
    }
  })

  it('Sua identidade: backup, importar, passkey', async () => {
    const r = await mount(createElement(IdentityPanel, { identity, onClose: () => {} }))
    expectClean(r.container, 'Sua identidade · backup')
    for (const tab of ['Importar', 'Passkey']) {
      await click(screen.getByRole('tab', { name: tab }))
      expectClean(r.container, `Sua identidade · ${tab}`)
    }
  })

  it('Local padrão, Mapa, Detalhes nas telas, Servidores próprios, Reconstruir', async () => {
    for (const [C, name] of [
      [LocationCard, 'Local padrão'],
      [MapViewCard, 'Mapa'],
      [MenuDetailCard, 'Detalhes nas telas'],
      [SovereigntyCard, 'Servidores próprios'],
      [DiagnosticCard, 'Reconstruir banco local'],
    ] as const) {
      const r = await mount(createElement(C, { onClose: () => {} }))
      expect(r.container.textContent).toContain(name)
      expectClean(r.container, name)
      cleanup()
    }
  })

  it('Local padrão: Desligado · País · Cidade · Exato + dica de distância', async () => {
    await mount(createElement(LocationCard, { onClose: () => {} }))
    for (const s of ['Desligado', 'País', 'Cidade', 'Exato']) expect(screen.getByRole('tab', { name: s })).toBeTruthy()
    await click(screen.getByRole('tab', { name: 'Cidade' }))
    expect(document.body.textContent).toContain('Cidade: cerca de 11 km')
  })

  it('Aparência: temas como linhas com nome, sem siglas de token', async () => {
    const r = await mount(createElement(AppearanceCard, { onClose: () => {} }))
    expectClean(r.container, 'Aparência')
    const t = r.container.textContent ?? ''
    for (const s of ['Sistema', 'Claro', 'Escuro', 'Modo compacto', 'Atalhos de teclado']) expect(t).toContain(s)
    expect(t).not.toMatch(/\b(bg|srf|acc|ac2|spd|bry)\b/i)
  })

  it('Diálogo: alert, confirm (com "Publicar perfil?") e prompt', async () => {
    const r = await mount(createElement(DialogHost))
    for (const open of [
      () => void dialog.alert('Algo deu errado.', { title: 'Não deu' }),
      () =>
        void dialog.confirm('O perfil vai para os relays.', { title: 'Publicar perfil?', okLabel: 'Publicar' }),
      () => void dialog.confirm('Apaga tudo.', { title: 'Apagar?', dangerous: true, okLabel: 'Apagar' }),
      () => void dialog.prompt('Novo nome:', { title: 'Renomear', placeholder: 'ex.: trabalho' }),
      () => void dialog.confirm('Sem título.'),
    ]) {
      await act(async () => open())
      const dlg = screen.getByRole('dialog')
      expectClean(r.container, `Diálogo ${dlg.textContent?.slice(0, 30)}`)
      await act(async () => {
        fireEvent.keyDown(window, { key: 'Escape' })
      })
    }
  })

  it('Diálogo: título 17 px semibold, caixa normal', async () => {
    await mount(createElement(DialogHost))
    await act(async () => void dialog.confirm('O perfil vai para os relays.', { title: 'Publicar perfil?' }))
    const h = screen.getByRole('heading', { name: 'Publicar perfil?' })
    expect(h.className).toMatch(/text-\[17px\]/)
    expect(h.className).toMatch(/font-semibold/)
    expect(h.className).not.toMatch(/uppercase/)
  })

  it('Editar perfil: cada campo tem nome único; "Trocar foto" não duplica "Link da foto"', async () => {
    const r = await mount(
      createElement(EditProfileCard, { npub: identity.npub, currentMetadata: null, onClose: () => {} }),
    )
    expectClean(r.container, 'Editar perfil')
    const fields = Array.from(r.container.querySelectorAll<HTMLElement>('input, textarea'))
    const names = fields.map((f) => computeAccessibleName(f))
    expect(new Set(names).size).toBe(names.length)
    expect(computeAccessibleName(r.container.querySelector('#profile-picture')!)).toBe('Link da foto')
    const trocar = screen.getByRole('button', { name: /Trocar foto/ })
    await click(trocar)
    expect(document.activeElement?.id).toBe('profile-picture')
  })

  it('Editar perfil: erro do campo é ligado por aria-describedby', async () => {
    await mount(createElement(EditProfileCard, { npub: identity.npub, currentMetadata: null, onClose: () => {} }))
    const pic = document.getElementById('profile-picture') as HTMLInputElement
    fireEvent.change(pic, { target: { value: 'http://exemplo.com/a.jpg' } })
    const ids = (pic.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean)
    expect(ids.length).toBeGreaterThan(0)
    const msgs = ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ')
    expect(msgs).toContain('Só links https são publicados')
    expect(pic.getAttribute('aria-invalid')).toBe('true')
  })
})

describe('F5 · comportamento — contraprova', () => {
  it('Local padrão grava a preferência', async () => {
    await mount(createElement(LocationCard, { onClose: () => {} }))
    await click(screen.getByRole('tab', { name: 'País' }))
    expect(usePrefsStore.getState().location_granularity).toBe('country')
    expect(dbRun.mock.calls.some((c) => (c[1] as unknown[])?.[0] === 'location_granularity')).toBe(true)
  })

  it('Mapa grava a preferência', async () => {
    usePrefsStore.setState({ map_view: 'fit-bounds' })
    await mount(createElement(MapViewCard, { onClose: () => {} }))
    await click(screen.getByRole('tab', { name: 'Mundo inteiro' }))
    expect(usePrefsStore.getState().map_view).toBe('open')
  })

  it('Detalhes nas telas: cada chave grava a sua flag', async () => {
    await mount(createElement(MenuDetailCard, { onClose: () => {} }))
    const switches = screen.getAllByRole('switch')
    expect(switches).toHaveLength(4)
    const before = usePrefsStore.getState().menu_detail_show_algorithm
    await click(screen.getByRole('switch', { name: 'Nomes dos cálculos' }))
    expect(usePrefsStore.getState().menu_detail_show_algorithm).toBe(!before)
  })

  it('Servidores próprios: salvar endereço e limite gravam; limpar volta ao padrão', async () => {
    await mount(createElement(SovereigntyCard, { onClose: () => {} }))
    const url = screen.getByRole('textbox', { name: 'Endereço do servidor' })
    fireEvent.change(url, { target: { value: 'https://blossom.exemplo.com/upload' } })
    await click(screen.getByRole('button', { name: 'Salvar endereço do servidor' }))
    expect(usePrefsStore.getState().upload_endpoint).toBe('https://blossom.exemplo.com/upload')
    await click(screen.getByRole('button', { name: 'Limpar endereço do servidor' }))
    expect(usePrefsStore.getState().upload_endpoint).toBeUndefined()
    const lim = screen.getByRole('textbox', { name: 'Limite de denúncias' })
    fireEvent.change(lim, { target: { value: '12' } })
    await click(screen.getByRole('button', { name: 'Salvar limite de denúncias' }))
    expect(usePrefsStore.getState().report_threshold_override).toBe(12)
    // UX v3.1 item 6: a chave do registro no Bitcoin mora em Ajustes › Privacidade.
    expect(screen.queryByRole('switch', { name: 'Registrar a data no Bitcoin' })).toBeNull()
    expect(screen.getByText(/Ajustes › Privacidade/)).toBeTruthy()
  })

  it('Aparência: tocar no tema chama applyTheme e grava theme_id', async () => {
    usePrefsStore.setState({ theme_id: 'sistema' })
    await mount(createElement(AppearanceCard, { onClose: () => {} }))
    await click(screen.getByRole('button', { name: /^Escuro/ }))
    expect(applyThemeSpy).toHaveBeenCalledWith('escuro')
    expect(usePrefsStore.getState().theme_id).toBe('escuro')
    const compact = usePrefsStore.getState().compact_mode
    await click(screen.getByRole('switch', { name: 'Modo compacto' }))
    expect(usePrefsStore.getState().compact_mode).toBe(!compact)
  })

  it('Aparência: não há mais "refração líquida" (nem na tela, nem no código)', async () => {
    const r = await mount(createElement(AppearanceCard, { onClose: () => {} }))
    expect(r.container.textContent).not.toMatch(/refração líquida/i)
    expect(readFileSync('src/components/Settings/AppearanceCard.tsx', 'utf8')).not.toMatch(
      /liquid_ripple|refração líquida/,
    )
  })

  it('dialog.confirm resolve true (OK), false (Cancelar) e false (Esc)', async () => {
    await mount(createElement(DialogHost))
    let p!: Promise<boolean>
    await act(async () => {
      p = dialog.confirm('Publica.', { title: 'Publicar perfil?', okLabel: 'Publicar' })
    })
    await click(screen.getByRole('button', { name: 'Publicar' }))
    await expect(p).resolves.toBe(true)

    await act(async () => {
      p = dialog.confirm('Publica.', { title: 'Publicar perfil?', okLabel: 'Publicar' })
    })
    await click(screen.getByRole('button', { name: 'Cancelar' }))
    await expect(p).resolves.toBe(false)

    await act(async () => {
      p = dialog.confirm('Publica.', { title: 'Publicar perfil?', okLabel: 'Publicar' })
    })
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Escape' })
    })
    await expect(p).resolves.toBe(false)
  })

  it('Enter com foco em Cancelar não confirma uma ação que apaga', async () => {
    await mount(createElement(DialogHost))
    let p!: Promise<boolean>
    await act(async () => {
      p = dialog.confirm('Apaga.', { title: 'Apagar?', dangerous: true, okLabel: 'Apagar' })
    })
    const cancel = screen.getByRole('button', { name: 'Cancelar' })
    cancel.focus()
    await act(async () => {
      fireEvent.keyDown(cancel, { key: 'Enter' })
      fireEvent.click(cancel)
    })
    await expect(p).resolves.toBe(false)
  })

  it('dialog.prompt devolve o texto; Esc devolve null', async () => {
    await mount(createElement(DialogHost))
    let p!: Promise<string | null>
    await act(async () => {
      p = dialog.prompt('Novo nome:', { title: 'Renomear' })
    })
    fireEvent.change(screen.getByRole('textbox', { name: 'Novo nome:' }), { target: { value: 'trabalho' } })
    await click(screen.getByRole('button', { name: 'Confirmar' }))
    await expect(p).resolves.toBe('trabalho')
    await act(async () => {
      p = dialog.prompt('Novo nome:', { title: 'Renomear' })
    })
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Escape' })
    })
    await expect(p).resolves.toBeNull()
  })
})
