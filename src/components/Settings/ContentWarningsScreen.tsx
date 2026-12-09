/**
 * Avisos de conteúdo (v3.1 · tela 16c) — os três filtros que o app já
 * tem (`show_nsfw_default`, `hide_spoilers`, `hide_ads`), com a regra do
 * §25: quem publica marca o próprio post; o drift não usa classificador
 * nem lista escondida. Tudo local (§28): vale só neste aparelho.
 */
import { FullPageCard } from '../UI/FullPageCard'
import { setPref, usePrefsStore } from '../../lib/prefs'
import { Group, Note, ToggleRow } from './v31-ui'

/** Resumo de uma linha para a entrada em Ajustes (09). */
export function contentWarningsSummary(p: {
  show_nsfw_default: boolean
  hide_spoilers: boolean
  hide_ads: boolean
}): string {
  const parts = [
    p.show_nsfw_default ? 'Sensível sem borrar' : 'Borrar sensível',
    p.hide_spoilers ? 'esconder spoiler' : 'spoiler à vista',
  ]
  if (p.hide_ads) parts.push('sem divulgação')
  return parts.join(' · ')
}

export function ContentWarningsScreen({ onClose }: { onClose: () => void }) {
  const showNsfw = usePrefsStore((s) => s.show_nsfw_default)
  const hideSpoilers = usePrefsStore((s) => s.hide_spoilers)
  const hideAds = usePrefsStore((s) => s.hide_ads)

  return (
    <FullPageCard onClose={onClose} title="Avisos de conteúdo" ariaLabel="Avisos de conteúdo">
      <div className="pb-6 font-sans">
        <p className="mx-4 text-[14px] leading-[1.5] text-drift-body">
          Quem publica marca o próprio post. O drift não usa classificador nem lista escondida (§25).
        </p>
        <Group title="Sensível e violência">
          <ToggleRow
            label="Mostrar sem borrar"
            sub={
              showNsfw
                ? 'Ligado: a imagem marcada chega sem borrão'
                : 'Desligado: a imagem chega borrada e você toca para ver'
            }
            checked={showNsfw}
            onChange={(v) => void setPref('show_nsfw_default', v)}
          />
        </Group>
        <Group title="Spoiler">
          <ToggleRow
            label="Esconder do feed"
            sub="O post fica fechado até você abrir"
            checked={hideSpoilers}
            onChange={(v) => void setPref('hide_spoilers', v)}
          />
        </Group>
        <Group title="Publicidade">
          <ToggleRow
            label="Esconder divulgação"
            sub="O drift não tem anúncio pago; isto é o autor avisando que divulga algo"
            checked={hideAds}
            onChange={(v) => void setPref('hide_ads', v)}
          />
        </Group>
        <Note>Vale só neste aparelho. Não muda o que os outros veem.</Note>
      </div>
    </FullPageCard>
  )
}
