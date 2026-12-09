/**
 * InstallSheet — substitui `InstallModal` (App.tsx). Folha de baixo com o
 * passo a passo do iPhone ("Como instalar", 17b) ou o botão de instalar
 * nos navegadores que têm o pedido nativo.
 *
 * Mesmas entradas do `InstallModal` (`onClose`) mais `install` opcional:
 * passe o estado do `useInstallPrompt` de quem abriu, porque o evento
 * `beforeinstallprompt` só chega uma vez e um hook montado depois não o vê.
 */
import { useInstallPrompt, type InstallPromptState } from '../../hooks/useInstallPrompt'
import { DriftSymbol, Icon } from '../Brand/Brand'
import { SlideUpOverlay } from '../UI/SlideUpOverlay'
import { BTN } from '../Boot/buttons'

export interface InstallSheetProps {
  onClose: () => void
  install?: InstallPromptState
}

export function InstallSheet({ onClose, install }: InstallSheetProps) {
  const own = useInstallPrompt()
  const ip = install ?? own
  const native = ip.kind === 'native'

  return (
    <SlideUpOverlay
      onClose={onClose}
      variant="bottom-sheet"
      dragToDismiss
      dragHandleVisible
      ariaLabel="Instalar o drift"
    >
      <div className="px-[18px] pb-[26px] pt-1.5 font-sans text-drift-text">
        <div className="flex items-center gap-3">
          <DriftSymbol size={36} />
          <h2 className="tracking-head font-display text-[22px] font-bold text-drift-text">Instalar o drift</h2>
        </div>
        <p className="mt-2 text-[14px] leading-normal text-drift-body">
          Abre mais rápido e funciona sem conexão. Sem loja de apps.
        </p>

        {native ? (
          <button
            type="button"
            className={`${BTN.ink} mt-4 w-full`}
            onClick={async () => {
              await ip.install()
              onClose()
            }}
          >
            Instalar
          </button>
        ) : (
          <ol className="mt-4 flex flex-col gap-3" aria-label="Como instalar no iPhone">
            {[
              <>
                Toque em <strong className="font-semibold text-drift-text">Compartilhar</strong>{' '}
                <span className="inline-flex align-middle text-drift-text">
                  <Icon name="compartilhar" size={18} label="(quadrado com seta)" />
                </span>{' '}
                na barra do Safari.
              </>,
              <>
                Role e toque em <strong className="font-semibold text-drift-text">Adicionar à Tela de Início</strong>.
              </>,
              <>
                Confirme em <strong className="font-semibold text-drift-text">Adicionar</strong>. O drift abre em tela
                cheia, sem a barra do Safari.
              </>,
            ].map((step, i) => (
              <li key={i} className="flex gap-3 text-[14px] leading-normal text-drift-body">
                <span className="flex h-6 w-6 flex-none items-center justify-center rounded-full bg-drift-surf2 font-mono text-[12px] font-semibold text-drift-text">
                  {i + 1}
                </span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
        )}

        <div className="mt-4 flex gap-2.5">
          {!native && (
            <button type="button" className={`${BTN.ink} flex-1`} onClick={onClose}>
              Entendi
            </button>
          )}
          <button
            type="button"
            className={`${BTN.line} flex-1`}
            onClick={() => {
              ip.setDismissed(true)
              onClose()
            }}
          >
            Não mostrar de novo
          </button>
        </div>
      </div>
    </SlideUpOverlay>
  )
}
