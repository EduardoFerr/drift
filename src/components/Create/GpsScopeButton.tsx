/**
 * GpsScopeButton — decisão per-post de localização.
 *
 * **Por quê (manifesto §28):** ANTES, location era setting persistente em
 * `user_prefs.location_granularity`. User habilitava 'precise' uma vez
 * (curiosidade no mapa) e TODO post subsequente vazava GPS — privacy
 * mínima por inércia. Agora: setting vira "padrão pra novos posts"
 * (pre-selecionado quando user abre compose) e este botão permite
 * override per-post, com permissão GPS solicitada lazy.
 *
 * **4 estados** (LocationGranularity):
 * - `off` — sem localização (default seguro)
 * - `country` — ~111km, "alguém no Brasil"
 * - `city` — ~11km, área metropolitana
 * - `precise` — ~1m, identifica quarteirão (cuidado)
 *
 * v3.1 (04b/17c): pílula "Sem local ▾" no topo do Novo drift abre a folha
 * "Local deste post" com 4 opções. Permissão GPS pedida só ao confirmar
 * uma opção com local (não no boot, não no publish). Negada: a folha
 * mostra o aviso e o post vai sem local.
 *
 * **LOCK_VIA_TEST:** `tests/gps-scope-button-conformance.test.ts`,
 * `tests/v31-leva-4-novo-drift.test.ts`.
 */

import { useEffect, useState } from 'react'
import type { LocationGranularity } from '../../types/drift'
import { SlideUpOverlay } from '../UI/SlideUpOverlay'
import { Icon } from '../Brand/Brand'

/** Opções PT-BR com rótulo curto, rótulo da folha e frase de impacto. */
interface ScopeOption {
  value: LocationGranularity
  /** Rótulo curto (aria do botão: 'off', 'país', 'cidade', 'GPS'). */
  short: string
  /** Texto da pílula no topo do Novo drift (v3.1 04a). */
  pill: string
  /** Rótulo na folha "Local deste post" (v3.1 04b). */
  label: string
  /** Frase de impacto (manifesto §28). Lê alto pro user antes de optar. */
  impact: string
}

const SCOPE_OPTIONS: readonly ScopeOption[] = [
  {
    value: 'off',
    short: 'off',
    pill: 'Sem local',
    label: 'Desligado',
    impact: 'O post não diz de onde veio',
  },
  {
    value: 'country',
    short: 'país',
    pill: 'País',
    label: 'País',
    impact: 'cerca de 111 km · pede permissão de localização',
  },
  {
    value: 'city',
    short: 'cidade',
    pill: 'Cidade',
    label: 'Cidade',
    impact: 'cerca de 11 km; em cidade pequena pode identificar você',
  },
  {
    value: 'precise',
    short: 'GPS',
    pill: 'Local exato',
    label: 'Localização exata',
    impact: 'Ponto no mapa · identifica seu prédio, só se você precisar',
  },
] as const

export interface GpsScopeButtonProps {
  /** Escopo atual selecionado pra ESTE post (state per-post no caller). */
  value: LocationGranularity
  /** Callback de mudança. */
  onChange: (next: LocationGranularity) => void
  /** Disabled durante publishing (não permite trocar mid-publish). */
  disabled?: boolean
  /**
   * Quando true e user confirma country/city/precise, dispara
   * getCurrentPosition pra solicitar permission ao OS. Default true.
   * Setar false em tests / quando caller já controla permission lifecycle.
   */
  requestPermissionOnSelect?: boolean
  /**
   * Callback quando permission é negada. Quando isso dispara,
   * `onChange('off')` também é invocado pra revert state.
   */
  onPermissionDenied?: () => void
}

/**
 * Solicita permission GPS lazy. Retorna true se permitido, false se
 * negado ou indisponível. Não bloqueia se já permitido (cache do
 * browser). Manifesto §28 — permission só pedida quando user opta.
 */
export async function requestGpsPermission(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) return false
  return new Promise<boolean>((resolve) => {
    navigator.geolocation.getCurrentPosition(
      () => resolve(true),
      (err) => {
        if (err.code === err.PERMISSION_DENIED) resolve(false)
        else resolve(true) // timeout/unavailable: permission OK, GPS é que falhou
      },
      // maximumAge alto + timeout curto: queremos só CHECAR permission,
      // não esperar GPS lock. fix do browser pode vir do cache.
      { maximumAge: 600_000, timeout: 3000, enableHighAccuracy: false },
    )
  })
}

/** true quando o navegador já diz que a localização foi negada (sem prompt). */
async function permissionAlreadyDenied(): Promise<boolean> {
  try {
    const perms = typeof navigator !== 'undefined' ? navigator.permissions : undefined
    if (!perms?.query) return false
    const st = await perms.query({ name: 'geolocation' as PermissionName })
    return st.state === 'denied'
  } catch {
    return false
  }
}

export function GpsScopeButton({
  value,
  onChange,
  disabled = false,
  requestPermissionOnSelect = true,
  onPermissionDenied,
}: GpsScopeButtonProps) {
  const [open, setOpen] = useState(false)
  // Escolha na folha antes de "Confirmar".
  const [choice, setChoice] = useState<LocationGranularity>(value)
  // 17c: o navegador não liberou → as opções com local ficam
  // indisponíveis e o post vai sem local.
  const [denied, setDenied] = useState(false)
  const [asking, setAsking] = useState(false)

  const current = SCOPE_OPTIONS.find((o) => o.value === value) ?? SCOPE_OPTIONS[0]!

  // Ao abrir: sincroniza a escolha e descobre (sem pedir nada) se a
  // permissão já foi negada antes. `permissions.query` não abre prompt.
  useEffect(() => {
    if (!open) return
    setChoice(value)
    let alive = true
    void permissionAlreadyDenied().then((d) => {
      if (alive && d) setDenied(true)
    })
    return () => {
      alive = false
    }
  }, [open, value])

  // Esc fecha só a folha (não o Novo drift de baixo).
  useEffect(() => {
    if (!open) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setOpen(false)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])

  /** Aplica a escolha. Pede permissão só aqui, e só se não for 'off'. */
  async function handleSelect(next: LocationGranularity) {
    // 'off' nunca precisa permission.
    if (next === 'off') {
      setOpen(false)
      if (next !== value) onChange(next)
      return
    }
    if (requestPermissionOnSelect) {
      setAsking(true)
      const ok = await requestGpsPermission()
      setAsking(false)
      if (!ok) {
        // Permission negada — não aplica a mudança; a folha fica aberta
        // com o aviso (17c) e o post vai sem local.
        setDenied(true)
        setChoice('off')
        onPermissionDenied?.()
        onChange('off')
        return
      }
    }
    setOpen(false)
    if (next !== value) onChange(next)
  }

  // Label semantico p/ screen-reader: "localização: off" / "localização: cidade".
  const ariaLabel = `localização: ${current.short}`

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-gps-scope={value}
        className="flex min-h-11 shrink-0 items-center gap-[7px] rounded-full bg-drift-surface pl-2.5 pr-3.5 font-sans text-[13px] font-semibold text-drift-text ring-[1.5px] ring-inset ring-drift-line focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text disabled:opacity-40"
      >
        <Icon name="local" size={18} />
        <span className="whitespace-nowrap">{current.pill}</span>
        <span aria-hidden="true" className="text-drift-muted">
          ▾
        </span>
      </button>

      {open && (
        <SlideUpOverlay
          onClose={() => setOpen(false)}
          variant="bottom-sheet"
          dragToDismiss
          dragHandleVisible
          labelledBy="drift-gps-sheet-title"
          backdropDismissible={!asking}
        >
          <div className="overflow-y-auto">
            <div className="px-[18px] pt-1.5">
              <h2
                id="drift-gps-sheet-title"
                className="tracking-head font-display text-[22px] font-bold text-drift-text"
              >
                Local deste post
              </h2>
              {!denied && (
                <p className="mb-2.5 mt-1.5 font-sans text-[14px] leading-[1.45] text-drift-body">
                  Desligado por padrão. O que você escolher vai junto com o post e é público.
                </p>
              )}
            </div>
            {denied && (
              <div
                role="alert"
                data-gps-denied="true"
                className="mx-[18px] mb-2.5 mt-2.5 flex gap-2.5 rounded-xl px-3.5 py-3 ring-[1.5px] ring-inset ring-drift-warning"
              >
                <span className="text-drift-warning">
                  <Icon name="aviso" size={20} />
                </span>
                <div>
                  <div className="font-sans text-[14px] font-semibold text-drift-text">
                    O navegador não liberou a localização.
                  </div>
                  <div className="mt-0.5 font-sans text-[13px] leading-[1.45] text-drift-body">
                    O post vai sem local. Para mudar, libere nos ajustes do navegador e escolha de novo.
                  </div>
                </div>
              </div>
            )}
            <div role="radiogroup" aria-label="Local deste post">
              {SCOPE_OPTIONS.map((opt) => {
                const active = opt.value === choice
                const unavailable = denied && opt.value !== 'off'
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={unavailable || asking}
                    data-scope-option={opt.value}
                    onClick={() => setChoice(opt.value)}
                    className="flex min-h-[60px] w-full items-center gap-3.5 border-t border-drift-line px-[18px] py-2 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-drift-text disabled:opacity-45"
                  >
                    <span
                      aria-hidden="true"
                      className={`h-[22px] w-[22px] shrink-0 rounded-full ring-inset ring-drift-text ${
                        active ? 'ring-[7px]' : 'ring-2'
                      }`}
                    />
                    <span className="min-w-0">
                      <span className="block font-sans text-[15px] font-semibold text-drift-text">
                        {opt.label}
                      </span>
                      <span className="mt-0.5 block font-sans text-[12px] text-drift-muted">
                        {unavailable ? 'precisa da permissão de localização' : opt.impact}
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>
            {!denied && (
              <p className="mx-[18px] mt-1 rounded-xl bg-drift-surf2 px-3 py-2.5 font-sans text-[12px] leading-[1.45] text-drift-body">
                Postando como outra identidade com localização, o app pede confirmação: a posição pode ligar as duas.
              </p>
            )}
          </div>
          <div className="shrink-0 px-[18px] pb-[26px] pt-3.5">
            <button
              type="button"
              disabled={asking}
              onClick={() => void handleSelect(denied ? 'off' : choice)}
              className="flex min-h-12 w-full items-center justify-center rounded-[14px] bg-drift-text px-3.5 font-sans text-[15px] font-semibold text-drift-bg focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text focus-visible:ring-offset-2 focus-visible:ring-offset-drift-surface disabled:opacity-60"
            >
              {asking ? 'Pedindo permissão…' : denied ? 'Continuar sem local' : 'Confirmar'}
            </button>
          </div>
        </SlideUpOverlay>
      )}
    </>
  )
}

/** Export pra tests. */
export const _GPS_SCOPE_OPTIONS = SCOPE_OPTIONS
