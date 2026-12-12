/**
 * Aviso de tempo acelerado — só em desenvolvimento, só com escala ≠ 1
 * (`VITE_DRIFT_TIME_SCALE`, ver config/time-scale.ts).
 *
 * Etiqueta pequena no topo, sem capturar toque, para ninguém confundir
 * print de teste com o app real. Em produção a escala é sempre 1 e o
 * chamador nem monta este componente.
 */
import { TIME_SCALE } from '../../config/time-scale'

export function timeScaleLabel(scale: number): string {
  return `Tempo acelerado ×${scale.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}`
}

export function TimeScaleBadge() {
  if (TIME_SCALE === 1) return null
  return (
    <div
      role="status"
      data-testid="time-scale-badge"
      className="pointer-events-none fixed left-1/2 top-1 z-[1000] -translate-x-1/2 rounded-full border border-drift-warning/40 bg-drift-bg/90 px-2 py-0.5 font-sans text-[10px] font-semibold text-drift-warning"
    >
      {timeScaleLabel(TIME_SCALE)}
    </div>
  )
}
