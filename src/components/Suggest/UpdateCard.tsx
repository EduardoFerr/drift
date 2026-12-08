/**
 * Desenho do 14e (atualização), separado do hook do service worker
 * (UI/UpdatePrompt.tsx) para poder ser testado sem o módulo virtual do PWA.
 * A versão nova não é conhecida antes de aplicar (o SW em espera não diz
 * o número), por isso o título não traz número.
 */
import { Icon } from '../Brand/Brand'
import { SuggestCard } from './SuggestCard'

export function UpdateCard({
  visible,
  onUpdate,
  onLater,
}: {
  visible: boolean
  onUpdate: () => void
  onLater: () => void
}) {
  if (!visible) return null
  return (
    <SuggestCard
      kind="update"
      live
      icon={<Icon name="camadas" size={24} />}
      title="Nova versão disponível"
      text="Nada muda sem você aceitar."
      laterLabel="Mais tarde"
      primaryLabel="Atualizar"
      onLater={onLater}
      onPrimary={onUpdate}
    />
  )
}
