import { useEffect, useRef } from 'react'

/**
 * Esc fecha a folha (02a, 02c) e só ela: roda na captura e para a
 * propagação, para o Esc do PostViewer (que fecha o post) não disparar
 * junto. SlideUpOverlay prende o foco mas não trata Esc.
 */
export function useSheetEscape(onClose: () => void): void {
  const ref = useRef(onClose)
  ref.current = onClose
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      e.stopImmediatePropagation()
      e.preventDefault()
      ref.current()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
}
