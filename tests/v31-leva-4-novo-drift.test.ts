// @vitest-environment jsdom
/**
 * Redesign v3.1 — leva 4 · Novo drift (F63–F71; telas 04a, 04b, 17c, 17g).
 *
 * Prova: abrir/publicar (onPublish recebe as partes; o post volta pelo eco
 * no caller); 250/250 e o campo para de aceitar; descrição da imagem vai no
 * `alt`; partes em cartões e contador "N de M · seu peso"; avisos em
 * português; escolher "Cidade" pede permissão; imagem que não subiu
 * bloqueia "Publicar" até tirar (revisão do PR 13), e aí o texto vai sem ela.
 * Contraprova: vazio → Publicar desabilitado; Esc não publica; sem espaço
 * pelo peso "Adicionar parte" some e mostra o motivo; "Desligado" nunca
 * pede permissão; outra identidade + local pede confirmação.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createElement } from 'react'
import { render, screen, fireEvent, act, cleanup, waitFor } from '@testing-library/react'

const H = vi.hoisted(() => ({
  upload: vi.fn(),
  confirm: vi.fn(),
}))

vi.mock('../src/lib/db', () => ({
  db: { exec: async () => [], get: async () => undefined, run: async () => {} },
}))
vi.mock('../src/lib/blobs', () => ({
  uploadBlob: (...a: unknown[]) => H.upload(...a),
  BlobError: class BlobError extends Error {},
}))
// Rodada 2: anexar abre "Ajustar foto" (testada em v31-r2-compor-*); aqui
// um dublê que devolve a foto já regravada ao tocar "Usar".
vi.mock('../src/components/Create/CropScreen', async () => {
  const { createElement: h } = await import('react')
  return {
    CropScreen: (p: { onDone: (r: unknown) => void; onCancel: () => void }) =>
      h('div', { 'data-crop-screen': 'true' }, [
        h(
          'button',
          {
            key: 'u',
            type: 'button',
            onClick: () => p.onDone({ blob: new Blob(['x'], { type: 'image/jpeg' }), width: 4, height: 5, format: 'retrato' }),
          },
          'Usar',
        ),
      ]),
  }
})
vi.mock('../src/lib/dialog', () => ({
  dialog: { confirm: (...a: unknown[]) => H.confirm(...a), alert: vi.fn(), prompt: vi.fn() },
}))

import { ComposeOverlay, imetaWithAlt, partsCounterText, partsLimitReason } from '../src/components/Create/ComposeOverlay'
import { GpsScopeButton } from '../src/components/Create/GpsScopeButton'
import { CONTENT_WARNING_LABEL } from '../src/components/Create/ContentWarningChips'
import { usePrefsStore } from '../src/lib/prefs'
import { useIdentitiesStore } from '../src/lib/identities'

const A = 'a'.repeat(64)
const B = 'b'.repeat(64)

function setup(over: Partial<Parameters<typeof ComposeOverlay>[0]> = {}) {
  const onPublish = vi.fn(async () => {})
  const onClose = vi.fn()
  render(
    createElement(ComposeOverlay, {
      publishing: false,
      maxSubposts: 3,
      onClose,
      onPublish,
      ...over,
    }),
  )
  return { onPublish: (over.onPublish as typeof onPublish) ?? onPublish, onClose }
}

function publishBtn() {
  return document.querySelector('[data-publish="true"]') as HTMLButtonElement
}
function firstField() {
  return screen.getByLabelText('texto da parte 1 de 1') as HTMLTextAreaElement
}

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:local-1')
  URL.revokeObjectURL = vi.fn()
  H.upload.mockReset()
  H.confirm.mockReset()
  usePrefsStore.setState({ location_granularity: 'off', upload_endpoint: undefined } as never)
  useIdentitiesStore.setState({ list: [], activeNpub: A } as never)
})
afterEach(() => cleanup())

describe('leva 4 · F63–F64 abrir, cancelar, publicar — prova', () => {
  it('cabeçalho Cancelar / Novo drift e Prévia + Publicar no rodapé', () => {
    setup()
    expect(screen.getByRole('heading', { name: 'Novo drift' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Prévia' })).toBeTruthy()
    expect(publishBtn().textContent).toBe('Publicar')
  })

  it('com texto, Publicar envia as partes (o post volta pelo eco no caller)', async () => {
    const { onPublish } = setup()
    fireEvent.change(firstField(), { target: { value: 'A feira abre às 6h.' } })
    expect(publishBtn().disabled).toBe(false)
    await act(async () => {
      fireEvent.click(publishBtn())
    })
    expect(onPublish).toHaveBeenCalledTimes(1)
    const arg = (onPublish.mock.calls[0] as unknown as [Record<string, unknown>])[0]
    expect((arg.subposts as Array<{ text: string }>)[0]!.text).toBe('A feira abre às 6h.')
    expect(arg.gpsScope).toBe('off')
    expect(arg.signWithNpub).toBe(A)
  })
})

describe('leva 4 · F63–F64 — contraprova', () => {
  it('vazio → Publicar desabilitado e não publica', () => {
    const { onPublish } = setup()
    expect(publishBtn().disabled).toBe(true)
    fireEvent.click(publishBtn())
    expect(onPublish).not.toHaveBeenCalled()
  })

  it('Esc cancela e não publica', () => {
    const { onPublish, onClose } = setup()
    fireEvent.change(firstField(), { target: { value: 'texto pronto' } })
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onPublish).not.toHaveBeenCalled()
  })
})

describe('leva 4 · F65–F69 limite, partes, imagem, avisos — prova', () => {
  it('limite 250: o campo para em 250 e mostra "250 / 250"', () => {
    setup()
    const f = firstField()
    expect(f.maxLength).toBe(250)
    fireEvent.change(f, { target: { value: 'x'.repeat(250) } })
    expect(document.querySelector('[data-char-counter="true"]')!.textContent).toBe('250 / 250')
  })

  it('partes em cartões "Parte 1 de 2" e contador "2 de 3 · seu peso"', () => {
    setup()
    fireEvent.click(screen.getByRole('button', { name: /Adicionar parte/ }))
    expect(screen.getByText('Parte 1 de 2')).toBeTruthy()
    expect(screen.getByText('Parte 2 de 2')).toBeTruthy()
    expect(partsCounterText(2, 3)).toBe('2 de 3 · seu peso')
    expect(document.body.textContent).toContain('2 de 3 · seu peso')
  })

  it('avisos de conteúdo em português (Sensível, Violência, Spoiler, Publicidade)', () => {
    setup()
    for (const l of ['Sem aviso', 'Sensível', 'Violência', 'Spoiler', 'Publicidade'])
      expect(screen.getByRole('radio', { name: new RegExp(l) })).toBeTruthy()
    expect(Object.values(CONTENT_WARNING_LABEL)).toEqual(['Sensível', 'Violência', 'Spoiler', 'Publicidade'])
  })

  it('descrição da imagem vai no alt do imeta', async () => {
    expect(imetaWithAlt({ url: 'https://x/y.jpg', sha256: 'h' } as never, '  Feira cedo  ').alt).toBe('Feira cedo')
    H.upload.mockResolvedValue({ url: 'https://img/feira.jpg', sha256: 'abc', mime: 'image/jpeg', size: 10 })
    const { onPublish } = setup()
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    await act(async () => {
      fireEvent.change(input, { target: { files: [new File(['x'], 'f.jpg', { type: 'image/jpeg' })] } })
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Usar' }))
    })
    const alt = await screen.findByLabelText('descrição da imagem da parte 1')
    fireEvent.change(alt, { target: { value: 'Barraca de caju' } })
    await act(async () => {
      fireEvent.click(publishBtn())
    })
    const arg = (onPublish.mock.calls[0] as unknown as [{ imetas: Array<{ alt?: string }> }])[0]
    expect(arg.imetas[0]!.alt).toBe('Barraca de caju')
  })

  it('17g (revisão do PR 13): a imagem que não subiu bloqueia até tirar; aí o texto vai sem ela', async () => {
    H.upload.mockRejectedValue(new Error('sem conexão'))
    const { onPublish } = setup()
    fireEvent.change(firstField(), { target: { value: 'Inscrições abertas.' } })
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    await act(async () => {
      fireEvent.change(input, { target: { files: [new File(['x'], 'f.jpg', { type: 'image/jpeg' })] } })
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Usar' }))
    })
    expect(await screen.findByText('A imagem não subiu')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeTruthy()
    expect(publishBtn().disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Tirar imagem' }))
    expect(publishBtn().disabled).toBe(false)
    await act(async () => {
      fireEvent.click(publishBtn())
    })
    const arg = (onPublish.mock.calls[0] as unknown as [{ imetas: unknown[]; subposts: Array<{ type: string }> }])[0]
    expect(arg.imetas).toEqual([])
    expect(arg.subposts[0]!.type).toBe('text')
  })
})

describe('leva 4 · F65–F69 — contraprova', () => {
  it('sem espaço pelo peso, "Adicionar parte" some e mostra o motivo', () => {
    setup({ maxSubposts: 2 })
    fireEvent.click(screen.getByRole('button', { name: /Adicionar parte/ }))
    expect(screen.queryByRole('button', { name: /Adicionar parte/ })).toBeNull()
    expect(screen.getByText(partsLimitReason(2))).toBeTruthy()
    expect(partsLimitReason(1)).toBe('Seu peso permite até 1 parte por post.')
  })

  it('peso de 1 parte: nunca oferece "Adicionar parte"', () => {
    setup({ maxSubposts: 1 })
    expect(screen.queryByRole('button', { name: /Adicionar parte/ })).toBeNull()
    expect(document.querySelector('[data-parts-limit="true"]')).toBeTruthy()
  })
})

describe('leva 4 · F70–F71 local por post e outra identidade — prova', () => {
  let getPos: ReturnType<typeof vi.fn>
  beforeEach(() => {
    getPos = vi.fn((ok: (p: unknown) => void) => ok({ coords: {} }))
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: getPos },
    })
  })

  it('pílula "Sem local ▾" abre "Local deste post"; escolher Cidade pede permissão', async () => {
    const onChange = vi.fn()
    render(createElement(GpsScopeButton, { value: 'off', onChange }))
    fireEvent.click(screen.getByRole('button', { name: 'localização: off' }))
    expect(screen.getByRole('heading', { name: 'Local deste post' })).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: /Cidade/ }))
    expect(getPos).not.toHaveBeenCalled()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }))
    })
    expect(getPos).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('city')
  })

  it('17c: GPS negado → aviso de que o post vai sem local', async () => {
    getPos.mockImplementation((_ok: unknown, err: (e: unknown) => void) =>
      err({ code: 1, PERMISSION_DENIED: 1 }),
    )
    const onChange = vi.fn()
    render(createElement(GpsScopeButton, { value: 'off', onChange }))
    fireEvent.click(screen.getByRole('button', { name: 'localização: off' }))
    fireEvent.click(screen.getByRole('radio', { name: /Cidade/ }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }))
    })
    expect(screen.getByRole('alert').textContent).toContain('O post vai sem local')
    expect(onChange).toHaveBeenCalledWith('off')
    expect((screen.getByRole('radio', { name: /Cidade/ }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('leva 4 · F70–F71 — contraprova', () => {
  it('"Desligado" nunca pede permissão', async () => {
    const getPos = vi.fn()
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: getPos } })
    const onChange = vi.fn()
    render(createElement(GpsScopeButton, { value: 'city', onChange }))
    fireEvent.click(screen.getByRole('button', { name: 'localização: cidade' }))
    fireEvent.click(screen.getByRole('radio', { name: /Desligado/ }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }))
    })
    expect(getPos).not.toHaveBeenCalled()
    expect(onChange).toHaveBeenCalledWith('off')
  })

  it('outra identidade + local pede confirmação; cancelar não publica', async () => {
    usePrefsStore.setState({ location_granularity: 'precise' } as never)
    useIdentitiesStore.setState({
      list: [
        { npub: A, npubBech32: 'npub1aaaa', label: 'Ana', createdAt: 1, imported: false },
        { npub: B, npubBech32: 'npub1bbbb', label: 'Bia', createdAt: 2, imported: false },
      ],
      activeNpub: A,
    } as never)
    H.confirm.mockResolvedValue(false)
    const { onPublish } = setup()
    fireEvent.click(screen.getByRole('button', { name: /assinar como: Ana/ }))
    fireEvent.click(screen.getByRole('radio', { name: /Bia/ }))
    expect(publishBtn().textContent).toBe('Publicar como «Bia»')
    fireEvent.change(firstField(), { target: { value: 'oi' } })
    await act(async () => {
      fireEvent.click(publishBtn())
    })
    expect(H.confirm).toHaveBeenCalledTimes(1)
    expect(onPublish).not.toHaveBeenCalled()
    await waitFor(() => expect(publishBtn().disabled).toBe(false))
  })
})
