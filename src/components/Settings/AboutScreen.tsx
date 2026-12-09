/**
 * Sobre o drift (v3.1) — versão, atualizar, limpar dados temporários e o
 * manifesto em poucas frases.
 *
 * Substitui o `AboutCardLayer` de App.tsx (sanfonas em caixa alta, "§17",
 * setas e emoji). Abre direto da linha "Versão …" de Ajustes. Atualizar
 * segue o antigo `UpdateVersionButton` (sem atualização silenciosa: só
 * quando a pessoa toca); limpar é o antigo `ClearCacheButton`, agora com
 * confirmação.
 *
 * Atualizar fala direto com `navigator.serviceWorker` em vez do hook
 * `useRegisterSW` (`virtual:pwa-register/react`): é o mesmo protocolo
 * (`{ type: 'SKIP_WAITING' }` para o service worker em espera, como o
 * `messageSkipWaiting` do workbox-window), sem módulo virtual — que não
 * existe fora do build e impedia testar a tela.
 */
import { lazy, useEffect, useState } from 'react'
import { FullPageCard } from '../UI/FullPageCard'
import { pushLayer } from '../../lib/layer-stack'
import { dialog } from '../../lib/dialog'
import { CLIENT_VERSION } from '../../config/constants'
import { Btn, Card, FOCUS, Group, Note, Row } from './v31-ui'

const GuideCard = lazy(() => import('./GuideCard').then((m) => ({ default: m.GuideCard })))

export const ABOUT_LAYER_ID = 'about'

const MANIFESTO_URL = 'https://github.com/EduardoFerr/drift/blob/main/Docs/manifesto.md'

/** O manifesto em frases curtas, sem número de seção. */
export const MANIFESTO_SUMMARY: readonly string[] = [
  'Ninguém tem chave mestra: nem quem criou o drift apaga o que você publica.',
  'A ordem do feed é pública e igual para todo mundo. A sua lente só muda o que você vê.',
  'Sua localização fica desligada até você ligar.',
  'O app não escaneia o que você publica.',
  'Seus posts ficam em vários relays e no seu aparelho. Nenhum servidor sozinho derruba.',
  'Nada muda no app sem você aceitar.',
]

type UpdateStatus = 'idle' | 'checking' | 'applying' | 'latest' | 'unverified' | 'unavailable'

const UPDATE_STATUS_TEXT: Record<UpdateStatus, string> = {
  idle: '',
  checking: 'Procurando versão nova…',
  applying: 'Aplicando a versão nova. O app vai recarregar.',
  latest: 'Você já está na versão mais recente.',
  // Sem service worker registrado não há com o que comparar: não dá para
  // afirmar que é a versão mais recente.
  unverified: 'Não foi possível verificar se há versão nova. Recarregue a página para pegar a mais recente.',
  unavailable: 'Este navegador não deixou procurar. Recarregue a página para pegar a versão nova.',
}

/** Pede ao service worker em espera para assumir (mesmo recado do workbox-window). */
export function updateServiceWorker(waiting: Pick<ServiceWorker, 'postMessage'>): void {
  waiting.postMessage({ type: 'SKIP_WAITING' })
}

function swContainer(): Pick<ServiceWorkerContainer, 'getRegistration'> | null {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null
  const c = navigator.serviceWorker as ServiceWorkerContainer | undefined
  return c && typeof c.getRegistration === 'function' ? c : null
}

/** Espera a versão baixada ficar pronta (instalada) ou falhar; no máx. `ms`. */
function waitInstalled(sw: ServiceWorker, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(t)
      sw.removeEventListener('statechange', onChange)
      resolve()
    }
    const onChange = () => {
      if (sw.state === 'installed' || sw.state === 'redundant' || sw.state === 'activated') done()
    }
    const t = setTimeout(done, ms)
    sw.addEventListener('statechange', onChange)
  })
}

export interface AboutScreenProps {
  onClose: () => void
  /** Id desta layer; as telas filhas usam como `parent`. */
  layerId?: string
  /** Injeção para teste (padrão: recarregar a página). */
  reload?: () => void
}

export function AboutScreen({ onClose, layerId = ABOUT_LAYER_ID, reload }: AboutScreenProps) {
  const doReload = reload ?? (() => window.location.reload())
  const [status, setStatus] = useState<UpdateStatus>('idle')
  const [busy, setBusy] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null)
  const needRefresh = waiting !== null

  useEffect(() => {
    let cancelled = false
    void swContainer()
      ?.getRegistration()
      .then((reg) => {
        if (!cancelled) setWaiting(reg?.waiting ?? null)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  async function handleUpdate() {
    if (busy) return
    setBusy(true)
    try {
      if (waiting) {
        setStatus('applying')
        updateServiceWorker(waiting)
        await new Promise((r) => setTimeout(r, 800))
        // Recarrega mesmo se o service worker não recarregou sozinho.
        doReload()
        return
      }
      const container = swContainer()
      if (!container) {
        setStatus('unavailable')
        return
      }
      setStatus('checking')
      const reg = await container.getRegistration()
      if (!reg) {
        setStatus('unverified')
        return
      }
      await reg.update()
      if (reg.installing) await waitInstalled(reg.installing, 10_000)
      if (reg.waiting) {
        setWaiting(reg.waiting)
        setStatus('idle')
      } else {
        setStatus('latest')
      }
    } catch {
      setStatus('unavailable')
    } finally {
      setBusy(false)
    }
  }

  async function handleClear() {
    if (clearing) return
    const ok = await dialog.confirm(
      'Os arquivos guardados do app e o banco local deste aparelho são apagados, e o app recarrega. Sua chave fica; os posts são baixados de novo dos relays.',
      { title: 'Limpar dados temporários?', okLabel: 'Limpar', dangerous: true },
    )
    if (!ok) return
    setClearing(true)
    const { clearServiceWorkerAndReload } = await import('../UI/LazyBoundary')
    await clearServiceWorkerAndReload()
  }

  return (
    <FullPageCard onClose={onClose} title="Sobre o drift" ariaLabel="Sobre o drift">
      <div className="pb-8 font-sans" data-testid="about-screen">
        <Card className="mx-4 p-4">
          <div className="text-[13px] font-semibold text-drift-muted">Versão</div>
          <div className="mt-0.5 font-mono text-[22px] font-semibold text-drift-text">{CLIENT_VERSION}</div>
          <p className="mt-1 text-[13px] leading-[1.45] text-drift-body">
            Cliente oficial. O código é aberto e qualquer pessoa pode conferir.
          </p>
        </Card>

        <Group title="Atualizar">
          <div className="space-y-2 px-4 py-3">
            <p className="text-[13px] leading-[1.45] text-drift-body">
              {needRefresh
                ? 'Há uma versão nova pronta. Ela só entra quando você tocar.'
                : 'O app só atualiza quando você aceita. Toque para procurar uma versão nova.'}
            </p>
            <Btn
              className="w-full"
              kind={needRefresh ? 'ink' : 'line'}
              onClick={() => void handleUpdate()}
              disabled={busy}
              testId="about-update"
            >
              {busy ? 'Atualizando…' : 'Atualizar versão'}
            </Btn>
            <p role="status" aria-live="polite" className="min-h-[1.2em] text-[12px] text-drift-muted">
              {UPDATE_STATUS_TEXT[status]}
            </p>
          </div>
        </Group>

        <Group title="Se algo travou">
          <div className="space-y-2 px-4 py-3">
            <p className="text-[13px] leading-[1.45] text-drift-body">
              Apaga os arquivos guardados do app e o banco local, e recarrega. Sua chave fica; os posts são
              baixados de novo.
            </p>
            <Btn
              className="w-full"
              kind="alert"
              onClick={() => void handleClear()}
              disabled={clearing}
              testId="about-clear"
            >
              {clearing ? 'Limpando…' : 'Limpar dados temporários'}
            </Btn>
          </div>
        </Group>

        <Group title="O que o drift promete">
          <ul className="space-y-2 px-4 py-3" data-testid="about-manifesto">
            {MANIFESTO_SUMMARY.map((line) => (
              <li key={line} className="flex gap-2.5 text-[14px] leading-[1.45] text-drift-body">
                <span aria-hidden="true" className="mt-[0.55em] h-1.5 w-1.5 shrink-0 rounded-full bg-drift-muted" />
                <span>{line}</span>
              </li>
            ))}
          </ul>
          <Row
            icon="guia"
            label="Manifesto e guia"
            sub="Como cada coisa funciona"
            onClick={() => pushLayer({ id: 'guia', component: GuideCard, parent: layerId })}
          />
          <a
            href={MANIFESTO_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={`flex min-h-14 w-full items-center gap-3.5 px-4 py-2 text-[15px] font-medium text-drift-text ${FOCUS} focus-visible:ring-inset`}
          >
            <span className="min-w-0 flex-1">Ler o manifesto completo</span>
            <span className="text-[13px] text-drift-muted">abre fora do app</span>
          </a>
        </Group>

        <Note>Nada aqui envia dados seus para fora do aparelho.</Note>
      </div>
    </FullPageCard>
  )
}
