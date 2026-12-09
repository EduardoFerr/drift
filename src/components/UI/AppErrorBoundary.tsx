/**
 * AppErrorBoundary — fallback de último recurso para qualquer exceção não
 * capturada na árvore de render do Drift (de-para F06–F07, design 14c/14f).
 *
 * `LazyBoundary` cobre erros de fetch em `React.lazy()`; este boundary é o
 * catch-all do root. Sem ele, um crash vira tela branca sem saída.
 *
 * 14c "Algo quebrou nesta tela.":
 *   - Recarregar → `location.reload()`. Não apaga nada.
 *   - Copiar detalhes → copia mensagem + pilha. Não apaga nada.
 *   - Apagar tudo deste aparelho… → abre o 14f.
 *
 * 14f, apagar em 2 etapas (B-UX-3, sem `window.confirm`):
 *   - Passo 1: copiar a chave (export do nsec, import dinâmico — o banco
 *     pode estar quebrado) e marcar "Guardei minha chave em outro lugar".
 *     Continuar fica desabilitado sem a caixa marcada. Se o export
 *     falhar, avisa que apagar perde a conta para sempre.
 *   - Passo 2: "Apagar tudo, inclusive a chave" → apaga IndexedDB + OPFS
 *     e recarrega (como antes).
 *
 * Manifesto §3 — dispositivo descartável, identidade não. §17 — sem
 * telemetria: "Copiar detalhes" só vai para a área de transferência.
 *
 * Vive acima do LazyMotion e do DialogHost: nada de Zustand, Framer
 * Motion ou dialog aqui. Class component porque `getDerivedStateFromError`
 * exige a API de classe.
 */

import { Component, useRef, type ErrorInfo, type ReactNode } from 'react'
import { Icon } from '../Brand/Brand'
import { BTN } from '../Boot/buttons'
import { useFocusTrap } from './useFocusTrap'

interface Props {
  children: ReactNode
}

type WipeStep = 'idle' | 'step1' | 'step2' | 'wiping'

interface State {
  error: Error | null
  /** Componente onde o erro nasceu (1ª linha do componentStack). */
  where: string | null
  wipeStep: WipeStep
  exportedNsec: string | null
  exportFailed: boolean
  keyCopied: boolean
  savedKey: boolean
  detailsCopied: boolean
}

const INITIAL_STATE: State = {
  error: null,
  where: null,
  wipeStep: 'idle',
  exportedNsec: null,
  exportFailed: false,
  keyCopied: false,
  savedKey: false,
  detailsCopied: false,
}

/** Nome do componente mais interno do componentStack do React. */
export function componentFromStack(stack: string | null | undefined): string | null {
  if (!stack) return null
  const m = /^\s*(?:at\s+|in\s+)?([A-Z][A-Za-z0-9_$]*)/m.exec(stack)
  return m?.[1] ?? null
}

export class AppErrorBoundary extends Component<Props, State> {
  state: State = INITIAL_STATE

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { ...INITIAL_STATE, error }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[AppErrorBoundary] caught:', error)
    console.error('[AppErrorBoundary] componentStack:', info.componentStack)
    this.setState({ where: componentFromStack(info.componentStack) })
  }

  handleReload = (): void => {
    window.location.reload()
  }

  detailsText(): string {
    const err = this.state.error
    if (!err) return ''
    const head = `${this.state.where ? `${this.state.where} · ` : ''}${err.name}: ${err.message}`
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
    return [head, err.stack ?? '', ua].filter(Boolean).join('\n\n')
  }

  copyDetails = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(this.detailsText())
      this.setState({ detailsCopied: true })
    } catch (err) {
      console.warn('[AppErrorBoundary] clipboard falhou:', err)
    }
  }

  // Passo 1: tenta exportar o nsec (best-effort) para a pessoa copiar
  // ANTES de apagar. Se falhar (banco corrompido — o cenário de erro),
  // avisa que a chave se perde para sempre.
  openWipe = async (): Promise<void> => {
    this.setState({ wipeStep: 'step1', savedKey: false, keyCopied: false })
    try {
      const { exportIdentity } = await import('../../lib/identity')
      const id = await exportIdentity()
      this.setState({ exportedNsec: id.nsecBech32, exportFailed: false })
    } catch (err) {
      console.warn('[AppErrorBoundary] export nsec falhou:', err)
      this.setState({ exportedNsec: null, exportFailed: true })
    }
  }

  closeWipe = (): void => {
    this.setState({
      wipeStep: 'idle',
      exportedNsec: null,
      exportFailed: false,
      keyCopied: false,
      savedKey: false,
    })
  }

  copyKey = async (): Promise<void> => {
    const nsec = this.state.exportedNsec
    if (!nsec) return
    try {
      await navigator.clipboard.writeText(nsec)
      this.setState({ keyCopied: true })
    } catch (err) {
      console.warn('[AppErrorBoundary] clipboard falhou:', err)
    }
  }

  toStep2 = (): void => {
    if (!this.state.savedKey) return
    this.setState({ wipeStep: 'step2' })
  }

  doWipe = async (): Promise<void> => {
    this.setState({ wipeStep: 'wiping' })
    try {
      const dbs = await indexedDB.databases?.()
      if (dbs) {
        for (const { name } of dbs) {
          if (name) indexedDB.deleteDatabase(name)
        }
      }
      // OPFS — só Chromium expõe API direto; tentativa best-effort.
      const root = await (
        navigator as unknown as {
          storage?: { getDirectory?: () => Promise<FileSystemDirectoryHandle> }
        }
      ).storage?.getDirectory?.()
      if (root) {
        for await (const [name] of (
          root as unknown as {
            entries: () => AsyncIterable<[string, FileSystemHandle]>
          }
        ).entries()) {
          await root.removeEntry(name, { recursive: true }).catch(() => {})
        }
      }
    } catch (err) {
      console.warn('[AppErrorBoundary] limpeza falhou (parcial):', err)
    }
    window.location.reload()
  }

  render(): ReactNode {
    const { error, where, wipeStep, detailsCopied } = this.state
    if (!error) return this.props.children

    const msg = `${where ? `${where} · ` : ''}${error.name}: ${error.message}`

    return (
      <div role="alert" className="flex min-h-dvh flex-col bg-drift-bg font-sans text-drift-text">
        <div
          className={`mx-auto flex w-full max-w-md flex-1 flex-col ${wipeStep !== 'idle' ? 'opacity-30' : ''}`}
          aria-hidden={wipeStep !== 'idle' ? true : undefined}
        >
          <div className="flex-1 px-[22px] pt-10">
            <span className="text-drift-warning">
              <Icon name="aviso" size={34} />
            </span>
            <h1 className="tracking-head mt-4 font-display text-[26px] font-semibold leading-[1.12] text-drift-text">
              Algo quebrou nesta tela.
            </h1>
            <p className="mt-2.5 text-[15px] leading-normal text-drift-body">
              Seus posts e sua chave estão salvos. Recarregar costuma resolver.
            </p>
            <pre className="mt-4 whitespace-pre-wrap break-words rounded-xl bg-drift-surf2 p-3 font-mono text-[12px] leading-normal text-drift-body">
              {msg}
            </pre>
          </div>
          <div className="flex flex-col gap-2.5 px-4 pb-[30px] pt-6">
            <button type="button" className={`${BTN.ink} w-full`} onClick={this.handleReload}>
              Recarregar
            </button>
            <button type="button" className={`${BTN.line} w-full`} onClick={() => void this.copyDetails()}>
              {detailsCopied ? 'Detalhes copiados' : 'Copiar detalhes'}
            </button>
            <button type="button" className={`${BTN.alert} w-full`} onClick={() => void this.openWipe()}>
              Apagar tudo deste aparelho…
            </button>
          </div>
        </div>

        {wipeStep !== 'idle' && (
          <WipeSheet
            step={wipeStep}
            exportedNsec={this.state.exportedNsec}
            exportFailed={this.state.exportFailed}
            keyCopied={this.state.keyCopied}
            savedKey={this.state.savedKey}
            onCopyKey={() => void this.copyKey()}
            onToggleSaved={(v) => this.setState({ savedKey: v })}
            onCancel={this.closeWipe}
            onContinue={this.toStep2}
            onWipe={() => void this.doWipe()}
          />
        )}
      </div>
    )
  }
}

function WipeSheet({
  step,
  exportedNsec,
  exportFailed,
  keyCopied,
  savedKey,
  onCopyKey,
  onToggleSaved,
  onCancel,
  onContinue,
  onWipe,
}: {
  step: Exclude<WipeStep, 'idle'>
  exportedNsec: string | null
  exportFailed: boolean
  keyCopied: boolean
  savedKey: boolean
  onCopyKey: () => void
  onToggleSaved: (v: boolean) => void
  onCancel: () => void
  onContinue: () => void
  onWipe: () => void
}) {
  const sheetRef = useRef<HTMLDivElement | null>(null)
  useFocusTrap(sheetRef)
  const wiping = step === 'wiping'
  const isStep1 = step === 'step1'

  return (
    // Fundo escuro sem ação de toque: só Cancelar (ou Esc) fecha.
    <div className="fixed inset-0 z-[9999] flex items-end justify-center bg-[rgba(10,10,10,0.45)]">
      <div
        ref={sheetRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="drift-wipe-title"
        aria-describedby="drift-wipe-desc"
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !wiping) onCancel()
        }}
        className="w-full max-w-md rounded-t-[24px] bg-drift-surface px-[18px] pb-[22px] shadow-[0_-8px_30px_rgba(0,0,0,0.18)]"
      >
        <div aria-hidden className="mx-auto mb-1 mt-2 h-[5px] w-10 rounded-full bg-drift-line" />
        <p className="pt-1.5 text-[13px] font-medium text-drift-warning">{isStep1 ? 'Passo 1 de 2' : 'Passo 2 de 2'}</p>
        <h2 id="drift-wipe-title" className="tracking-head mt-1 font-display text-[22px] font-bold text-drift-text">
          {isStep1 ? 'Antes, copie sua chave.' : 'Apagar tudo deste aparelho?'}
        </h2>
        <p id="drift-wipe-desc" className="mt-2 text-[14px] leading-normal text-drift-body">
          {isStep1
            ? 'Apagar tudo remove também a chave deste aparelho. Sem ela, você perde esta conta para sempre.'
            : 'Posts salvos, ajustes e a sua chave somem deste aparelho. Não dá para desfazer.'}
        </p>

        {isStep1 ? (
          <>
            {exportFailed ? (
              <p className="mt-3.5 rounded-xl border-[1.5px] border-drift-warning p-3 text-[13px] leading-normal text-drift-text">
                Não conseguimos ler a chave deste aparelho. Se você não tem um backup, apagar agora perde a conta
                permanentemente.
              </p>
            ) : (
              <button
                type="button"
                className={`${BTN.line} mt-3.5 w-full`}
                onClick={onCopyKey}
                disabled={!exportedNsec}
              >
                <Icon name={keyCopied ? 'check' : 'copiar'} size={18} />
                {keyCopied ? 'Chave copiada' : exportedNsec ? 'Copiar minha chave' : 'Lendo a chave…'}
              </button>
            )}

            <label className="mt-3 flex min-h-11 cursor-pointer items-center gap-3 text-[14px] font-medium text-drift-text">
              <input
                type="checkbox"
                checked={savedKey}
                onChange={(e) => onToggleSaved(e.target.checked)}
                className="h-[22px] w-[22px] flex-none cursor-pointer rounded-md accent-drift-text focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text"
              />
              Guardei minha chave em outro lugar
            </label>

            <div className="mt-3 flex gap-2.5">
              <button type="button" className={`${BTN.line} flex-1`} onClick={onCancel}>
                Cancelar
              </button>
              <button type="button" className={`${BTN.alert} flex-1`} onClick={onContinue} disabled={!savedKey}>
                Continuar
              </button>
            </div>
            <p className="mt-3.5 text-[12px] leading-[1.45] text-drift-muted">
              No passo 2: “Apagar tudo, inclusive a chave”.
            </p>
          </>
        ) : (
          <div className="mt-4 flex gap-2.5">
            <button type="button" className={`${BTN.line} flex-1`} onClick={onCancel} disabled={wiping}>
              Cancelar
            </button>
            <button type="button" className={`${BTN.alert} flex-1`} onClick={onWipe} disabled={wiping}>
              {wiping ? 'Apagando…' : 'Apagar tudo, inclusive a chave'}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
