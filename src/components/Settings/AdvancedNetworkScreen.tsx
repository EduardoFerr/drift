/**
 * Rede avançada (v3.1 · tela 10c) — NIP-65, P2P, IPFS, Tor e permissões,
 * fora do caminho de quem não precisa.
 *
 * Reaproveita as preferências que já existem (`p2p_auto_follows`,
 * `use_ipfs`, `network_mode`) e as telas detalhadas antigas (Peers,
 * Permissões, Modo de rede, lista de relays com import NIP-65) como
 * destino de cada linha.
 */
import { lazy, useEffect, useState } from 'react'
import { FullPageCard } from '../UI/FullPageCard'
import { pushLayer } from '../../lib/layer-stack'
import { setPref, usePrefsStore } from '../../lib/prefs'
import { useRelaysStore } from '../../lib/relays'
import { isTauri } from '../../lib/runtime'
import { Group, Note, Row, ToggleRow } from './v31-ui'

const PeersCard = lazy(() => import('./SettingsCards').then((m) => ({ default: m.PeersCard })))
const PermissionsCard = lazy(() =>
  import('./SettingsCards').then((m) => ({ default: m.PermissionsCard })),
)
const NetworkModeCard = lazy(() =>
  import('./SettingsCards').then((m) => ({ default: m.NetworkModeCard })),
)
const RelaySettings = lazy(() => import('./RelaySettings').then((m) => ({ default: m.RelaySettings })))

const PARENT = 'rede-avancada'

type PermLabel = string | null

/** Estado das permissões do navegador, em palavras (sem pedir nada). */
function usePermissionLabels(): { location: PermLabel; notifications: PermLabel } {
  const [location, setLocation] = useState<PermLabel>(null)
  const [notifications, setNotifications] = useState<PermLabel>(null)
  useEffect(() => {
    let cancelled = false
    const perms = typeof navigator !== 'undefined' ? navigator.permissions : undefined
    if (perms?.query) {
      perms
        .query({ name: 'geolocation' as PermissionName })
        .then((s) => {
          if (cancelled) return
          setLocation(s.state === 'granted' ? 'Permitida' : s.state === 'denied' ? 'Negada' : 'Não pedida')
        })
        .catch(() => {
          if (!cancelled) setLocation('Não pedida')
        })
    } else {
      setLocation('Não pedida')
    }
    const N = typeof Notification !== 'undefined' ? Notification : undefined
    setNotifications(
      !N ? 'Indisponíveis' : N.permission === 'granted' ? 'Ligadas' : N.permission === 'denied' ? 'Bloqueadas' : 'Desligadas',
    )
    return () => {
      cancelled = true
    }
  }, [])
  return { location, notifications }
}

export function AdvancedNetworkScreen({ onClose }: { onClose: () => void }) {
  const p2p = usePrefsStore((s) => s.p2p_auto_follows)
  const useIpfs = usePrefsStore((s) => s.use_ipfs)
  const networkMode = usePrefsStore((s) => s.network_mode)
  const relays = useRelaysStore((s) => s.list)
  const tauri = isTauri()
  const perms = usePermissionLabels()
  const [nip65, setNip65] = useState<'idle' | 'busy' | 'done' | 'empty' | 'error'>('idle')

  async function publishList() {
    if (nip65 === 'busy') return
    setNip65('busy')
    try {
      const { entriesFromRecords, publishRelayList } = await import('../../lib/nip65')
      const entries = entriesFromRecords(relays)
      if (entries.length === 0) {
        setNip65('empty')
        return
      }
      await publishRelayList(entries)
      setNip65('done')
    } catch {
      setNip65('error')
    }
  }

  async function toggleIpfs(v: boolean) {
    usePrefsStore.setState({ use_ipfs: v })
    setPref('use_ipfs', v).catch(() => {})
    if (!v) {
      try {
        const helia = await import('../../lib/helia')
        await helia.disposeHelia()
      } catch {
        /* nada rodando */
      }
    }
  }

  const nip65Right =
    nip65 === 'busy'
      ? 'Publicando…'
      : nip65 === 'done'
      ? 'Publicada'
      : nip65 === 'empty'
      ? 'Sem relays'
      : nip65 === 'error'
      ? 'Falhou · tentar'
      : 'Publicar'

  return (
    <FullPageCard onClose={onClose} title="Rede avançada" ariaLabel="Rede avançada">
      <div className="pb-6 font-sans">
        <Group title="Seus relays na rede (NIP-65)" className="!mt-1">
          <Row
            icon="rede"
            label="Publicar lista de relays"
            sub="Outros apps acham seus posts por ela"
            right={nip65Right}
            onClick={() => void publishList()}
          />
          <Row
            icon="via"
            label="Lista completa e importar"
            sub="Pausar, remover ou trazer a lista de outra pessoa"
            onClick={() => pushLayer({ id: 'relays', component: RelaySettings, parent: PARENT })}
          />
        </Group>

        <Group title="Transporte">
          <ToggleRow
            icon="rede"
            label="P2P entre aparelhos"
            sub="Conecta direto a quem você segue, por WebRTC, quando possível"
            checked={p2p}
            onChange={(v) => void setPref('p2p_auto_follows', v)}
          />
          <Row
            icon="link"
            label="Conexões P2P"
            sub="QR, link direto, pacote offline"
            onClick={() => pushLayer({ id: 'peers', component: PeersCard, parent: PARENT })}
          />
          <ToggleRow
            icon="camadas"
            label="Imagens por IPFS"
            sub="Este aparelho também serve as imagens que você vê"
            checked={useIpfs}
            onChange={(v) => void toggleIpfs(v)}
          />
          <Row
            icon="chave"
            label="Tor"
            sub="Só no app instalado"
            right={
              tauri ? (
                networkMode === 'clearnet' ? 'Desligado' : 'Ligado'
              ) : (
                <span className="text-drift-muted/70">indisponível</span>
              )
            }
            onClick={tauri ? () => pushLayer({ id: 'network', component: NetworkModeCard, parent: PARENT }) : undefined}
          />
        </Group>

        <Group title="Permissões">
          <Row
            icon="local"
            label="Localização"
            sub="Pedida só quando você escolhe Cidade ou ponto exato"
            right={perms.location ?? '…'}
            onClick={() => pushLayer({ id: 'permissions', component: PermissionsCard, parent: PARENT })}
          />
          <Row
            icon="atividade"
            label="Notificações"
            right={perms.notifications ?? '…'}
            onClick={() => pushLayer({ id: 'permissions', component: PermissionsCard, parent: PARENT })}
          />
        </Group>
        <Note>Nada aqui muda a ordem do feed. Vale só neste aparelho.</Note>
      </div>
    </FullPageCard>
  )
}
