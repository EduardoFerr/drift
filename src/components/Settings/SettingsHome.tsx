/**
 * Ajustes (v3.1 · tela 09) — substitui o `SettingsRoot` de sanfonas.
 *
 * Grupos fixos, sem sanfona: Identidade · Rede · Conteúdo · Privacidade ·
 * Aparência e teclado · Entender o drift · Sistema. Privacidade (UX v3.1,
 * item 6) junta o que sai do aparelho por escolha: o local padrão e o
 * registro da data da conta no Bitcoin. Cada linha diz o estado atual
 * ("6 relays · tudo certo", "Levemente prioriza quem você segue · 30%")
 * e abre a tela própria como layer filha (`parent: layerId`), então fechar
 * Ajustes fecha o que estiver aberto em cima.
 *
 * "Limpar posts salvos · a chave fica" fica por último, em ocre: apaga os
 * posts locais e recarrega; a chave, as listas e os ajustes ficam (não é
 * o "Apagar tudo" da 14f).
 *
 * Na v3.1 Ajustes mora dentro do Perfil (07a tem a entrada). Sobre/versão
 * (AboutScreen) e Diagnóstico (DiagnosticScreen) abrem daqui mesmo, como
 * layers filhas; `onOpenAbout`/`onOpenStatus` ficam só por compatibilidade
 * e são ignoradas. Instalar e Fila de reenvio ainda chegam por callback.
 *
 * O resumo da linha Rede vem de `lib/relay-status` — a mesma fonte da tela
 * Rede e do Diagnóstico ("Tudo certo" só com todos os relays respondendo).
 */
import { lazy } from 'react'
import { FullPageCard } from '../UI/FullPageCard'
import { pushLayer } from '../../lib/layer-stack'
import { setPref, usePrefsStore } from '../../lib/prefs'
import { relayStatusShort, useRelayStatus } from '../../lib/relay-status'
import { useIdentitiesStore } from '../../lib/identities'
import { useExposureStore } from '../../lib/identity-exposure'
import { useOutboxStore } from '../../lib/outbox'
import { useLensStore } from '../../lib/trust-lens'
import { useLensRegistryStore } from '../../lib/lens/registry'
import { useBootStore } from '../../lib/bootstrap'
import { THEME_META, isThemeId } from '../../lib/theme'
import { CLIENT_VERSION } from '../../config/constants'
import { Group, Note, Row, ToggleRow } from './v31-ui'
import { lensSummary } from './lens-labels'
import { contentWarningsSummary } from './ContentWarningsScreen'
import { clearSavedPosts } from './clear-local'
import type { DriftIdentity, LocationGranularity } from '../../types/drift'

const KeyBackupScreen = lazy(() =>
  import('../Identity/KeyBackupScreen').then((m) => ({ default: m.KeyBackupScreen })),
)
const IdentitySwitcher = lazy(() =>
  import('../Identity/IdentitySwitcher').then((m) => ({ default: m.IdentitySwitcher })),
)
const IdentityPanel = lazy(() =>
  import('../Identity/IdentityPanel').then((m) => ({ default: m.IdentityPanel })),
)
const NetworkScreen = lazy(() => import('./NetworkScreen').then((m) => ({ default: m.NetworkScreen })))
const SuaLenteCard = lazy(() => import('./SuaLenteCard').then((m) => ({ default: m.SuaLenteCard })))
const LocalListsSettings = lazy(() =>
  import('./LocalListsSettings').then((m) => ({ default: m.LocalListsSettings })),
)
const ContentWarningsScreen = lazy(() =>
  import('./ContentWarningsScreen').then((m) => ({ default: m.ContentWarningsScreen })),
)
const AppearanceCard = lazy(() => import('./AppearanceCard').then((m) => ({ default: m.AppearanceCard })))
const GuideCard = lazy(() => import('./GuideCard').then((m) => ({ default: m.GuideCard })))
const LocationCard = lazy(() => import('./SettingsCards').then((m) => ({ default: m.LocationCard })))
const MapViewCard = lazy(() => import('./SettingsCards').then((m) => ({ default: m.MapViewCard })))
const MenuDetailCard = lazy(() => import('./SettingsCards').then((m) => ({ default: m.MenuDetailCard })))
const SovereigntyCard = lazy(() => import('./SettingsCards').then((m) => ({ default: m.SovereigntyCard })))
const DiagnosticCard = lazy(() => import('./SettingsCards').then((m) => ({ default: m.DiagnosticCard })))
const AboutScreen = lazy(() => import('./AboutScreen').then((m) => ({ default: m.AboutScreen })))
const DiagnosticScreen = lazy(() => import('./DiagnosticScreen').then((m) => ({ default: m.DiagnosticScreen })))

export const SETTINGS_LAYER_ID = 'settings'

const LOCATION_LABEL: Record<LocationGranularity, string> = {
  off: 'Desligado',
  country: 'País',
  city: 'Cidade',
  precise: 'Ponto exato',
}

export interface SettingsHomeProps {
  onClose: () => void
  /** Identidade ativa; sem ela, usa a do boot. */
  identity?: DriftIdentity | null
  /** Id desta layer (padrão 'settings'); as telas filhas usam como `parent`. */
  layerId?: string
  /** @deprecated Ignorada: a linha "Versão …" abre a AboutScreen daqui. */
  onOpenAbout?: () => void
  /** @deprecated Ignorada: a linha "Diagnóstico" abre a DiagnosticScreen daqui. */
  onOpenStatus?: () => void
  /** Linha "Fila de reenvio" (só aparece com itens na fila). */
  onOpenOutbox?: () => void
  /** Linha "Instalar o app" (só quando o navegador oferece). */
  onOpenInstall?: () => void
  installAvailable?: boolean
}

export function SettingsHome({
  onClose,
  identity: identityProp,
  layerId = SETTINGS_LAYER_ID,
  onOpenOutbox,
  onOpenInstall,
  installAvailable = false,
}: SettingsHomeProps) {
  const bootIdentity = useBootStore((s) => s.identity)
  const identity = identityProp ?? bootIdentity
  const prefs = usePrefsStore()
  const relayStatus = useRelayStatus()
  const identities = useIdentitiesStore((s) => s.list)
  const lastExposedAt = useExposureStore((s) => s.lastExposedAt)
  const outboxCount = useOutboxStore((s) => s.items.length)
  const lensStrength = useLensStore((s) => s.strength)
  const lensId = useLensRegistryStore((s) => s.activeId)

  const open = (id: string, component: Parameters<typeof pushLayer>[0]['component'], props?: Record<string, unknown>) =>
    pushLayer({ id, component, parent: layerId, props })

  const relaySub = relayStatusShort(relayStatus)

  const themeId = isThemeId(prefs.theme_id) ? prefs.theme_id : 'sistema'
  const backupSub = lastExposedAt
    ? `Chave exportada em ${new Date(lastExposedAt).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}`
    : 'Backup ainda não feito'

  return (
    <FullPageCard onClose={onClose} title="Ajustes" ariaLabel="Ajustes">
      <div className="pb-8 font-sans" data-testid="settings-home">
        <Group title="Identidade" className="!mt-1">
          <Row
            icon="chave"
            label="Chave e backup"
            sub={backupSub}
            onClick={identity ? () => open('chave', KeyBackupScreen, { identity, layerId: 'chave' }) : undefined}
          />
          <Row
            icon="perfil"
            label="Identidades"
            sub={`${Math.max(1, identities.length)} neste aparelho`}
            onClick={() =>
              open('switcher', IdentitySwitcher, {
                onRequestExport: () => {
                  if (identity) open('identity', IdentityPanel, { identity })
                },
              })
            }
          />
        </Group>

        <Group title="Rede">
          <Row icon="rede" label="Rede" sub={relaySub} onClick={() => open('rede', NetworkScreen)} />
          {outboxCount > 0 && onOpenOutbox && (
            <Row
              icon="fila"
              label="Fila de reenvio"
              right={<span className="font-mono">{outboxCount}</span>}
              onClick={onOpenOutbox}
            />
          )}
        </Group>

        <Group title="Conteúdo">
          <Row
            icon="lente"
            label="Lente"
            sub={lensSummary(lensId, lensStrength)}
            onClick={() => open('sua-lente', SuaLenteCard)}
          />
          <Row
            icon="silenciar"
            label="Pessoas e listas"
            sub="Fixados, silenciados, bloqueados"
            onClick={() => open('lists', LocalListsSettings)}
          />
          <Row
            icon="aviso"
            label="Avisos de conteúdo"
            sub={contentWarningsSummary(prefs)}
            onClick={() => open('avisos', ContentWarningsScreen)}
          />
          <Row
            icon="mapa"
            label="Mapa"
            sub="Enquadramento e mapa de fundo"
            onClick={() => open('mapview', MapViewCard)}
          />
        </Group>

        <Group title="Privacidade">
          <Row
            icon="local"
            label="Local padrão"
            sub={LOCATION_LABEL[prefs.location_granularity] ?? 'Desligado'}
            onClick={() => open('location', LocationCard)}
          />
          <ToggleRow
            icon="chave"
            label="Registrar a data no Bitcoin"
            sub="Prova há quanto tempo sua conta existe. Sem isso, sua antiguidade fica zero."
            checked={prefs.ots_stamping_enabled}
            onChange={(v) => void setPref('ots_stamping_enabled', v)}
          />
        </Group>
        <Note>
          Ligado, o app manda um resumo do seu post mais antigo a serviços públicos de registro de data. Eles veem seu
          IP e, depois que o registro sai, podem ligá-lo à sua chave. Um registro já publicado continua valendo se você
          desligar. Para conferir a data de outras contas, o app consulta exploradores do Bitcoin (mempool.space,
          blockstream.info), que também veem seu IP.
        </Note>

        <Group title="Aparência e teclado">
          <Row
            icon="olho"
            label="Tema"
            right={THEME_META[themeId].name}
            onClick={() => open('appearance', AppearanceCard)}
          />
          <ToggleRow
            icon="camadas"
            label="Atalhos de teclado"
            sub="D e S pedem Enter para confirmar"
            checked={prefs.keyboard_shortcuts}
            onChange={(v) => void setPref('keyboard_shortcuts', v)}
          />
        </Group>

        <Group title="Entender o drift">
          <Row
            icon="ordem"
            label="Como a ordem funciona"
            onClick={() => open('guia', GuideCard, { initialSection: 'algos' })}
          />
          <Row icon="guia" label="Manifesto e guia" onClick={() => open('guia', GuideCard)} />
          <Row
            icon="ajustes"
            label="Detalhes nas telas"
            sub="Rótulos das ações, manifesto e algoritmo à vista"
            onClick={() => open('menu-detail', MenuDetailCard)}
          />
        </Group>

        <Group title="Sistema">
          <Row
            icon="camadas"
            label={
              <>
                Versão <span className="font-mono">{CLIENT_VERSION}</span>
              </>
            }
            sub="Atualiza só quando você aceita"
            onClick={() => open('about', AboutScreen)}
          />
          {installAvailable && onOpenInstall && (
            <Row icon="compartilhar" label="Instalar o app" sub="Na tela inicial, abre sem o navegador" onClick={onOpenInstall} />
          )}
          <Row
            icon="engrenagem"
            label="Diagnóstico"
            sub="O que está rodando agora"
            onClick={() => open('status', DiagnosticScreen, { identity })}
          />
          <Row
            icon="rede"
            label="Servidores próprios"
            sub="Envio de imagens e limite de denúncias"
            onClick={() => open('sovereignty', SovereigntyCard)}
          />
          <Row
            icon="engrenagem"
            label="Reconstruir banco local"
            sub="Para quando algo travou"
            onClick={() => open('diagnostic', DiagnosticCard)}
          />
          <Row
            icon={null}
            tone="alert"
            label="Limpar posts salvos"
            sub="A chave fica; os posts são baixados de novo"
            right=""
            onClick={() => void clearSavedPosts()}
            testId="clear-saved-posts"
          />
        </Group>
      </div>
    </FullPageCard>
  )
}
