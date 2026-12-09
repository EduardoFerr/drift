/**
 * DialogHost — renderiza o dialog atual do `useDialogStore`.
 *
 * Mountado uma vez em App.tsx (próximo dos overlays globais). Observa
 * `dialogStore.current` e renderiza modal centrado conforme `kind`:
 *
 *   - 'alert'   → mensagem + 1 botão OK
 *   - 'confirm' → mensagem + 2 botões (Cancelar/OK; OK destrutivo opcional)
 *   - 'prompt'  → mensagem + input + 2 botões
 *
 * Visual v3.1: cartão `drift-surface` (~340px), título 17 px semibold em
 * caixa normal, texto 14 px, botões `Btn` (line = Cancelar, ink = OK,
 * alert = ação que apaga), alvo ≥ 44 px.
 *
 * Acessibilidade: role=dialog aria-modal=true, ESC fecha (cancela),
 * Enter no prompt confirma, focus auto no botão primário ou input.
 * Enter com foco em um botão fica com o botão (Cancelar não vira OK).
 * Tab e Shift+Tab ficam presos nos controles do diálogo; o resto da
 * página fica `inert` enquanto ele está aberto (o diálogo vai por portal
 * para o <body>, fora do #root) e, ao fechar, o foco volta para onde
 * estava.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
// `m` é o primitive leve do framer-motion (LazyMotion). Features via main.tsx.
import { m, AnimatePresence } from 'framer-motion'
import { resolveCurrent, useDialogStore } from '../../lib/dialog'
import { Btn, FOCUS } from '../Settings/v31-ui'

export function DialogHost() {
  const current = useDialogStore((s) => s.current)
  return (
    <AnimatePresence>
      {current && <DialogModal key={kindKey(current)} />}
    </AnimatePresence>
  )
}

function kindKey(req: { kind: string; message: string }): string {
  // Garante remount entre dialogs sucessivos pra inputs/focus reagirem
  return `${req.kind}-${req.message.slice(0, 32)}-${Date.now()}`
}

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), [href], select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * Deixa `inert` todo filho do <body> que não contém o diálogo (o #root e
 * outros portais). Devolve a função que desfaz — só tira o `inert` que
 * ela mesma pôs.
 */
function inertOutside(box: HTMLElement): () => void {
  const touched: HTMLElement[] = []
  for (const el of Array.from(document.body.children)) {
    if (!(el instanceof HTMLElement) || el.contains(box) || el.hasAttribute('inert')) continue
    if (el.tagName === 'SCRIPT' || el.tagName === 'STYLE') continue
    el.setAttribute('inert', '')
    touched.push(el)
  }
  return () => {
    for (const el of touched) el.removeAttribute('inert')
  }
}

function DialogModal() {
  const current = useDialogStore((s) => s.current)
  const [inputValue, setInputValue] = useState(
    current?.kind === 'prompt' ? (current.options.defaultValue ?? '') : '',
  )
  const inputRef = useRef<HTMLInputElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  // Quem tinha o foco antes de abrir (volta para lá ao fechar).
  const returnFocusRef = useRef<Element | null>(typeof document !== 'undefined' ? document.activeElement : null)
  const open = current !== null

  // Fundo inert enquanto aberto; ao fechar (ou desmontar), tira o inert e
  // devolve o foco. Layout effect: roda antes do auto-foco abaixo.
  useLayoutEffect(() => {
    const box = boxRef.current
    if (!open || !box) return
    const restore = inertOutside(box)
    const back = returnFocusRef.current
    return () => {
      restore()
      if (back instanceof HTMLElement && back.isConnected) back.focus()
    }
  }, [open])

  // Auto-focus: input pra prompt, OK pros outros.
  useEffect(() => {
    if (current?.kind === 'prompt') {
      inputRef.current?.focus()
      inputRef.current?.select()
    } else {
      boxRef.current?.querySelector<HTMLButtonElement>('[data-testid="dialog-ok"]')?.focus()
    }
  }, [current?.kind])

  // ESC = cancela; Enter = confirma (em prompt + confirm).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!current) return
      if (e.key === 'Escape') {
        e.preventDefault()
        handleCancel()
      } else if (e.key === 'Tab') {
        // Foco preso: do último volta ao primeiro e vice-versa.
        const box = boxRef.current
        if (!box) return
        const items = Array.from(box.querySelectorAll<HTMLElement>(FOCUSABLE))
        if (items.length === 0) {
          e.preventDefault()
          return
        }
        const first = items[0]!
        const last = items[items.length - 1]!
        const active = document.activeElement
        const inside = active instanceof Node && box.contains(active)
        if (e.shiftKey && (!inside || active === first)) {
          e.preventDefault()
          last.focus()
        } else if (!e.shiftKey && (!inside || active === last)) {
          e.preventDefault()
          first.focus()
        }
      } else if (e.key === 'Enter') {
        // Em <input>, Enter já dispara form submit — só interceptamos
        // pra alert/confirm (sem input). Em prompt o input lida com Enter
        // no próprio onKeyDown abaixo. Com foco num botão (ex.: Cancelar),
        // o Enter fica com o botão: nunca confirma uma ação que apaga por
        // engano.
        const onButton = e.target instanceof HTMLElement && e.target.closest('button')
        if (current.kind !== 'prompt' && !onButton) {
          e.preventDefault()
          handleOk()
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current])

  if (!current) return null

  function handleOk() {
    if (!current) return
    if (current.kind === 'prompt') resolveCurrent(inputValue)
    else if (current.kind === 'confirm') resolveCurrent(true)
    else resolveCurrent(undefined)
  }

  function handleCancel() {
    if (!current) return
    if (current.kind === 'prompt') resolveCurrent(null)
    else if (current.kind === 'confirm') resolveCurrent(false)
    else resolveCurrent(undefined) // alert: ESC fecha igualmente
  }

  const showCancel = current.kind !== 'alert'
  const danger = current.kind === 'confirm' && current.options.dangerous === true
  const okLabel =
    current.options.okLabel ??
    (current.kind === 'alert' ? 'OK' : 'Confirmar')
  const cancelLabel =
    (current.kind === 'confirm' || current.kind === 'prompt'
      ? current.options.cancelLabel
      : undefined) ?? 'Cancelar'

  return createPortal(
    <m.div
      key="dialog-backdrop"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-drift-bg/80 px-4 backdrop-blur-sm"
      onClick={(e) => {
        // Click fora do modal cancela (mesma semântica de native).
        if (e.target === e.currentTarget) handleCancel()
      }}
    >
      <m.div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={current.options.title ? 'dialog-title' : undefined}
        aria-label={current.options.title ? undefined : 'Aviso'}
        aria-describedby="dialog-message"
        initial={{ opacity: 0, y: 8, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 8, scale: 0.98 }}
        transition={{ duration: 0.18, ease: [0.34, 1.56, 0.64, 1] }}
        className="w-full max-w-[340px] rounded-2xl bg-drift-surface p-5 font-sans shadow-drift-sm ring-1 ring-inset ring-drift-line"
      >
        {current.options.title && (
          <h2 id="dialog-title" className="mb-2 text-[17px] font-semibold leading-snug text-drift-text">
            {current.options.title}
          </h2>
        )}

        <p id="dialog-message" className="whitespace-pre-wrap text-[14px] leading-[1.5] text-drift-body">
          {current.message}
        </p>

        {current.kind === 'prompt' && (
          <input
            ref={inputRef}
            type="text"
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                handleOk()
              }
            }}
            aria-labelledby="dialog-message"
            placeholder={current.options.placeholder}
            maxLength={current.options.maxLength}
            className={`mt-4 min-h-12 w-full rounded-xl bg-drift-surface px-3.5 text-[15px] text-drift-text ring-[1.5px] ring-inset ring-drift-line placeholder:text-drift-muted ${FOCUS}`}
          />
        )}

        <div className="mt-5 flex gap-2">
          {showCancel && (
            <Btn kind="line" className="min-h-11 flex-1" onClick={handleCancel} testId="dialog-cancel">
              {cancelLabel}
            </Btn>
          )}
          <Btn
            kind={danger ? 'alert' : 'ink'}
            className="min-h-11 flex-1"
            onClick={handleOk}
            testId="dialog-ok"
          >
            {okLabel}
          </Btn>
        </div>
      </m.div>
    </m.div>,
    document.body,
  )
}
