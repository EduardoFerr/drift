/**
 * Aviso de conteúdo sobre o card (v3.1 · 01d). O post fica borrado por
 * baixo; o aviso diz o motivo marcado por quem publicou e deixa o leitor
 * escolher: Mostrar ou Pular (vai para o próximo post).
 *
 * Também cobre o filtro pessoal: autor silenciado (pode mostrar) e
 * bloqueado (não mostra; desbloquear fica em Configurações).
 */
import { Icon } from '../Brand/Brand'
import { contentWarningLabel } from '../Create/ContentWarningChips'

export function contentWarningTitle(reason: string | null, modReason?: 'blocked' | 'muted'): string {
  if (modReason === 'blocked') return 'Você bloqueou esta pessoa'
  if (modReason === 'muted') return 'Você silenciou esta pessoa'
  if (reason === 'nsfw') return 'Aviso: conteúdo sensível'
  if (reason) return `Aviso: ${contentWarningLabel(reason).toLowerCase()}`
  return 'Aviso de conteúdo'
}

export function contentWarningBody(modReason?: 'blocked' | 'muted'): string {
  if (modReason === 'blocked') return 'Nada dessa pessoa aparece para você. Desbloqueie em Configurações › Pessoas e listas.'
  if (modReason === 'muted') return 'Os posts dessa pessoa somem só para você. Você escolhe se quer ver este.'
  return 'Quem publicou marcou este post. Você escolhe se quer ver.'
}

export function ContentWarningGate({
  reason,
  modReason,
  onShow,
  onSkip,
}: {
  reason: string | null
  modReason?: 'blocked' | 'muted'
  onShow: () => void
  onSkip?: () => void
}) {
  const canShow = modReason !== 'blocked'
  return (
    <div
      className="absolute inset-0 z-20 flex flex-col justify-center bg-black/70 px-7 pr-20 font-sans text-white"
      data-testid="content-warning-gate"
      data-no-longpress="true"
    >
      <span aria-hidden="true" className="mb-3">
        <Icon name="aviso" size={28} />
      </span>
      <h2 className="font-display text-[22px] font-bold leading-tight tracking-head">
        {contentWarningTitle(reason, modReason)}
      </h2>
      <p className="mt-1.5 text-[15px] leading-snug text-white">{contentWarningBody(modReason)}</p>
      <div className="mt-4 flex gap-2.5">
        {canShow && (
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              onShow()
            }}
            className="min-h-11 min-w-11 rounded-xl bg-white px-4 text-[15px] font-semibold text-black focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black"
          >
            Mostrar
          </button>
        )}
        {onSkip && (
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              onSkip()
            }}
            className="min-h-11 min-w-11 rounded-xl border-[1.5px] border-white bg-white/10 px-4 text-[15px] font-semibold text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            Pular
          </button>
        )}
      </div>
    </div>
  )
}
