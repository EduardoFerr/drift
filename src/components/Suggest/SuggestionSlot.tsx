/**
 * SuggestionSlot — o cartão único de sugestões (design 17b, de-para
 * F88/F111). Substitui os banners empilhados (DiscoverNudgeBanner,
 * LensNudgeBanner) e a abertura automática do `InstallModal`.
 *
 * - Um cartão por vez, acima da barra de navegação.
 * - Some enquanto houver tela/folha aberta (layer) ou o aviso de
 *   atualização (14e) estiver na tela.
 * - "Depois" esconde de vez (mesmas preferências de antes).
 * - No iPhone (Safari), a ação de instalar vira "Como instalar" e abre o
 *   passo a passo (InstallSheet).
 */
import { useInstallPrompt, type InstallPromptState } from '../../hooks/useInstallPrompt'
import { pushLayer, useLayerStack } from '../../lib/layer-stack'
import { DriftSymbol, Icon } from '../Brand/Brand'
import { InstallSheet } from './InstallSheet'
import { SuggestCard } from './SuggestCard'
import { useSuggestSlotStore } from './suggest-store'
import { dismissDiscover, dismissLens, pickSuggestion, useSuggestionInputs } from './suggestions'

function logFail(what: string) {
  return (err: unknown) => console.warn(`[SuggestionSlot] ${what} falhou:`, err)
}

export function SuggestionSlot({ install }: { install?: InstallPromptState }) {
  const own = useInstallPrompt()
  const ip = install ?? own
  const inputs = useSuggestionInputs(ip.available)
  const layerOpen = useLayerStack((s) => s.layers.length > 0)
  const updateVisible = useSuggestSlotStore((s) => s.updateVisible)

  if (layerOpen || updateVisible) return null
  const kind = pickSuggestion(inputs)

  if (kind === 'install') {
    const ios = ip.kind === 'ios-safari'
    return (
      <SuggestCard
        kind="install"
        icon={<DriftSymbol size={36} />}
        title="Instalar o drift"
        text="Abre mais rápido e funciona sem conexão. Sem loja de apps."
        laterLabel="Depois"
        primaryLabel={ios ? 'Como instalar' : 'Instalar'}
        onLater={() => ip.setDismissed(true)}
        onPrimary={() => {
          if (ios) pushLayer({ id: 'install', component: InstallSheet, props: { install: ip } })
          else void ip.install().catch(logFail('install'))
        }}
      />
    )
  }

  if (kind === 'discover') {
    return (
      <SuggestCard
        kind="discover"
        icon={<Icon name="rede" size={28} />}
        title="Descubra outros relays"
        text="O drift conecta a vários servidores. Você escolhe quais, e cada um mostra o que filtra."
        laterLabel="Depois"
        primaryLabel="Descobrir"
        onLater={() => void dismissDiscover().catch(logFail('dismissDiscover'))}
        onPrimary={() => {
          void dismissDiscover().catch(logFail('dismissDiscover'))
          void import('../Settings/DiscoverRelaysCard').then(({ DiscoverRelaysCard }) =>
            pushLayer({ id: 'discover-relays-nudge', component: DiscoverRelaysCard }),
          )
        }}
      />
    )
  }

  if (kind === 'lens') {
    return (
      <SuggestCard
        kind="lens"
        icon={<Icon name="lente" size={28} />}
        title="Conheça sua lente"
        text="Reordene o feed pelas pessoas perto da sua rede. Nada sai do aparelho, nada muda para os outros."
        laterLabel="Depois"
        primaryLabel="Experimentar"
        onLater={() => void dismissLens().catch(logFail('dismissLens'))}
        onPrimary={() => {
          void dismissLens().catch(logFail('dismissLens'))
          void import('../Settings/SuaLenteCard').then(({ SuaLenteCard }) =>
            pushLayer({ id: 'sua-lente-nudge', component: SuaLenteCard }),
          )
        }}
      />
    )
  }

  return null
}
