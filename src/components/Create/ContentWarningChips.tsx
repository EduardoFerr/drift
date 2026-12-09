/**
 * Avisos de conteúdo em português (v3.1, 04a/03b). Mesmo conjunto no post
 * e na resposta. O valor no protocolo não muda (nsfw/violence/spoiler/ad);
 * só o rótulo visível.
 *
 * Alvo de toque de 44 px; o desenho do chip tem 36 px (como no design).
 */
import { CONTENT_WARNING_VALUES, type ContentWarning } from '../../types/drift'
import { Icon } from '../Brand/Brand'

export const CONTENT_WARNING_LABEL: Record<ContentWarning, string> = {
  nsfw: 'Sensível',
  violence: 'Violência',
  spoiler: 'Spoiler',
  ad: 'Publicidade',
}

/** Rótulo visível de um aviso vindo da rede (desconhecido passa como veio). */
export function contentWarningLabel(cw: string): string {
  return (CONTENT_WARNING_LABEL as Record<string, string>)[cw] ?? cw
}

function Chip({
  label,
  active,
  disabled,
  onClick,
}: {
  label: string
  active: boolean
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      disabled={disabled}
      onClick={onClick}
      className="group flex min-h-11 items-center rounded-full focus:outline-none disabled:opacity-40"
    >
      <span
        className={`inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 font-sans text-[13px] font-semibold group-focus-visible:ring-2 group-focus-visible:ring-drift-text ${
          active
            ? 'bg-drift-text text-drift-bg'
            : 'text-drift-text ring-[1.5px] ring-inset ring-drift-line'
        }`}
      >
        {active && <Icon name="check" size={14} strokeWidth={2.5} />}
        {label}
      </span>
    </button>
  )
}

export function ContentWarningChips({
  value,
  onChange,
  disabled = false,
  label = 'Aviso de conteúdo',
  showLabel = true,
}: {
  value: ContentWarning | null
  onChange: (v: ContentWarning | null) => void
  disabled?: boolean
  label?: string
  showLabel?: boolean
}) {
  return (
    <div role="radiogroup" aria-label={label}>
      {showLabel && (
        <div className="mb-1 font-sans text-[12px] font-semibold text-drift-muted">{label}</div>
      )}
      <div className="flex flex-wrap gap-x-2">
        <Chip label="Sem aviso" active={value === null} disabled={disabled} onClick={() => onChange(null)} />
        {CONTENT_WARNING_VALUES.map((cw) => (
          <Chip
            key={cw}
            label={CONTENT_WARNING_LABEL[cw]}
            active={value === cw}
            disabled={disabled}
            onClick={() => onChange(cw)}
          />
        ))}
      </div>
    </div>
  )
}
