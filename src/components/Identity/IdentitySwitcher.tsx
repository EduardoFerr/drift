/**
 * IdentitySwitcher — Identidades (v3.1): várias identidades no aparelho.
 *
 * Manifesto §4 (Anonimato por Design): suporte a multi-identidade pra
 * anti-perseguição (uma pública, outra para tópicos sensíveis).
 *
 * Fluxos:
 *   - Listar todas as identidades + marcar a que está em uso
 *   - Criar nova identidade (gera nsec local) ou com 12 palavras (NIP-06)
 *   - Importar nsec1 existente ou 12–24 palavras
 *   - Renomear (nome livre)
 *   - Usar outra — recarrega o app; exige confirmação e oferece backup
 *     antes (regra dura, manifesto §3)
 *   - Apagar — destrutivo pro nsec no aparelho, exige confirmação
 *
 * Rodada 2 (F5): padrão v3.1 — Group/Btn/Callout/Note de v31-ui, linhas
 * e botões com alvo ≥ 44 px, textos em caixa normal e sem jargão.
 */

import { useState, type ReactNode } from 'react'
import { FullPageCard } from '../UI/FullPageCard'
import { dialog } from '../../lib/dialog'
import {
  createNewIdentity,
  importIdentityNsec,
  removeIdentity,
  renameIdentity,
  setActiveIdentity,
  useIdentitiesStore,
  type IdentityRecord,
} from '../../lib/identities'
import { deriveNostrKeyFromMnemonic, generateBip39Mnemonic } from '../../lib/bip39'
import { Btn, Callout, FOCUS, Group, Note, Row } from '../Settings/v31-ui'

export interface IdentitySwitcherProps {
  /** Chamado quando user pede pra ver backup do nsec (delega pro IdentityPanel principal). */
  onRequestExport: () => void
  onClose: () => void
}

type Mode = 'list' | 'create' | 'import' | 'bip39-create' | 'bip39-import'

const INPUT = `min-h-12 w-full rounded-xl bg-drift-surface px-3.5 text-[15px] text-drift-text ring-[1.5px] ring-inset ring-drift-line placeholder:text-drift-muted ${FOCUS}`

function shortKey(npubBech32: string): string {
  return npubBech32.length > 20 ? `${npubBech32.slice(0, 10)}…${npubBech32.slice(-6)}` : npubBech32
}

function nameOf(id: IdentityRecord): string {
  return id.label || shortKey(id.npubBech32)
}

export function IdentitySwitcher({ onRequestExport, onClose }: IdentitySwitcherProps) {
  const list = useIdentitiesStore((s) => s.list)
  const activeNpub = useIdentitiesStore((s) => s.activeNpub)

  const [mode, setMode] = useState<Mode>('list')
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [newLabel, setNewLabel] = useState('')
  const [importNsec, setImportNsec] = useState('')
  const [bip39Phrase, setBip39Phrase] = useState('')
  const [bip39Passphrase, setBip39Passphrase] = useState('')
  const [bip39ShowResult, setBip39ShowResult] = useState<{ mnemonic: string; npub: string } | null>(
    null,
  )

  function backToList() {
    setError(null)
    setMode('list')
  }

  async function handleCreate() {
    if (working) return
    setWorking(true)
    setError(null)
    try {
      await createNewIdentity(newLabel.trim() || undefined)
      setNewLabel('')
      setMode('list')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setWorking(false)
    }
  }

  async function handleImport() {
    if (working || !importNsec.trim()) return
    setWorking(true)
    setError(null)
    try {
      await importIdentityNsec(importNsec.trim(), newLabel.trim() || undefined)
      setImportNsec('')
      setNewLabel('')
      setMode('list')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setWorking(false)
    }
  }

  async function handleBip39Create() {
    if (working) return
    setWorking(true)
    setError(null)
    try {
      const mnemonic = generateBip39Mnemonic()
      const derived = await deriveNostrKeyFromMnemonic(mnemonic)
      await importIdentityNsec(derived.nsecBech32, newLabel.trim() || undefined)
      // Mostra a frase pro user copiar/anotar ANTES de fechar.
      setBip39ShowResult({ mnemonic, npub: derived.npubBech32 })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setWorking(false)
    }
  }

  async function handleBip39Import() {
    if (working || !bip39Phrase.trim()) return
    setWorking(true)
    setError(null)
    try {
      const derived = await deriveNostrKeyFromMnemonic(bip39Phrase, bip39Passphrase)
      await importIdentityNsec(derived.nsecBech32, newLabel.trim() || undefined)
      setBip39Phrase('')
      setBip39Passphrase('')
      setNewLabel('')
      setMode('list')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setWorking(false)
    }
  }

  async function handleSwitch(target: IdentityRecord) {
    if (target.npub === activeNpub) return

    const proceed = await dialog.confirm(
      `Usar "${nameOf(target)}"?\n\nA identidade atual fica guardada neste aparelho, mas o app recarrega. Faça o backup da chave atual antes, se ainda não fez.`,
      {
        title: 'Trocar de identidade?',
        okLabel: 'Trocar',
        cancelLabel: 'Fazer backup',
      },
    )
    if (!proceed) {
      onRequestExport()
      return
    }

    setWorking(true)
    setError(null)
    try {
      await setActiveIdentity(target.npub)
      // Reload pra sync e feed reconstruírem com a identidade nova.
      // Manifesto §3: dispositivo descartável; reset clean é aceitável.
      location.reload()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setWorking(false)
    }
  }

  async function handleRemove(target: IdentityRecord) {
    if (target.npub === activeNpub) {
      await dialog.alert('Não dá para apagar a identidade em uso. Troque para outra primeiro.', {
        title: 'Apagar identidade',
      })
      return
    }
    const confirmed = await dialog.confirm(
      `A chave de "${nameOf(target)}" sai deste aparelho. Sem o backup dela, não há como recuperar essa identidade.`,
      {
        title: 'Apagar identidade?',
        dangerous: true,
        okLabel: 'Apagar',
      },
    )
    if (!confirmed) return

    setWorking(true)
    try {
      await removeIdentity(target.npub)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setWorking(false)
    }
  }

  async function handleRename(target: IdentityRecord) {
    const next = await dialog.prompt('Novo nome:', {
      title: 'Renomear identidade',
      defaultValue: target.label ?? '',
      placeholder: 'ex.: pública, trabalho',
      maxLength: 32,
    })
    if (next === null) return
    try {
      await renameIdentity(target.npub, next.trim() || null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const labelField = (
    <TextField id="identity-label" label="Nome (opcional)">
      <input
        id="identity-label"
        type="text"
        value={newLabel}
        onChange={(e) => setNewLabel(e.target.value)}
        placeholder="ex.: trabalho"
        className={INPUT}
      />
    </TextField>
  )

  return (
    <FullPageCard onClose={onClose} title="Identidades" ariaLabel="Identidades">
      <div className="pb-8 font-sans">
        {error && (
          <p role="alert" className="mx-4 mb-2 text-[13px] text-drift-danger">
            {error}
          </p>
        )}

        {mode === 'list' && (
          <>
            <Note className="!mt-0">
              Cada identidade é uma chave separada. Use uma para o dia a dia e outra para assuntos sensíveis.
            </Note>
            <Group title="Neste aparelho">
              {list.length === 0 && (
                <div className="px-4 py-4 text-[13px] text-drift-muted">Nenhuma identidade ainda. Crie uma abaixo.</div>
              )}
              {list.map((id) => {
                const isActive = id.npub === activeNpub
                const name = nameOf(id)
                return (
                  <div key={id.npub} className="px-4 py-3" data-testid="identity-row">
                    <div className="flex min-h-11 items-center gap-3">
                      <span
                        aria-hidden="true"
                        className={`h-2 w-2 shrink-0 rounded-full ${isActive ? 'bg-drift-ok' : 'bg-drift-line'}`}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-medium text-drift-text">{name}</span>
                        <span className="mt-0.5 block truncate text-[12px] text-drift-muted">
                          <span className="font-mono">{shortKey(id.npubBech32)}</span>
                          {id.imported ? ' · importada' : ''}
                        </span>
                      </span>
                      {isActive && <span className="shrink-0 text-[13px] font-medium text-drift-muted">Em uso</span>}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {!isActive && (
                        <Btn
                          kind="ink"
                          className="min-h-11 flex-1"
                          onClick={() => void handleSwitch(id)}
                          disabled={working}
                          ariaLabel={`Usar esta: ${name}`}
                        >
                          Usar esta
                        </Btn>
                      )}
                      <Btn
                        kind="line"
                        className="min-h-11 flex-1 disabled:opacity-50"
                        onClick={() => void handleRename(id)}
                        disabled={working}
                        ariaLabel={`Renomear ${name}`}
                      >
                        Renomear
                      </Btn>
                      {isActive && (
                        <Btn
                          kind="line"
                          className="min-h-11 flex-1"
                          onClick={onRequestExport}
                          ariaLabel={`Exportar a chave de ${name}`}
                        >
                          Exportar
                        </Btn>
                      )}
                      {!isActive && (
                        <Btn
                          kind="alert"
                          className="min-h-11 flex-1 disabled:opacity-50"
                          onClick={() => void handleRemove(id)}
                          disabled={working}
                          ariaLabel={`Apagar ${name}`}
                        >
                          Apagar
                        </Btn>
                      )}
                    </div>
                  </div>
                )
              })}
            </Group>

            <Group title="Adicionar">
              <Row label="Criar nova" sub="Uma chave nova, só neste aparelho" onClick={() => setMode('create')} />
              <Row
                label="Criar com 12 palavras"
                sub="Mais fácil de anotar; funciona em outros apps Nostr"
                onClick={() => setMode('bip39-create')}
              />
              <Row
                label="Importar chave"
                sub="Cole uma chave que começa com nsec1"
                onClick={() => setMode('import')}
              />
              <Row
                label="Importar 12 palavras"
                sub="Recupera uma identidade a partir das palavras"
                onClick={() => setMode('bip39-import')}
              />
            </Group>
          </>
        )}

        {mode === 'create' && (
          <FormSection title="Criar nova">
            {/* Item #7 fricção UX iniciante 2026-05-23: antes de criar
                nova identidade, mostrar o que vai acontecer (criação local
                vs trocar a em uso vs backup obrigatório depois). Reforça
                manifesto §3 (dispositivo descartável, identidade não). */}
            <Callout>
              <p className="font-semibold text-drift-text">O que vai acontecer</p>
              <ol className="mt-1.5 list-none space-y-1.5" aria-label="Passos da criação">
                <li>
                  <span className="font-semibold text-drift-text">1.</span> Cria uma chave nova, guardada
                  cifrada neste aparelho.
                </li>
                <li>
                  <span className="font-semibold text-drift-text">2.</span> Ela entra na lista, mas não passa a
                  ser usada. Você troca quando quiser.
                </li>
                <li>
                  <span className="font-semibold text-drift-text">3.</span> Trocar de identidade recarrega o
                  app. Faça o <strong>backup da chave</strong> antes: sem ele, se você perder este aparelho, a
                  identidade some para sempre.
                </li>
              </ol>
            </Callout>
            {labelField}
            <FormActions
              onCancel={backToList}
              onConfirm={() => void handleCreate()}
              confirmLabel={working ? 'Criando…' : 'Criar'}
              disabled={working}
            />
          </FormSection>
        )}

        {mode === 'import' && (
          <FormSection title="Importar chave">
            <Callout>
              Cole uma chave que começa com nsec1. Ela entra na lista, mas não passa a ser usada: você troca
              depois.
            </Callout>
            {labelField}
            <TextField id="identity-nsec" label="Chave secreta">
              <textarea
                id="identity-nsec"
                value={importNsec}
                onChange={(e) => setImportNsec(e.target.value)}
                placeholder="nsec1…"
                rows={2}
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                className={`${INPUT} resize-none break-all py-3`}
              />
            </TextField>
            <FormActions
              onCancel={backToList}
              onConfirm={() => void handleImport()}
              confirmLabel={working ? 'Importando…' : 'Importar'}
              disabled={working || !importNsec.trim()}
            />
          </FormSection>
        )}

        {mode === 'bip39-create' && !bip39ShowResult && (
          <FormSection title="Criar com 12 palavras">
            <Callout>
              Gera uma identidade a partir de 12 palavras. São mais fáceis de anotar que a chave e funcionam em
              outros apps Nostr.
            </Callout>
            <p className="text-[13px] font-semibold text-drift-warning">
              Guarde as palavras em lugar seguro. Quem tem as 12 palavras tem a identidade.
            </p>
            {labelField}
            <FormActions
              onCancel={backToList}
              onConfirm={() => void handleBip39Create()}
              confirmLabel={working ? 'Gerando…' : 'Gerar 12 palavras'}
              disabled={working}
            />
          </FormSection>
        )}

        {bip39ShowResult && (
          <FormSection title="Suas 12 palavras">
            <p role="alert" className="text-[13px] font-semibold text-drift-warning">
              Anote estas 12 palavras agora. Não dá para ver de novo depois. Quem tem as palavras tem a
              identidade.
            </p>
            <ol className="grid grid-cols-3 gap-2 rounded-[14px] bg-drift-surf2 p-3.5 text-[14px] text-drift-text">
              {bip39ShowResult.mnemonic.split(' ').map((word, i) => (
                <li key={i} className="flex gap-1.5">
                  <span className="w-5 text-right font-mono text-drift-muted">{i + 1}.</span>
                  <span className="font-mono">{word}</span>
                </li>
              ))}
            </ol>
            <p className="break-all text-[12px] text-drift-muted">
              Chave pública: <span className="font-mono text-drift-text">{bip39ShowResult.npub}</span>
            </p>
            <div className="flex gap-2">
              <Btn
                kind="line"
                className="flex-1"
                onClick={() => {
                  void navigator.clipboard.writeText(bip39ShowResult.mnemonic)
                }}
                ariaLabel="Copiar as 12 palavras"
              >
                Copiar
              </Btn>
              <Btn
                kind="ink"
                className="flex-1"
                onClick={() => {
                  setBip39ShowResult(null)
                  setNewLabel('')
                  setMode('list')
                }}
              >
                Anotei, fechar
              </Btn>
            </div>
          </FormSection>
        )}

        {mode === 'bip39-import' && (
          <FormSection title="Importar 12 palavras">
            <Callout>
              Cole de 12 a 24 palavras. Serve para identidades criadas em outros apps Nostr também.
            </Callout>
            {labelField}
            <TextField id="identity-words" label="Palavras">
              <textarea
                id="identity-words"
                value={bip39Phrase}
                onChange={(e) => setBip39Phrase(e.target.value)}
                placeholder="palavra1 palavra2 … palavra12"
                rows={3}
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                className={`${INPUT} resize-none py-3`}
              />
            </TextField>
            <TextField id="identity-passphrase" label="Senha extra (opcional)">
              <input
                id="identity-passphrase"
                type="password"
                value={bip39Passphrase}
                onChange={(e) => setBip39Passphrase(e.target.value)}
                placeholder="Em branco se você não usou"
                className={INPUT}
              />
            </TextField>
            <FormActions
              onCancel={backToList}
              onConfirm={() => void handleBip39Import()}
              confirmLabel={working ? 'Importando…' : 'Importar'}
              disabled={working || !bip39Phrase.trim()}
            />
          </FormSection>
        )}
      </div>
    </FullPageCard>
  )
}

function FormSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3 px-4 pt-1">
      <h3 className="text-[15px] font-semibold text-drift-text">{title}</h3>
      {children}
    </section>
  )
}

function TextField({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-[13px] font-semibold text-drift-muted">
        {label}
      </label>
      {children}
    </div>
  )
}

function FormActions({
  onCancel,
  onConfirm,
  confirmLabel,
  disabled,
}: {
  onCancel: () => void
  onConfirm: () => void
  confirmLabel: string
  disabled?: boolean
}) {
  return (
    <div className="flex gap-2 pt-1">
      <Btn kind="line" className="flex-1" onClick={onCancel}>
        Cancelar
      </Btn>
      <Btn kind="ink" className="flex-1" onClick={onConfirm} disabled={disabled}>
        {confirmLabel}
      </Btn>
    </div>
  )
}
