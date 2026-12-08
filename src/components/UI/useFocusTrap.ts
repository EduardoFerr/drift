import { useEffect, type RefObject } from 'react'
import { trapFocus } from '../../lib/focus-trap'

/** Prende o foco em `ref` enquanto montado e devolve ao fechar. */
export function useFocusTrap(ref: RefObject<HTMLElement | null>, active = true): void {
  useEffect(() => {
    const el = ref.current
    if (!active || !el) return
    return trapFocus(el)
  }, [ref, active])
}
