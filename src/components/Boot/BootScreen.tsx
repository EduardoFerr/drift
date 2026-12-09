/**
 * BootScreen — substitui `BootView` (App.tsx) no redesign v3.1.
 *
 * - 14a Abertura: símbolo animado + marca + "Conectando…". É tudo o que
 *   aparece se o boot terminar em menos de 8 s.
 * - 14b Abertura demorando: depois de 8 s (ou se o boot falhar), lista de
 *   checks em texto humano ("Rede · nenhum relay respondeu") e as saídas:
 *   "Abrir sem conexão" (quando banco e chave já estão prontos),
 *   "Tentar de novo" (só recarrega; não apaga nada) e "Mais opções"
 *   (forçar atualização; apagar dados deste aparelho com confirmação).
 *
 * Mesmas entradas do `BootView`: `state: BootState`. `onOpenOffline` é
 * opcional: sem ele, o botão "Abrir sem conexão" não aparece.
 */
import { useEffect, useState } from 'react'
import type { BootState } from '../../lib/bootstrap'
import { useSyncStore } from '../../lib/sync'
import { DriftSymbol, Icon } from '../Brand/Brand'
import { BTN } from './buttons'
import { BOOT_SLOW_MS, describeBoot, type BootCheck } from './boot-checks'
import { forceUpdateAndReload, reloadPage, wipeLocalAndReload } from './recovery'
import { Splash } from './Splash'

export interface BootScreenProps {
  state: BootState
  /** Abre o app com o que já está salvo (banco + chave prontos). */
  onOpenOffline?: () => void
  /** Só para teste. Padrão: 8 s. */
  slowAfterMs?: number
}

/** Números em IBM Plex Mono; o resto em Inter. */
function withMonoNumbers(text: string) {
  return text.split(/(\d+)/).map((part, i) =>
    /^\d+$/.test(part) ? (
      <span key={i} className="font-mono">
        {part}
      </span>
    ) : (
      part
    ),
  )
}

function CheckRow({ check, first }: { check: BootCheck; first: boolean }) {
  return (
    <li
      className={`flex min-h-11 items-center gap-2.5 px-3.5 ${first ? '' : 'border-t border-drift-line'}`}
      data-check={check.id}
      data-tone={check.tone}
    >
      <span
        aria-hidden
        className={`h-2 w-2 flex-none rounded-full ${
          check.tone === 'alert'
            ? 'bg-drift-warning'
            : check.tone === 'pending'
            ? 'border border-drift-muted'
            : 'bg-drift-muted'
        }`}
      />
      <span className="flex-1 text-[14px] font-medium text-drift-text">{check.label}</span>
      <span className={`text-right text-[13px] ${check.tone === 'alert' ? 'text-drift-warning' : 'text-drift-muted'}`}>
        <span className="sr-only">: </span>
        {withMonoNumbers(check.value)}
      </span>
    </li>
  )
}

export function BootScreen({ state, onOpenOffline, slowAfterMs = BOOT_SLOW_MS }: BootScreenProps) {
  const [slow, setSlow] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [confirmWipe, setConfirmWipe] = useState(false)
  const [busy, setBusy] = useState(false)
  // Contagem ao vivo do subscribe (bug #4: loading honesto).
  const syncEvents = useSyncStore((s) => s.eventsReceived)

  useEffect(() => {
    const t = setTimeout(() => setSlow(true), slowAfterMs)
    return () => clearTimeout(t)
  }, [slowAfterMs])

  const report = describeBoot(state, slow)

  if (report.view === 'splash') {
    const status =
      report.status === 'Conectando…' && state.step === 'sync' && syncEvents > 0
        ? `Recebendo ${syncEvents} eventos…`
        : report.status
    return <Splash status={status} />
  }

  const showOffline = report.canOpenOffline && !!onOpenOffline

  return (
    <main className="flex min-h-[100dvh] flex-col bg-drift-bg font-sans text-drift-text" aria-labelledby="drift-boot-title">
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col">
        <div className="flex flex-1 flex-col items-center justify-center px-[26px] pt-10">
          <DriftSymbol size={120} />
          <h1
            id="drift-boot-title"
            className="tracking-head mt-[26px] text-center font-display text-[24px] font-semibold leading-[1.15] text-drift-text"
          >
            {report.title}
          </h1>
          <p className="mt-2.5 text-center text-[15px] leading-normal text-drift-body">{report.text}</p>

          <ul
            aria-label="Estado da abertura"
            className="mt-[18px] w-full overflow-hidden rounded-[14px] border border-drift-line bg-drift-surface"
          >
            {report.checks.map((c, i) => (
              <CheckRow key={c.id} check={c} first={i === 0} />
            ))}
          </ul>

          {report.errorDetail && (
            <pre className="mt-3 w-full whitespace-pre-wrap break-words rounded-xl bg-drift-surf2 p-3 font-mono text-[12px] leading-normal text-drift-body">
              {report.errorDetail}
            </pre>
          )}
        </div>

        <div className="flex flex-col gap-2.5 px-4 pb-[26px] pt-6">
          {showOffline && (
            <button type="button" className={`${BTN.ink} w-full`} onClick={onOpenOffline}>
              Abrir sem conexão
            </button>
          )}
          <button
            type="button"
            className={`${showOffline ? BTN.line : BTN.ink} w-full`}
            onClick={reloadPage}
          >
            Tentar de novo
          </button>
          <button
            type="button"
            className={`${BTN.ghost} w-full text-[13px]`}
            aria-expanded={moreOpen}
            aria-controls="drift-boot-more"
            onClick={() => {
              setMoreOpen((v) => !v)
              setConfirmWipe(false)
            }}
          >
            Mais opções: limpar cache, forçar atualização
          </button>

          {moreOpen && (
            <div id="drift-boot-more" className="flex flex-col gap-2.5 rounded-2xl border border-drift-line bg-drift-surface p-3.5">
              <button
                type="button"
                disabled={busy}
                className={`${BTN.line} w-full`}
                onClick={() => {
                  setBusy(true)
                  void forceUpdateAndReload()
                }}
              >
                <Icon name="camadas" size={18} />
                Forçar atualização
              </button>
              <p className="text-[12px] leading-[1.45] text-drift-muted">
                Limpa o cache do app e baixa a versão atual. Não apaga seus posts nem sua chave.
              </p>

              {!confirmWipe ? (
                <button type="button" disabled={busy} className={`${BTN.alert} w-full`} onClick={() => setConfirmWipe(true)}>
                  Apagar dados deste aparelho…
                </button>
              ) : (
                <div role="group" aria-labelledby="drift-boot-wipe" className="flex flex-col gap-2.5">
                  <p id="drift-boot-wipe" className="text-[14px] leading-normal text-drift-body">
                    <strong className="font-semibold text-drift-text">Apagar tudo, inclusive a chave?</strong> Posts
                    salvos, ajustes e a chave somem deste aparelho. Só dá para recuperar a chave se você fez backup.
                  </p>
                  <div className="flex gap-2.5">
                    <button type="button" disabled={busy} className={`${BTN.line} flex-1`} onClick={() => setConfirmWipe(false)}>
                      Cancelar
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      className={`${BTN.alert} flex-1`}
                      onClick={() => {
                        setBusy(true)
                        void wipeLocalAndReload()
                      }}
                    >
                      Apagar tudo
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </main>
  )
}
