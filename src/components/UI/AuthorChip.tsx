/**
 * AuthorChip — header sutil de autor (avatar + alias) reutilizado em
 * SubpostLayout (CardText meta line) e CommentCard.
 *
 * Lily Sprint N+2 P2.11 (audit profile-picture-audit-2026-05-21).
 *
 * Contrato:
 *   - `picture` opt-in (manifesto §5.3) — fallback identicon determinístico
 *     derivado dos 8 primeiros chars do authorPub
 *   - `alias` opt-in — fallback `anon…<last6>` (mesma convenção do
 *     ProfileModal + CommentCard legacy)
 *   - `picture` passa por `isSafeAvatarUrl` ANTES do <img> (manifesto §28
 *     Barney audit: rejeita `javascript:`, `file://`, data: não-imagem,
 *     etc. — fallback silencioso pro identicon). `referrerPolicy="no-referrer"`
 *     + `loading="lazy"` obrigatórios (LOCK_VIA_TEST avatar-url-safety).
 *
 * Rodada 2 (item 4 / defeito 12): nome, foto e iniciais vêm AO VIVO do
 * kind 0 (`useUserMetadata`); `alias`/`picture` do post são só reserva
 * enquanto o metadata não chega. Tocar no chip abre o perfil
 * (`openProfile`). Na prévia do compositor vira <span> inerte.
 *
 * Visual: sutil — avatar 24px, alias font-sans uppercase tracking-meta
 * text-drift-muted. Não compete com title/body do card. Tamanho `sm`
 * pra inset/overlay (cards no feed), `xs` pra comments list-variant
 * (mais compacto).
 */

import type { ReactNode } from 'react'
import { useUserMetadata } from '../../lib/profiles'
import { initialsOf } from '../Profile/profile-utils'
import { openProfile } from '../../lib/open-profile'
import { useCardMode } from '../Post/card-mode'
import { Icon } from '../Brand/Brand'

export interface AuthorChipProps {
  /** Hex pubkey 64 chars OU npub bech32 — usado pro fallback identicon. */
  authorPub: string
  /** display_name OR name do kind 0 (LWW). undefined = modo Anônimo (§5.3). */
  alias?: string
  /** URL https:// ou data:image/ do kind 0. Schemes hostis caem no fallback. */
  picture?: string
  /** Tamanho do avatar (px). 24 default; 20 pra list-variant compacto. */
  size?: 'xs' | 'sm'
  /** Classes extras pro wrapper (margin, gap fine-tuning no caller). */
  className?: string
  /** Adverbiar em overlay (Landscape): aplica text-shadow halo pra contraste. */
  overlay?: boolean
  /** v3.1: "há 2 h" ao lado do nome, em cinza. */
  when?: string
}

/**
 * Manifesto §28 — scheme whitelist defensivo. Espelha
 * ProfileModal.tsx:isSafeAvatarUrl (mesma lista: https:// + data:image/).
 * Defensa em camada: feed.ts:rowToPost confia no autor; AuthorChip não.
 */
function isSafeAvatarUrl(url: string): boolean {
  if (!url) return false
  // wcag-audit: ok reason=length-cap-prevents-DoS-from-massive-data-urls
  if (url.length > 4096) return false
  const lower = url.trim().toLowerCase()
  return lower.startsWith('https://') || lower.startsWith('data:image/')
}

/**
 * "anon…<last6>". Espelha truncate() em CommentCard.tsx + ProfileModal.
 */
function aliasFallback(pub: string): string {
  if (!pub) return 'anon'
  if (pub.length <= 8) return `anon${pub}`
  return `anon…${pub.slice(-6)}`
}

export function AuthorChip({
  authorPub,
  alias,
  picture,
  size = 'sm',
  className = '',
  overlay = false,
  when,
}: AuthorChipProps): ReactNode {
  const meta = useUserMetadata(authorPub || null)
  const { preview } = useCardMode()
  const liveName = meta?.displayName?.trim() || meta?.name?.trim() || ''
  const display = liveName || alias?.trim() || aliasFallback(authorPub)
  // Foto do kind 0 só vence a de reserva se o endereço for seguro; um
  // endereço recusado não pode apagar a foto que o post já trazia.
  const metaPicture = meta?.picture?.trim()
  const livePicture = metaPicture && isSafeAvatarUrl(metaPicture) ? metaPicture : picture
  const initials = initialsOf(meta ?? (alias?.trim() ? { displayName: alias.trim(), name: null } : null), authorPub)
  // v3.1: avatar 30 px, nome em Inter 600 15 px (sem caixa alta);
  // 'xs' (listas compactas) segue pequeno.
  const px = size === 'xs' ? 20 : 30
  const nameCls = size === 'xs' ? 'text-[12px] font-medium' : 'text-[15px] font-semibold'
  const aliasShadow = overlay ? 'text-on-image-meta' : ''

  const inner = (
    <>
      <Avatar pub={authorPub} picture={livePicture} px={px} alt="" initials={initials} />
      <span className={`min-w-0 truncate ${nameCls} ${overlay ? 'text-white' : 'text-drift-text'} ${aliasShadow}`}>
        {display}
      </span>
      {when && (
        <span className={`shrink-0 text-[13px] ${overlay ? 'text-white/75' : 'text-drift-muted'} ${aliasShadow}`}>
          {when}
        </span>
      )}
    </>
  )

  if (preview) {
    return (
      <span className={`inline-flex min-w-0 items-center gap-[9px] ${className}`} title={`autor: ${display}`}>
        {inner}
      </span>
    )
  }

  return (
    <button
      type="button"
      data-no-longpress="true"
      data-testid="author-chip"
      aria-label={`Abrir perfil de ${display}`}
      // O card é área de gesto (SwipeHandler + segurar): sem isto o toque
      // vira arrasto e o clique nunca chega (mesmo cuidado da ReachPill).
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation()
        openProfile(authorPub)
      }}
      className={`pointer-events-auto inline-flex min-h-11 min-w-0 max-w-full items-center gap-[9px] rounded-full text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text ${className}`}
      style={{ touchAction: 'manipulation' }}
    >
      {inner}
    </button>
  )
}

function Avatar({
  pub,
  picture,
  px,
  alt,
  initials,
}: {
  pub: string
  picture?: string | undefined
  px: number
  alt: string
  initials: string
}) {
  const style = { width: px, height: px }
  if (picture && isSafeAvatarUrl(picture)) {
    return (
      <img
        src={picture}
        alt={alt}
        // Barney §28 — `referrerPolicy="no-referrer"` evita que origem do
        // avatar (potencialmente hostil) colha viewer's Referer + IP.
        // `loading="lazy"` reduz DoS de avatares enormes em listas.
        referrerPolicy="no-referrer"
        loading="lazy"
        style={style}
        className="shrink-0 rounded-full border border-drift-border/40 object-cover"
        onError={(e) => {
          // URL quebrou → esconde img. Pai não re-renderiza com identicon
          // (sem state), mas o gap fica pequeno (size=20/24) — aceitável
          // vs custo de useState pro hot path do feed.
          ;(e.target as HTMLImageElement).style.display = 'none'
        }}
      />
    )
  }
  // Identicon determinístico — hue derivado dos 8 primeiros chars do pub
  // (hex ou npub funciona). Mesma fórmula do ProfileModal pra consistência
  // visual cross-component (user vê o mesmo "tom" do avatar no feed e no
  // modal). Manifesto §7 determinismo.
  //
  // Fix 2026-05-21 (Lily): parseInt('preview', 16) = NaN → hsl(NaN,...)
  // = CSS inválido → avatar quebra visualmente (bug PreviewOverlay).
  // Guard defensivo: pub não-hex → hue fallback 180 (cyan neutro).
  // Defesa em camada — ComposeOverlay também passa pub hex válido agora.
  const parsedHue = parseInt(pub.slice(0, 8), 16)
  const hue = Number.isFinite(parsedHue) ? parsedHue % 360 : 180
  return (
    <span
      style={{ ...style, background: `hsl(${hue}, 50%, 60%)` }}
      className="grid shrink-0 place-items-center rounded-full border border-drift-border/40 font-display text-[10px] font-bold text-drift-bg"
      aria-hidden="true"
      data-testid={initials ? undefined : 'avatar-sem-nome'}
    >
      {initials || <Icon name="perfil" size={Math.round(px * 0.6)} strokeWidth={2.25} />}
    </span>
  )
}
