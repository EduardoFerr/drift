/**
 * IdentityPickerButton — picker per-post de QUAL identidade assina o post.
 *
 * **Por quê (manifesto §4 — compartimentalização):** usuário pode ter N
 * identidades no mesmo device (uma pública, outra pra tópicos sensíveis).
 * Postar com a identidade errada FUNDE duas personas de forma irreversível
 * (o evento assinado é público + imutável na rede). Diferente do GPS — que
 * vaza no máximo uma cidade — identidade errada é deanon permanente.
 *
 * **Classe de risco ⇒ regras de UI (review BLOCKERS):**
 *  1. A identidade assinante fica PERSISTENTEMENTE visível no topo do
 *     Novo drift (pílula "Ana ▾", v3.1 04a) — NÃO escondida atrás de
 *     tap-to-reveal. A pílula mostra identicon + nome; tocar abre a folha.
 *  2. Quando a identidade escolhida ≠ ativa, a pílula ganha estado visual
 *     distinto (anel ocre + "como") — glanceable, não um fato pontual. O
 *     caller também aplica chrome ambiente com base em `value !== activeNpub`.
 *  3. Per-compose state (caller). Reseta pra ativa a cada abertura. NUNCA
 *     persiste a escolha como novo default (anti-deanon).
 *
 * **Determinismo do identicon:** hue derivado dos 8 primeiros chars do
 * npub hex. Mesma fórmula do AuthorChip/ProfileModal (manifesto §7).
 *
 * Só deve ser montado quando `identities.length > 1` (caller decide).
 *
 * **LOCK_VIA_TEST:** `tests/compose-identity-picker-conformance.test.ts`.
 */

import { useEffect, useState } from 'react'
import type { IdentityRecord } from '../../lib/identities'
import { SlideUpOverlay } from '../UI/SlideUpOverlay'

export interface IdentityPickerButtonProps {
  /** Lista de identidades conhecidas (>1, caller garante). */
  identities: IdentityRecord[]
  /** npub hex 64 da identidade escolhida pra ESTE post (state per-post). */
  value: string
  /** npub hex 64 da identidade ATIVA — base pra detectar "não-ativa". */
  activeNpub: string
  /** Troca a identidade escolhida pra este post. Caller mantém o state. */
  onChange: (npub: string) => void
  /** Disabled durante publishing (não troca mid-publish). */
  disabled?: boolean
}

/**
 * Label curta pra exibição. Usa o label da identidade quando presente;
 * fallback `npub…<last6>` do bech32 (público — nunca o nsec).
 */
export function shortIdentity(rec: IdentityRecord): string {
  const label = rec.label?.trim()
  if (label) return label
  const b = rec.npubBech32
  return b.length <= 12 ? b : `npub…${b.slice(-6)}`
}

/**
 * Identicon determinístico (swatch colorido) derivado do npub hex.
 * Espelha AuthorChip.Avatar — hue = primeiros 8 chars hex % 360,
 * fallback 180 (cyan) se não-hex. Manifesto §7.
 */
function IdentitySwatch({ npub, px = 18 }: { npub: string; px?: number }) {
  const parsedHue = parseInt(npub.slice(0, 8), 16)
  const hue = Number.isFinite(parsedHue) ? parsedHue % 360 : 180
  const initials = npub.slice(0, 2).toUpperCase()
  return (
    <span
      aria-hidden="true"
      style={{ width: px, height: px, background: `hsl(${hue}, 50%, 60%)` }}
      className="grid shrink-0 place-items-center rounded-full font-sans text-[9px] font-bold text-drift-bg"
    >
      {initials}
    </span>
  )
}

export function IdentityPickerButton({
  identities,
  value,
  activeNpub,
  onChange,
  disabled = false,
}: IdentityPickerButtonProps) {
  const [open, setOpen] = useState(false)

  const current =
    identities.find((i) => i.npub === value) ?? identities.find((i) => i.npub === activeNpub) ?? identities[0]!
  // Regra 2: identidade escolhida ≠ ativa → estado visual distinto
  // (glanceable). Não é fato pontual — fica enquanto a escolha durar.
  const isNonActive = value !== activeNpub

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

  function handleSelect(npub: string) {
    setOpen(false)
    if (npub !== value) onChange(npub)
  }

  const currentLabel = shortIdentity(current)
  // a11y: "assinar como: <persona>" — comunica que isto controla a
  // IDENTIDADE do post (deanon-critical), não uma preferência cosmética.
  const ariaLabel = isNonActive
    ? `assinar como: ${currentLabel} (diferente da identidade ativa)`
    : `assinar como: ${currentLabel} (identidade ativa)`

  return (
    <>
      {/* Display PERSISTENTE (regra 1): identicon + nome sempre visíveis.
          Estado distinto quando não-ativa (regra 2): anel ocre + "como". */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-identity-picker={value}
        data-identity-nonactive={isNonActive ? 'true' : 'false'}
        className={`flex min-h-11 min-w-0 max-w-[60%] items-center gap-[7px] rounded-full bg-drift-surface pl-2.5 pr-3.5 font-sans text-[13px] font-semibold text-drift-text ring-inset focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text disabled:opacity-40 ${
          isNonActive
            ? 'ring-2 ring-drift-warning'
            : 'ring-[1.5px] ring-drift-line'
        }`}
      >
        <IdentitySwatch npub={current.npub} />
        {isNonActive && (
          <span aria-hidden="true" className="shrink-0 font-normal text-drift-warning">
            como
          </span>
        )}
        <span className="truncate">{currentLabel}</span>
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
          labelledBy="drift-identity-sheet-title"
        >
          <div className="overflow-y-auto pb-[26px]">
            <div className="px-[18px] pt-1.5">
              <h2
                id="drift-identity-sheet-title"
                className="tracking-head font-display text-[22px] font-bold text-drift-text"
              >
                Assinar este post como
              </h2>
              <p className="mb-2.5 mt-1.5 font-sans text-[14px] leading-[1.45] text-drift-body">
                Vale só para este post. Assinar com a identidade errada liga as duas para sempre.
              </p>
            </div>
            <div role="radiogroup" aria-label="identidade assinante">
              {identities.map((rec) => {
                const active = rec.npub === value
                const isTheActive = rec.npub === activeNpub
                return (
                  <button
                    key={rec.npub}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    data-identity-option={rec.npub}
                    onClick={() => handleSelect(rec.npub)}
                    className="flex min-h-[60px] w-full items-center gap-3.5 border-t border-drift-line px-[18px] py-2 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-drift-text"
                  >
                    <span
                      aria-hidden="true"
                      className={`h-[22px] w-[22px] shrink-0 rounded-full ring-inset ring-drift-text ${
                        active ? 'ring-[7px]' : 'ring-2'
                      }`}
                    />
                    <IdentitySwatch npub={rec.npub} px={26} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-sans text-[15px] font-semibold text-drift-text">
                        {shortIdentity(rec)}
                      </span>
                      <span className="mt-0.5 block truncate font-sans text-[12px] text-drift-muted">
                        {isTheActive ? 'identidade ativa' : rec.npubBech32}
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>
          </div>
        </SlideUpOverlay>
      )}
    </>
  )
}
