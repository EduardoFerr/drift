import { useEffect, useRef, useState } from 'react'
// Ted bundle audit 2026-05-15 §1.4 — entrypoint canvas-only (sem PNG Node,
// sem terminal). Corta peso do vendor-identity chunk.
import QRCode from 'qrcode/lib/browser'
import { FullPageCard } from '../UI/FullPageCard'
import { Collapse } from '../UI/Collapse'
import { dialog } from '../../lib/dialog'
import { setIdentityFromNsec } from '../../lib/identity'
import {
  buildBackup,
  parseBackup,
  serializeBackup,
  suggestBackupFilename,
  BackupParseError,
} from '../../lib/identity-backup'
import { CLIENT_VERSION } from '../../config/constants'
import { rebuildIdentityHistory } from '../../lib/sync'
import {
  disablePasskey,
  enablePasskey,
  isPasskeyEnabled,
  isPasskeySupported,
} from '../../lib/passkey'
import type { DriftIdentity } from '../../types/drift'
import { CopyIcon, CheckIcon, DownloadIcon, WarningIcon } from '../UI/Icons'
import { Btn, Callout, FOCUS, Segmented } from '../Settings/v31-ui'
import {
  formatLastExposed,
  isOverRateLimit,
  recordExposure,
  requirePasskeyForExport,
  useExposureStore,
} from '../../lib/identity-exposure'

// ─── Barney security guards — manifesto §8 (nsec NUNCA persiste em claro) ──
//
// Threats: Win+V clipboard history (default ON desde Windows 10 1809),
// iCloud Universal Clipboard (sincroniza pra outros devices Apple),
// 3rd-party clipboard managers (Gboard/SwiftKey/Samsung), extensões
// Chrome com `clipboardRead`. Sem guards, copy = persistência em claro
// fora do controle do app → viola §8 literalmente.
//
// Mitigações shipped 2026-05-17 (HIMYM Barney audit):
//   - Auto-clear clipboard após NSEC_CLIPBOARD_TTL_MS (30s)
//   - Auto-hide reveal após NSEC_REVEAL_TTL_MS (60s) sem interação
//   - Warning explícito acima do bloco copy/download
//   - QR + download visualmente promovidos (primary > copy)
const NSEC_CLIPBOARD_TTL_MS = 30_000
const NSEC_REVEAL_TTL_MS = 60_000

/**
 * Modal de identidade.
 *
 * Duas operações:
 *  - Backup: mostrar nsec1 + QR code para o usuário copiar/escanear.
 *  - Importar: aceitar nsec1 colado/escaneado e substituir identidade.
 *
 * Importar é destrutivo — apaga identidade local. Pede confirmação
 * dupla (textarea + alert) antes de executar.
 */

export type IdentityPanelTab = 'backup' | 'import' | 'passkey'

interface Props {
  identity: DriftIdentity
  onClose: () => void
  /** Aba ao abrir (v3.1: "Refazer backup" e "Passkey" de 10b entram direto). */
  initialTab?: IdentityPanelTab
}

export function IdentityPanel({ identity, onClose, initialTab = 'backup' }: Props) {
  const [tab, setTab] = useState<IdentityPanelTab>(initialTab)

  return (
    <FullPageCard onClose={onClose} title="Sua identidade" ariaLabel="Sua identidade">
      <div className="space-y-4 px-4 pb-8 pt-1 font-sans">
        <Segmented<IdentityPanelTab>
          ariaLabel="Sua identidade"
          items={[
            { value: 'backup', label: 'Backup' },
            { value: 'import', label: 'Importar' },
            { value: 'passkey', label: 'Passkey' },
          ]}
          value={tab}
          onChange={setTab}
        />

        <div className="min-w-0">
          {tab === 'backup' && <BackupTab identity={identity} />}
          {tab === 'import' && <ImportTab onClose={onClose} />}
          {tab === 'passkey' && <PasskeyTab npub={identity.npub} />}
        </div>
      </div>
    </FullPageCard>
  )
}

/** Rótulo de campo v3.1 (13 px, cinza, caixa normal). */
function FieldLabel({ children, htmlFor, id }: { children: React.ReactNode; htmlFor?: string; id?: string }) {
  const cls = 'block text-[13px] font-semibold text-drift-muted'
  return htmlFor ? (
    <label htmlFor={htmlFor} className={cls}>
      {children}
    </label>
  ) : (
    <span id={id} className={cls}>
      {children}
    </span>
  )
}

const BOX = 'min-w-0 break-all rounded-xl bg-drift-surface px-3.5 py-3 font-mono text-[13px] ring-1 ring-inset ring-drift-line'

// ─── Backup ──────────────────────────────────────────────────────────

function BackupTab({ identity }: { identity: DriftIdentity }) {
  const [reveal, setReveal] = useState(false)
  const [qrUrl, setQrUrl] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  // Countdown ms restante até clipboard ser limpo (Barney §8 guard).
  // null = sem copy ativo ou já limpo.
  const [clipboardTtlMs, setClipboardTtlMs] = useState<number | null>(null)
  const [npubCopied, setNpubCopied] = useState(false)
  const [downloaded, setDownloaded] = useState(false)
  // Satoshi guard 2026-05-17: rate-limit warning quando user faz > 3
  // exposições em 10 min. Reativo via store.
  const exposureCount = useExposureStore((s) => s.recentExposures.length)
  const lastExposedAt = useExposureStore((s) => s.lastExposedAt)
  // Subscribe ao store pra UI atualizar quando store muda (não usado
  // diretamente — usExposureStore selecionado acima já reativa).
  void exposureCount
  void lastExposedAt
  // Track C.3 — checkbox de confirmação. UX guia: user precisa
  // explicitamente declarar que guardou. Não bloqueia (não é gate),
  // só sinaliza visualmente. Manifesto §3 — usuário detém a chave.
  const [confirmed, setConfirmed] = useState(false)
  const qrRef = useRef<string | null>(null)
  const clipboardClearAtRef = useRef<number | null>(null)
  const revealStartedAtRef = useRef<number | null>(null)

  useEffect(() => {
    if (!reveal) return
    if (qrRef.current === identity.nsecBech32) return
    qrRef.current = identity.nsecBech32
    QRCode.toDataURL(identity.nsecBech32, {
      width: 240,
      margin: 1,
      color: { dark: '#e2e8f0', light: '#0d0d16' },
      errorCorrectionLevel: 'M',
    })
      .then(setQrUrl)
      .catch((err) => console.error('[qr]', err))
  }, [reveal, identity.nsecBech32])

  // Auto-hide reveal após NSEC_REVEAL_TTL_MS sem interação — reduz
  // screenshot/screen-share leak window (Barney §8 guard).
  useEffect(() => {
    if (!reveal) {
      revealStartedAtRef.current = null
      return
    }
    revealStartedAtRef.current = Date.now()
    const timer = window.setTimeout(() => {
      setReveal(false)
      setQrUrl(null)
      qrRef.current = null
    }, NSEC_REVEAL_TTL_MS)
    return () => window.clearTimeout(timer)
  }, [reveal])

  // Tick clipboard countdown a cada 1s + clear quando TTL expira.
  useEffect(() => {
    if (clipboardTtlMs === null) return
    if (clipboardTtlMs <= 0) {
      // Limpa clipboard se ainda contém nosso nsec (best-effort —
      // outras escritas podem ter sobrescrito; safe overwrite).
      void navigator.clipboard.writeText('').catch(() => {
        // Permissão clipboard negada após copy? Silencioso —
        // user já foi alertado pelo warning banner.
      })
      clipboardClearAtRef.current = null
      setClipboardTtlMs(null)
      setCopied(false)
      return
    }
    const tick = window.setTimeout(() => {
      const deadline = clipboardClearAtRef.current
      if (deadline === null) return
      const remaining = deadline - Date.now()
      setClipboardTtlMs(Math.max(0, remaining))
    }, 1000)
    return () => window.clearTimeout(tick)
  }, [clipboardTtlMs])

  /**
   * Toggle reveal — quando ON, exige passkey verify primeiro (se passkey
   * opt-in habilitado). Satoshi guard 2026-05-17.
   */
  async function handleToggleReveal() {
    if (reveal) {
      // Ocultar não exige gate.
      setReveal(false)
      setQrUrl(null)
      qrRef.current = null
      return
    }
    // Going from hidden → reveal: passkey gate + record.
    const ok = await requirePasskeyForExport()
    if (!ok) return // user cancelou ou falhou — abort silencioso
    recordExposure('reveal')
    setReveal(true)
  }

  async function handleCopy() {
    // Satoshi guard: passkey gate antes de copy (mesmo se já está reveal —
    // copy é nova superfície de exposure: clipboard system).
    const ok = await requirePasskeyForExport()
    if (!ok) return
    try {
      await navigator.clipboard.writeText(identity.nsecBech32)
      recordExposure('copy')
      setCopied(true)
      clipboardClearAtRef.current = Date.now() + NSEC_CLIPBOARD_TTL_MS
      setClipboardTtlMs(NSEC_CLIPBOARD_TTL_MS)
    } catch (err) {
      console.error('[copy]', err)
    }
  }

  async function handleCopyNpub() {
    try {
      await navigator.clipboard.writeText(identity.npubBech32)
      setNpubCopied(true)
      setTimeout(() => setNpubCopied(false), 2000)
    } catch (err) {
      console.error('[copy npub]', err)
    }
  }

  // Track C.3 — download backup como JSON file. Browser file picker
  // via blob URL + a.download. Sem upload remoto, sem servidor —
  // arquivo gerado e salvo 100% client-side (manifesto §28).
  // Satoshi guard 2026-05-17: passkey gate + record exposure.
  async function handleDownload() {
    const ok = await requirePasskeyForExport()
    if (!ok) return
    const backup = buildBackup({
      npub: identity.npubBech32,
      nsec: identity.nsecBech32,
      appVersion: CLIENT_VERSION,
    })
    const text = serializeBackup(backup)
    const blob = new Blob([text], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = suggestBackupFilename(identity.npubBech32)
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
    recordExposure('download')
    setDownloaded(true)
    setTimeout(() => setDownloaded(false), 2000)
  }

  // Satoshi audit chip: mostra "última exposição: X tempo atrás" pra
  // user notar comportamento anômalo seu mesmo. Manifesto §28 — info
  // local, nunca enviada. Null = nunca exposto = não mostrar chip.
  const lastExposedLabel = formatLastExposed()
  const overLimit = isOverRateLimit()

  return (
    <div className="space-y-4">
      {/* Audit chip de exposição — auditoria de comportamento próprio
          (Satoshi guard 2026-05-17). Aparece só se já houve ≥1 exposição. */}
      {lastExposedLabel && (
        <div
          role="status"
          aria-live="polite"
          className={`flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-[13px] ring-1 ring-inset ${
            overLimit ? 'text-drift-warning ring-drift-warning' : 'text-drift-muted ring-drift-line'
          }`}
        >
          <span className="shrink-0" aria-hidden="true">
            {overLimit ? <WarningIcon size={14} /> : <CheckIcon size={14} />}
          </span>
          <span>
            Última exposição: {lastExposedLabel}
            {overLimit && (
              <>
                {' · '}
                <strong className="font-semibold">3+ nos últimos 10 min</strong>
              </>
            )}
          </span>
        </div>
      )}

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <FieldLabel id="npub-label">Chave pública</FieldLabel>
          <button
            type="button"
            onClick={() => void handleCopyNpub()}
            aria-label="Copiar a chave pública"
            className={`inline-flex h-11 min-w-[44px] items-center justify-center gap-1.5 rounded-lg px-2 text-[13px] font-semibold text-drift-text ${FOCUS}`}
          >
            {npubCopied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
            <span aria-live="polite">{npubCopied ? 'Copiada' : 'Copiar'}</span>
          </button>
        </div>
        <div className={`${BOX} text-drift-text`}>
          {identity.npubBech32}
        </div>
        <p className="text-[12px] text-drift-muted">Pode mostrar para quem quiser. É como os outros encontram você.</p>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <FieldLabel id="nsec-label">Chave secreta</FieldLabel>
          <button
            type="button"
            onClick={() => void handleToggleReveal()}
            aria-label={reveal ? 'Ocultar a chave secreta' : 'Mostrar a chave secreta'}
            className={`inline-flex h-11 min-w-[44px] items-center justify-center rounded-lg px-2 text-[13px] font-semibold text-drift-text ${FOCUS}`}
          >
            {reveal ? 'Ocultar' : 'Mostrar'}
          </button>
        </div>

        {/* Reveal/oculta com transição suave (Collapse — grid-rows + opacity,
            respeita prefers-reduced-motion). Placeholder e o painel real
            coexistem em dois Collapse mutuamente exclusivos. */}
        <Collapse open={!reveal}>
          <div className={`${BOX} text-drift-muted`}>
            ••••••••••••••••••••••••••••••••••••••••
          </div>
          <p className="mt-1.5 text-[12px] text-drift-muted">
            Some sozinha depois de 60 s. Pode pedir a passkey.
          </p>
        </Collapse>

        <Collapse open={reveal}>
          <div className="space-y-3">
            {/* §8: o nsec só entra no DOM quando reveal === true. O Collapse
                mantém o wrapper montado (altura 0) pra animar, mas o segredo
                em si some do DOM ao ocultar — não fica em nó aria-hidden. */}
            <div className={`${BOX} text-drift-danger`}>
              {reveal ? identity.nsecBech32 : ''}
            </div>

            {/* QR code — caminho primário (sem clipboard exposure).
                Manifesto §8 — preferir QR/download a copy. */}
            <div className="rounded-2xl bg-drift-surface p-5 ring-1 ring-inset ring-drift-line">
              {qrUrl ? (
                <div className="flex flex-col items-center gap-3">
                  <img src={qrUrl} alt="Código QR da chave secreta" className="rounded-lg" width={240} height={240} />
                  <p className="text-center text-[13px] text-drift-muted">
                    Leia com outro aparelho para importar lá.
                  </p>
                </div>
              ) : (
                <div className="grid h-[240px] place-items-center text-[13px] text-drift-muted">Gerando o código…</div>
              )}
            </div>

            {/* Download primary CTA — arquivo local, sem clipboard. */}
            <Btn kind="ink" className="w-full" onClick={() => void handleDownload()} ariaLabel="Baixar arquivo de backup (recomendado)">
              {downloaded ? <CheckIcon size={16} /> : <DownloadIcon size={16} />}
              <span aria-live="polite">{downloaded ? 'Baixado' : 'Baixar arquivo (recomendado)'}</span>
            </Btn>

            {/* Warning Barney §8: clipboard pode vazar via Win+V/iCloud.
                Visível ANTES do botão copy. */}
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[14px] px-3.5 py-3 text-[13px] leading-[1.45] text-drift-warning ring-1 ring-inset ring-drift-warning"
            >
              <span className="mt-0.5 shrink-0" aria-hidden="true">
                <WarningIcon size={14} />
              </span>
              <span>
                Copiar põe a chave na área de transferência do sistema. O histórico do Windows (Win+V), a área de
                transferência do iCloud, gerenciadores de senha e extensões do navegador podem ler.{' '}
                <strong className="font-semibold">Prefira o código QR ou o arquivo.</strong>
              </span>
            </div>

            {/* Copy secondary — só pra quem entende o tradeoff. Com
                countdown visível e auto-clear em 30s. */}
            <Btn kind="line" className="w-full" onClick={() => void handleCopy()} ariaLabel="Copiar a chave secreta mesmo assim">
              {copied ? <CheckIcon size={16} /> : <CopyIcon size={16} />}
              <span aria-live="polite">
                {copied && clipboardTtlMs !== null
                  ? `Copiada · limpa em ${Math.ceil(clipboardTtlMs / 1000)} s`
                  : copied
                  ? 'Limpa da área de transferência'
                  : 'Copiar mesmo assim'}
              </span>
            </Btn>
          </div>
        </Collapse>
      </div>

      <Collapse open={reveal}>
        <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-[14px] bg-drift-surface px-3.5 py-3 text-[13px] leading-[1.45] text-drift-body ring-1 ring-inset ring-drift-line focus-within:ring-2 focus-within:ring-drift-text">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
            className="mt-0.5 h-5 w-5 shrink-0 cursor-pointer accent-drift-text"
          />
          <span>
            Guardei a chave secreta em lugar seguro (papel, gerenciador de senhas, arquivo fora da internet).
            Entendo que perder a chave é perder a identidade.
          </span>
        </label>
      </Collapse>

      <Callout>
        Quem tem a chave secreta controla a sua conta: publica, dá Drift e dá Sink como você. Guarde fora da
        internet. Ninguém consegue recuperá-la se você perder: nem o Drift, nem os relays.
      </Callout>
    </div>
  )
}

// ─── Importar ────────────────────────────────────────────────────────

function ImportTab({ onClose }: { onClose: () => void }) {
  const [nsec, setNsec] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loadedFrom, setLoadedFrom] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Track C.3 — carrega backup .json. Lê localmente (FileReader),
  // valida shape via parseBackup, e popula textarea com nsec1.
  // User ainda precisa confirmar no botão "importar" — file load
  // não é destrutivo.
  async function handleFileLoad(file: File) {
    setError(null)
    setLoadedFrom(null)
    try {
      const text = await file.text()
      const backup = parseBackup(text)
      setNsec(backup.nsec)
      setLoadedFrom(`${file.name} · ${backup.npub.slice(0, 14)}…`)
    } catch (err) {
      const msg =
        err instanceof BackupParseError
          ? `Arquivo inválido: ${err.message}`
          : err instanceof Error
          ? err.message
          : String(err)
      setError(msg)
    }
  }

  async function handleImport() {
    setError(null)
    const trimmed = nsec.trim()
    if (!trimmed) {
      setError('Cole uma chave que começa com nsec1 ou carregue um arquivo de backup.')
      return
    }
    const ok = await dialog.confirm(
      'Importar troca a identidade deste aparelho: a atual sai daqui. Você fez o backup da chave atual?',
      {
        title: 'Importar chave?',
        dangerous: true,
        okLabel: 'Importar',
      },
    )
    if (!ok) return

    setBusy(true)
    try {
      const newIdentity = await setIdentityFromNsec(trimmed)
      // Dispara rebuild em background — vai puxar o histórico do
      // novo author dos relays e materializar no SQLite.
      void rebuildIdentityHistory(newIdentity.npub)
      // Pequeno delay pro rebuild começar antes do reload.
      // Os eventos continuam chegando após reload via startSync também.
      await new Promise((r) => setTimeout(r, 500))
      location.reload()
    } catch (err) {
      setBusy(false)
      const message = err instanceof Error ? err.message : String(err)
      setError(message)
    }
  }

  return (
    <div className="space-y-4">
      {/* Track C.3 — file picker pra carregar backup .json. */}
      <div>
        <input
          ref={fileInputRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          aria-label="Arquivo de backup"
          tabIndex={-1}
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void handleFileLoad(file)
            // Reset value pra permitir reload do mesmo arquivo
            e.target.value = ''
          }}
        />
        <Btn kind="line" className="w-full" onClick={() => fileInputRef.current?.click()} disabled={busy}>
          <DownloadIcon size={16} />
          Carregar arquivo de backup
        </Btn>
        {loadedFrom && (
          <p className="mt-2 truncate text-[13px] text-drift-body" title={loadedFrom}>
            Carregado: {loadedFrom}
          </p>
        )}
      </div>

      <div className="flex items-center gap-3" aria-hidden="true">
        <div className="h-px flex-1 bg-drift-line" />
        <span className="text-[12px] text-drift-muted">ou cole a chave</span>
        <div className="h-px flex-1 bg-drift-line" />
      </div>

      <div className="space-y-1.5">
        <FieldLabel htmlFor="import-nsec">Chave secreta</FieldLabel>
        <textarea
          id="import-nsec"
          value={nsec}
          onChange={(e) => setNsec(e.target.value)}
          placeholder="nsec1…"
          rows={3}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'import-error' : undefined}
          className={`w-full resize-none break-all rounded-xl bg-drift-surface px-3.5 py-3 font-mono text-[14px] text-drift-text ring-[1.5px] ring-inset ring-drift-line placeholder:text-drift-muted ${FOCUS}`}
        />
      </div>

      {error && (
        <p id="import-error" role="alert" className="text-[13px] text-drift-danger">
          {error}
        </p>
      )}

      <Callout>
        Importar troca a identidade deste aparelho. Os posts da chave atual deixam de aparecer como seus. Se
        ainda não fez o backup dela, volte na aba Backup antes.
      </Callout>

      <div className="flex gap-2">
        <Btn kind="line" className="flex-1" onClick={onClose} disabled={busy}>
          Cancelar
        </Btn>
        <Btn kind="ink" className="flex-1" onClick={() => void handleImport()} disabled={busy || !nsec.trim()}>
          {busy ? 'Importando…' : 'Importar'}
        </Btn>
      </div>
    </div>
  )
}

// ─── PasskeyTab ─────────────────────────────────────────────────────

function PasskeyTab({ npub }: { npub: string }) {
  const supported = isPasskeySupported()
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void isPasskeyEnabled().then((v) => {
      if (!cancelled) setEnabled(v)
    })
    return () => {
      cancelled = true
    }
  }, [])

  async function handleEnable() {
    if (working) return
    setWorking(true)
    setError(null)
    try {
      await enablePasskey(npub)
      setEnabled(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setWorking(false)
    }
  }

  async function handleDisable() {
    if (working) return
    const ok = await dialog.confirm(
      'O app para de pedir a passkey ao abrir. A identidade não muda. Se você não tem o backup da chave secreta, perder este aparelho é perder a conta.',
      {
        title: 'Desligar passkey?',
        okLabel: 'Desligar',
        dangerous: true,
      },
    )
    if (!ok) return
    setWorking(true)
    setError(null)
    try {
      await disablePasskey()
      setEnabled(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setWorking(false)
    }
  }

  if (!supported) {
    return (
      <Callout>
        Este navegador não oferece passkey. Ela precisa de um navegador recente e de uma página segura (https).
      </Callout>
    )
  }

  return (
    <div className="space-y-4">
      <Callout>
        A passkey pede sua digital, rosto ou chave física para abrir o app neste aparelho. Ela não é a sua
        identidade: a identidade é a chave secreta. Sem o backup dela, perder o aparelho é perder a conta.
      </Callout>

      {error && (
        <p role="alert" className="text-[13px] text-drift-danger">
          {error}
        </p>
      )}

      {enabled === null ? (
        <p className="text-[13px] text-drift-muted">Verificando…</p>
      ) : enabled ? (
        <div className="space-y-3">
          <p className="flex items-center gap-2 text-[14px] font-medium text-drift-text">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-drift-ok" />
            Passkey ligada. O app pede a passkey ao abrir.
          </p>
          <Btn kind="alert" className="w-full disabled:opacity-50" onClick={() => void handleDisable()} disabled={working}>
            {working ? 'Desligando…' : 'Desligar passkey'}
          </Btn>
        </div>
      ) : (
        <Btn kind="ink" className="w-full" onClick={() => void handleEnable()} disabled={working}>
          {working ? 'Registrando…' : 'Ligar passkey'}
        </Btn>
      )}
    </div>
  )
}
