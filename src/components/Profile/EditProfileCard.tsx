/**
 * Editar perfil (v3.1 · tela 16d) — kind 0 (NIP-01), opt-in.
 *
 * **Manifesto §5.3 + §28 + §17 + §30**:
 * - Identificação é opt-in; vazio = anônimo ("anon…" + 6 da chave)
 * - Atrito intencional: aviso de que o perfil é público antes de salvar,
 *   limites por campo, sem auto-link, sem "perfil completo"
 * - Whitelist NIP-01 (`display_name`, `about`, `picture`, `nip05`)
 * - Foto: só https (http não é publicada) + aviso de metadados (rosto/local)
 * - Sobre você: ≤140, texto puro
 * - Voltar ao anônimo = publicar kind 0 vazio (LWW sobrescreve)
 * - Nada do perfil entra na ordem dos posts (§17)
 */

import { useRef, useState } from 'react'
import { dialog } from '../../lib/dialog'
import {
  publishUserMetadata,
  resetUserMetadata,
  validateProfilePayload,
  PROFILE_LIMITS,
} from '../../lib/profiles'
import { Btn, Callout, FOCUS } from '../Settings/v31-ui'
import { HeaderTextButton, V31Page } from '../Settings/v31-page'
import { ProfileAvatar, isSafeAvatarUrl } from './ProfileModal'
import type { UserMetadata, UserMetadataPayload } from '../../types/drift'

export interface EditProfileCardProps {
  npub: string
  currentMetadata: UserMetadata | null
  onClose: () => void
}

/** Monta o payload do kind 0 a partir do formulário (campos vazios saem). */
export function buildEditPayload(f: { displayName: string; about: string; picture: string; nip05: string }): UserMetadataPayload {
  return {
    display_name: f.displayName.trim() || undefined,
    about: f.about.trim() || undefined,
    picture: f.picture.trim() || undefined,
    nip05: f.nip05.trim() || undefined,
  }
}

const INPUT =
  'w-full rounded-xl bg-drift-surface px-3.5 py-3 font-sans text-[15px] text-drift-text ring-1 ring-inset ring-drift-line placeholder:text-drift-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text'

export function EditProfileCard({ npub, currentMetadata, onClose }: EditProfileCardProps) {
  const [displayName, setDisplayName] = useState(currentMetadata?.displayName ?? '')
  const [about, setAbout] = useState(currentMetadata?.about ?? '')
  const [picture, setPicture] = useState(currentMetadata?.picture ?? '')
  const [nip05, setNip05] = useState(currentMetadata?.nip05 ?? '')
  const [publishing, setPublishing] = useState(false)
  const [errors, setErrors] = useState<{ field: string; reason: string }[]>([])
  const pictureRef = useRef<HTMLInputElement>(null)

  // Heurística leve anti-nome-civil — não bloqueia, só avisa.
  const civilWarning =
    /\b(\d{6,}|\+?\d{2,3}\s?\d{4,})\b/.test(displayName) ||
    /\b[A-Z][a-z]+\s+[A-Z][a-z]+\s+[A-Z][a-z]+\b/.test(displayName)

  const errorOf = (field: string) => errors.find((e) => e.field === field)?.reason
  const pictureTrim = picture.trim()
  const pictureHttp = pictureTrim.length > 0 && !isSafeAvatarUrl(pictureTrim)

  async function handlePublish() {
    if (publishing) return
    const payload = buildEditPayload({ displayName, about, picture, nip05 })
    const validationErrors = validateProfilePayload(payload)
    if (validationErrors.length > 0) {
      setErrors(validationErrors)
      return
    }
    const ok = await dialog.confirm(
      'O perfil vai para os relays e aparece em qualquer app Nostr, não só no drift. Dá para mudar depois, mas a versão publicada continua existindo.',
      { title: 'Publicar perfil?', okLabel: 'Publicar' },
    )
    if (!ok) return
    setPublishing(true)
    setErrors([])
    try {
      await publishUserMetadata(payload)
      onClose()
    } catch (err) {
      setErrors([{ field: 'publish', reason: err instanceof Error ? err.message : String(err) }])
    } finally {
      setPublishing(false)
    }
  }

  async function handleReset() {
    if (publishing) return
    const ok = await dialog.confirm(
      'Publica um perfil vazio. Os apps passam a mostrar você como anônimo; as versões antigas continuam existindo na rede.',
      { title: 'Voltar ao anônimo?', dangerous: true, okLabel: 'Voltar ao anônimo' },
    )
    if (!ok) return
    setPublishing(true)
    try {
      await resetUserMetadata()
      onClose()
    } catch (err) {
      setErrors([{ field: 'reset', reason: err instanceof Error ? err.message : String(err) }])
    } finally {
      setPublishing(false)
    }
  }

  const hasAnyField = displayName.trim() || about.trim() || pictureTrim || nip05.trim()
  const preview: Pick<UserMetadata, 'picture' | 'displayName' | 'name'> = {
    picture: pictureTrim || null,
    displayName: displayName.trim() || null,
    name: null,
  }

  return (
    <V31Page
      ariaLabel="Editar perfil"
      title="Editar perfil"
      centered
      left={<HeaderTextButton onClick={onClose}>Cancelar</HeaderTextButton>}
      right={
        <HeaderTextButton
          onClick={() => void handlePublish()}
          disabled={publishing || !hasAnyField}
          testId="profile-save"
        >
          {publishing ? 'Salvando…' : 'Salvar'}
        </HeaderTextButton>
      }
    >
      <div className="pb-8 font-sans">
        <div className="flex flex-col items-center pt-1.5">
          <ProfileAvatar metadata={preview} pub={npub} size={84} />
          {/* Antes era um <label> do campo "Link da foto": o campo ficava
              com dois nomes. Agora é um botão que leva o foco ao campo. */}
          <button
            type="button"
            onClick={() => pictureRef.current?.focus()}
            aria-label="Trocar foto: editar o link da foto"
            className={`mt-2 flex min-h-11 items-center rounded-lg px-2 text-[14px] font-semibold text-drift-text ${FOCUS}`}
          >
            Trocar foto
          </button>
        </div>

        <div className="mx-4 mt-2 space-y-4">
          <Field id="profile-name" label="Nome" error={errorOf('display_name')}>
            <input
              id="profile-name"
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              maxLength={PROFILE_LIMITS.display_name}
              placeholder="anônimo"
              className={INPUT}
              {...describe('profile-name', !!errorOf('display_name'), civilWarning ? 'profile-name-warn' : null)}
            />
            {civilWarning && (
              <p id="profile-name-warn" className="mt-1.5 text-[12px] text-drift-warning">
                Parece nome completo ou número. Um apelido protege mais.
              </p>
            )}
          </Field>

          <Field
            id="profile-about"
            label="Sobre você"
            counter={
              <span className="font-mono">
                {about.length} / {PROFILE_LIMITS.about}
              </span>
            }
            error={errorOf('about')}
          >
            <textarea
              id="profile-about"
              value={about}
              onChange={(e) => setAbout(e.target.value)}
              maxLength={PROFILE_LIMITS.about}
              rows={3}
              placeholder="Opcional"
              className={`${INPUT} resize-none leading-[1.45]`}
              {...describe('profile-about', !!errorOf('about'), 'profile-about-count')}
            />
          </Field>

          <Field id="profile-picture" label="Link da foto" hint="só https" error={errorOf('picture')}>
            <input
              ref={pictureRef}
              id="profile-picture"
              type="url"
              inputMode="url"
              value={picture}
              onChange={(e) => setPicture(e.target.value)}
              maxLength={PROFILE_LIMITS.picture}
              placeholder="https://…"
              className={INPUT}
              {...describe(
                'profile-picture',
                !!errorOf('picture'),
                pictureHttp && !errorOf('picture') ? 'profile-picture-warn' : null,
              )}
              aria-invalid={!!errorOf('picture') || pictureHttp || undefined}
            />
            {pictureHttp && !errorOf('picture') && (
              <p id="profile-picture-warn" role="alert" className="mt-1.5 text-[12px] text-drift-warning">
                Só links https são publicados. Este não vai.
              </p>
            )}
          </Field>

          <Field id="profile-nip05" label="Endereço verificado (nip-05)" error={errorOf('nip05')}>
            <input
              id="profile-nip05"
              type="text"
              value={nip05}
              onChange={(e) => setNip05(e.target.value)}
              maxLength={PROFILE_LIMITS.nip05}
              placeholder="voce@exemplo.com"
              className={INPUT}
              {...describe('profile-nip05', !!errorOf('nip05'))}
            />
          </Field>
        </div>

        {(errorOf('publish') || errorOf('reset')) && (
          <p role="alert" className="mx-4 mt-3 text-[13px] text-drift-danger">
            {errorOf('publish') ?? errorOf('reset')}
          </p>
        )}

        <Callout className="mx-4 mt-4">
          O perfil é público e vai para os relays. Nada dele entra na ordem dos posts. Foto por http não é
          publicada. A foto pode ter rosto ou local nos metadados.
        </Callout>

        {currentMetadata && (
          <div className="mx-4 mt-4">
            <Btn kind="alert" className="w-full disabled:opacity-40" onClick={() => void handleReset()} disabled={publishing}>
              Voltar ao anônimo
            </Btn>
          </div>
        )}
      </div>
    </V31Page>
  )
}

/**
 * Liga o campo ao erro (e a avisos/contadores) por aria-describedby, e
 * marca aria-invalid quando há erro. Cada campo tem um só <label>.
 */
function describe(id: string, invalid: boolean, extra?: string | null) {
  const ids = [invalid ? `${id}-error` : null, extra ?? null].filter(Boolean)
  return {
    'aria-describedby': ids.length ? ids.join(' ') : undefined,
    'aria-invalid': invalid || undefined,
  } as const
}

function Field({
  id,
  label,
  hint,
  counter,
  error,
  children,
}: {
  id: string
  label: string
  hint?: string
  counter?: React.ReactNode
  error?: string
  children: React.ReactNode
}) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between">
        <label htmlFor={id} className="text-[13px] font-semibold text-drift-muted">
          {label}
        </label>
        {(hint || counter) && (
          <span id={`${id}-${counter ? 'count' : 'hint'}`} className="text-[12px] text-drift-muted">
            {counter ?? hint}
          </span>
        )}
      </div>
      {children}
      {error && (
        <p id={`${id}-error`} role="alert" className="mt-1.5 text-[12px] text-drift-danger">
          {error}
        </p>
      )}
    </div>
  )
}
