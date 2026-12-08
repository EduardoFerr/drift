/**
 * Chave e backup (v3.1 · tela 10b).
 *
 * Sua chave é a sua conta. Aqui: mostrar/copiar a chave secreta (as duas
 * duram 60 s: a chave some da tela e a área de transferência é limpa),
 * o estado do backup e da passkey, e as identidades deste aparelho
 * (trocar recarrega o app; criar ou importar abre o seletor).
 *
 * Guardas herdadas do IdentityPanel (manifesto §8, nsec nunca em claro
 * fora do controle do app):
 *  - a chave só entra no DOM enquanto "Mostrar" está ativo;
 *  - mostrar e copiar passam por `requirePasskeyForExport` e ficam
 *    registrados em `recordExposure` (auditoria local, §28);
 *  - a área de transferência é sobrescrita com '' ao fim do prazo.
 */
import { lazy, useEffect, useRef, useState } from 'react'
import { FullPageCard } from '../UI/FullPageCard'
import { Icon } from '../Brand/Brand'
import { dialog } from '../../lib/dialog'
import { pushLayer, popLayer } from '../../lib/layer-stack'
import { useIdentitiesStore } from '../../lib/identities'
import { switchIdentity } from './switch-identity'
import { isPasskeyEnabled, isPasskeySupported } from '../../lib/passkey'
import {
  isOverRateLimit,
  recordExposure,
  requirePasskeyForExport,
  useExposureStore,
} from '../../lib/identity-exposure'
import { Btn, Card, Group, Note, Row } from '../Settings/v31-ui'
import { shortNpub } from '../Profile/profile-utils'
import type { DriftIdentity } from '../../types/drift'

const IdentityPanel = lazy(() => import('./IdentityPanel').then((m) => ({ default: m.IdentityPanel })))
const IdentitySwitcher = lazy(() =>
  import('./IdentitySwitcher').then((m) => ({ default: m.IdentitySwitcher })),
)

/** Mostrar e copiar duram o mesmo prazo (texto da tela: 60 s). */
export const KEY_REVEAL_TTL_MS = 60_000
export const KEY_CLIPBOARD_TTL_MS = 60_000

export const KEY_BACKUP_LAYER_ID = 'chave'

export interface KeyBackupScreenProps {
  identity: DriftIdentity
  onClose: () => void
  /** Id da layer pai (para as telas filhas fecharem juntas). */
  layerId?: string
}

export function KeyBackupScreen({ identity, onClose, layerId = KEY_BACKUP_LAYER_ID }: KeyBackupScreenProps) {
  const [shown, setShown] = useState(false)
  const [copyLeft, setCopyLeft] = useState<number | null>(null)
  const copyDeadline = useRef<number | null>(null)
  const lastExposedAt = useExposureStore((s) => s.lastExposedAt)
  const identities = useIdentitiesStore((s) => s.list)
  const activeNpub = useIdentitiesStore((s) => s.activeNpub)
  const [passkey, setPasskey] = useState<boolean | null>(null)
  const passkeySupported = isPasskeySupported()

  useEffect(() => {
    let cancelled = false
    void isPasskeyEnabled()
      .then((v) => {
        if (!cancelled) setPasskey(v)
      })
      .catch(() => {
        if (!cancelled) setPasskey(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  // Mostrar some sozinho em 60 s.
  useEffect(() => {
    if (!shown) return
    const t = window.setTimeout(() => setShown(false), KEY_REVEAL_TTL_MS)
    return () => window.clearTimeout(t)
  }, [shown])

  // Copiar: contagem de 1 em 1 s; no fim, limpa a área de transferência.
  useEffect(() => {
    if (copyLeft === null) return
    if (copyLeft <= 0) {
      void navigator.clipboard?.writeText('').catch(() => {})
      copyDeadline.current = null
      setCopyLeft(null)
      return
    }
    const t = window.setTimeout(() => {
      const d = copyDeadline.current
      if (d !== null) setCopyLeft(Math.max(0, d - Date.now()))
    }, 1000)
    return () => window.clearTimeout(t)
  }, [copyLeft])

  async function handleShow() {
    if (shown) {
      setShown(false)
      return
    }
    if (!(await requirePasskeyForExport())) return
    recordExposure('reveal')
    setShown(true)
  }

  async function handleCopy() {
    if (!(await requirePasskeyForExport())) return
    try {
      await navigator.clipboard.writeText(identity.nsecBech32)
      recordExposure('copy')
      copyDeadline.current = Date.now() + KEY_CLIPBOARD_TTL_MS
      setCopyLeft(KEY_CLIPBOARD_TTL_MS)
    } catch {
      await dialog.alert('Não foi possível copiar. Use Mostrar ou o arquivo de backup.', { title: 'Copiar' })
    }
  }

  function openPanel(tab: 'backup' | 'passkey') {
    pushLayer({ id: 'identity', component: IdentityPanel, parent: layerId, props: { identity, initialTab: tab } })
  }

  function openSwitcher() {
    pushLayer({
      id: 'switcher',
      component: IdentitySwitcher,
      parent: layerId,
      props: {
        onRequestExport: () => {
          popLayer({ id: 'switcher' })
          openPanel('backup')
        },
      },
    })
  }

  const backupDate = lastExposedAt ? new Date(lastExposedAt).toLocaleDateString('pt-BR') : null
  const list = identities.length > 0 ? identities : [{ npub: identity.npub, npubBech32: identity.npubBech32, label: null, createdAt: identity.createdAt, imported: false }]

  return (
    <FullPageCard onClose={onClose} title="Chave e backup" ariaLabel="Chave e backup">
      <div className="pb-6 font-sans">
        <p className="mx-4 text-[14px] leading-[1.5] text-drift-body">
          Sua chave é a sua conta. Não há e-mail nem senha para recuperar: quem tem a chave publica como você.
        </p>

        <Card className="mx-3 mt-3.5 p-3.5">
          <div className="text-[12px] font-semibold text-drift-muted">Chave secreta</div>
          <div
            data-testid="nsec-display"
            className={`mt-2 font-mono text-[15px] font-medium text-drift-text ${shown ? 'break-all' : 'tracking-[.08em]'}`}
            aria-live="polite"
          >
            {/* §8: a chave só entra no DOM enquanto está à mostra. */}
            {shown ? identity.nsecBech32 : 'nsec1 •••• •••• •••• ••••'}
          </div>
          <div className="mt-3 flex gap-2">
            <Btn kind="line" className="min-h-11 flex-1" onClick={() => void handleShow()} testId="nsec-show">
              <Icon name="olho" size={18} />
              {shown ? 'Ocultar' : 'Mostrar'}
            </Btn>
            <Btn kind="line" className="min-h-11 flex-1" onClick={() => void handleCopy()} testId="nsec-copy">
              <Icon name={copyLeft !== null ? 'check' : 'copiar'} size={18} />
              <span aria-live="polite">
                {copyLeft !== null ? (
                  <>
                    Limpa em <span className="font-mono">{Math.ceil(copyLeft / 1000)}</span> s
                  </>
                ) : (
                  'Copiar'
                )}
              </span>
            </Btn>
          </div>
          <p className="mt-2 text-[12px] leading-[1.45] text-drift-muted">
            Mostrar e copiar duram 60 s: a chave some da tela e a área de transferência é limpa.
          </p>
          {isOverRateLimit() && (
            <p role="status" className="mt-1.5 text-[12px] text-drift-warning">
              A chave saiu da tela 3 vezes ou mais nos últimos 10 min.
            </p>
          )}
        </Card>

        <Group title="Backup">
          <Row
            icon={backupDate ? 'check' : 'aviso'}
            label={backupDate ? 'Chave já exportada' : 'Fazer backup'}
            sub={backupDate ? `${backupDate} · arquivo, QR ou cópia` : 'Arquivo ou QR code, guardado fora do aparelho'}
            right={backupDate ? 'Refazer' : undefined}
            onClick={() => openPanel('backup')}
          />
          <Row
            icon="chave"
            label="Passkey deste aparelho"
            sub="Pede biometria antes de mostrar ou copiar a chave"
            right={!passkeySupported ? 'Indisponível' : passkey === null ? '…' : passkey ? 'Ligada' : 'Desligada'}
            onClick={passkeySupported ? () => openPanel('passkey') : undefined}
          />
        </Group>

        <Group title="Identidades">
          {list.map((rec) => {
            const inUse = rec.npub === (activeNpub ?? identity.npub)
            const name = rec.label?.trim() || (inUse ? 'Esta identidade' : 'Identidade')
            return (
              <Row
                key={rec.npub}
                icon="perfil"
                label={name}
                sub={<span className="font-mono">{shortNpub(rec.npubBech32)}</span>}
                right={inUse ? <span className="font-semibold text-drift-text">em uso</span> : 'Usar'}
                onClick={inUse ? undefined : () => void switchIdentity(rec.npub, name)}
                testId="identity-row"
              />
            )
          })}
          <Row icon="criar" label="Criar ou importar identidade" right="" onClick={openSwitcher} />
        </Group>
        <Note>Trocar de identidade recarrega o app. A chave de cada uma fica cifrada neste aparelho.</Note>
      </div>
    </FullPageCard>
  )
}
