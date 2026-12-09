/**
 * MultiTabModal — design 14d "Outra aba aberta" (de-para F05).
 *
 * Aparece quando o OPFS recusa o banco porque outra aba do mesmo site já
 * o segura (db.worker → 'MULTI_TAB_CONFLICT' → bootstrap em
 * step='error'). Duas saídas:
 *   - "Usar aqui (a outra aba para)": pede a vez por BroadcastChannel
 *     (ver Boot/tab-takeover.ts) e recarrega esta aba.
 *   - "Fechar esta aba": `window.close()`. O navegador só deixa fechar
 *     abas abertas por script; se não fechar, avisamos.
 *
 * Não fecha com Esc nem com toque fora: a pessoa precisa escolher.
 * Foco preso no cartão.
 */
import { useRef, useState } from 'react'
import { useFocusTrap } from './useFocusTrap'
import { BTN } from '../Boot/buttons'
import { requestTabTakeover, TAKEOVER_RELOAD_MS } from '../Boot/tab-takeover'

export function MultiTabModal() {
  const cardRef = useRef<HTMLDivElement | null>(null)
  useFocusTrap(cardRef)
  const [taking, setTaking] = useState(false)
  const [closeFailed, setCloseFailed] = useState(false)

  function takeOverHere() {
    if (taking) return
    setTaking(true)
    requestTabTakeover()
    setTimeout(() => window.location.reload(), TAKEOVER_RELOAD_MS)
  }

  function closeTab() {
    window.close()
    // Se ainda estamos aqui, o navegador não deixou fechar.
    setTimeout(() => setCloseFailed(true), 300)
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-[rgba(10,10,10,0.72)] px-5 font-sans">
      <div
        ref={cardRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="drift-multitab-title"
        aria-describedby="drift-multitab-desc"
        className="w-full max-w-sm rounded-[22px] bg-drift-surface p-[22px] text-drift-text"
      >
        <h2
          id="drift-multitab-title"
          className="tracking-head font-display text-[22px] font-semibold leading-[1.15] text-drift-text"
        >
          O drift já está aberto em outra aba.
        </h2>
        <p id="drift-multitab-desc" className="mt-2.5 text-[14px] leading-normal text-drift-body">
          Duas abas com a mesma chave podem gravar a mesma coisa duas vezes. Use uma de cada vez.
        </p>
        <div className="mt-[18px] flex flex-col gap-2">
          <button type="button" className={`${BTN.ink} w-full`} onClick={takeOverHere} disabled={taking} aria-busy={taking}>
            {taking ? 'Abrindo aqui…' : 'Usar aqui (a outra aba para)'}
          </button>
          <button type="button" className={`${BTN.ghost} w-full`} onClick={closeTab}>
            Fechar esta aba
          </button>
        </div>
        {closeFailed && (
          <p role="status" className="mt-2 text-center text-[13px] text-drift-muted">
            O navegador não deixou fechar. Feche esta aba pela barra de abas.
          </p>
        )}
      </div>
    </div>
  )
}
