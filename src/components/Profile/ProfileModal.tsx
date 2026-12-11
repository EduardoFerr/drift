/**
 * Perfil (v3.1 · 07a meu perfil, 07b perfil de outra pessoa).
 *
 * 07a: nome, chave curta com copiar, bio, Editar perfil / Trocar
 * identidade, alcance (posts · espalharam seus posts · cidades), "Seu
 * peso na rede" (antiguidade, engajamento, partes por post — só você
 * vê), abas Posts · Fixados · Listas. A entrada de Ajustes (09) fica
 * aqui, na engrenagem.
 * 07b: Seguir / Silenciar, posts · posts dela que chegaram a você ·
 * seus posts que ela espalhou, abas Posts · Fixados. Nenhum número de
 * sink em lugar nenhum.
 *
 * **Manifesto §5.3**: sem kind 0 o nome é "anon…" + 6 últimos da chave
 * (mesma convenção do resto do app). **§28 / §17**: nenhum campo do
 * kind 0 entra em score/peso/ordem (LOCK_VIA_TEST).
 */

import { lazy, useEffect, useState } from 'react'
import { useUserWeight } from '../../hooks/useUserWeight'
import { follow, unfollow, useFollowsStore } from '../../lib/follows'
import { useIdentitiesStore } from '../../lib/identities'
import { block, mute, unmute, useModLocalStore } from '../../lib/moderation-local'
import { useUserMetadata } from '../../lib/profiles'
import { pushLayer, popLayer } from '../../lib/layer-stack'
import { invalidateFeed } from '../../lib/feed'
import { dialog } from '../../lib/dialog'
import { Icon } from '../Brand/Brand'
import { SlideUpOverlay } from '../UI/SlideUpOverlay'
import { Image } from '../UI/Image'
import { DriftSymbol } from '../Brand/Brand'
import { Btn, Callout, Card, FOCUS, Group, Initials, Row, Segmented, fmtDec, fmtInt } from '../Settings/v31-ui'
import { HeaderIconButton, V31Page } from '../Settings/v31-page'
import { initialsOf, profileName, shortNpub } from './profile-utils'
import { NEW_ACCOUNT_DRIFT_NOTE, driftCountsInReach } from '../../lib/vote-rules'
import { plural } from '../../lib/post-path'
import {
  loadAuthorPosts,
  loadOtherStats,
  loadOwnStats,
  loadPinnedPosts,
  type OtherStats,
  type OwnStats,
  type PostTile,
} from './profile-data'
import { switchIdentity } from '../Identity/switch-identity'
import type { DriftIdentity, UserMetadata } from '../../types/drift'
import * as nip19 from 'nostr-tools/nip19'

const EditProfileCard = lazy(() => import('./EditProfileCard').then((m) => ({ default: m.EditProfileCard })))
const ProfileStatsCard = lazy(() => import('./ProfileStatsCard').then((m) => ({ default: m.ProfileStatsCard })))
const SettingsHome = lazy(() => import('../Settings/SettingsHome').then((m) => ({ default: m.SettingsHome })))
const GuideCard = lazy(() => import('../Settings/GuideCard').then((m) => ({ default: m.GuideCard })))
const LocalListsSettings = lazy(() =>
  import('../Settings/LocalListsSettings').then((m) => ({ default: m.LocalListsSettings })),
)
const IdentitySwitcher = lazy(() =>
  import('../Identity/IdentitySwitcher').then((m) => ({ default: m.IdentitySwitcher })),
)
const KeyBackupScreen = lazy(() =>
  import('../Identity/KeyBackupScreen').then((m) => ({ default: m.KeyBackupScreen })),
)

export const PROFILE_LAYER_ID = 'profile'

export interface ProfileModalProps {
  /** Identidade ativa (quem está usando o app). */
  identity: DriftIdentity
  /** Chave (hex) de quem mostrar. Ausente ou igual à sua = 07a. */
  pubkey?: string
  onClose: () => void
  /** 'tab' = aba da barra de navegação (sem voltar); 'layer' = tela empilhada. */
  variant?: 'layer' | 'tab'
  /** Id desta layer (padrão 'profile'); as telas filhas usam como `parent`. */
  layerId?: string
  /** Engrenagem de 07a. Sem ela, o Perfil abre o SettingsHome sozinho. */
  onOpenSettings?: () => void
  /** Tocar num post da grade/lista. */
  onOpenPost?: (postId: string) => void
}

/**
 * Whitelist de esquemas seguros para avatar (Barney HIMYM 2026-05-17):
 * aceita `https://` e `data:image/` pequeno; recusa `http://`,
 * `javascript:`, `file:` e o resto (cai para as iniciais). Avatar por
 * http vira identicon (as iniciais), nunca carrega.
 */
export function isSafeAvatarUrl(url: string): boolean {
  if (!url) return false
  // wcag-audit: ok reason=length-cap-prevents-DoS-from-massive-data-urls
  if (url.length > 4096) return false
  const lower = url.trim().toLowerCase()
  return lower.startsWith('https://') || lower.startsWith('data:image/')
}

/** Avatar: foto https (sem referrer) ou as iniciais. */
export function ProfileAvatar({
  metadata,
  pub,
  size = 64,
}: {
  metadata: Pick<UserMetadata, 'picture' | 'displayName' | 'name'> | null
  pub: string
  size?: number
}) {
  const [broken, setBroken] = useState(false)
  const picture = metadata?.picture ?? ''
  if (picture && !broken && isSafeAvatarUrl(picture)) {
    return (
      <img
        src={picture}
        alt=""
        // §28: a origem do avatar (talvez hostil) não colhe Referer.
        referrerPolicy="no-referrer"
        loading="lazy"
        width={size}
        height={size}
        className="shrink-0 rounded-full object-cover ring-1 ring-inset ring-drift-line"
        style={{ width: size, height: size }}
        onError={() => setBroken(true)}
      />
    )
  }
  return <Initials text={initialsOf(metadata, pub)} size={size} />
}

function npubOf(hex: string): string {
  try {
    return nip19.npubEncode(hex)
  } catch {
    return hex
  }
}

/** Número + rótulo; `one` quando n = 1 ("1 post"), `many` no resto. */
function Stat({ n, one, many }: { n: number | null; one: string; many: string }) {
  return (
    <div className="min-w-0 flex-1">
      <div className="font-mono text-[22px] font-semibold text-drift-text">{n === null ? '…' : fmtInt(n)}</div>
      <div className="mt-0.5 text-[13px] leading-[1.3] text-drift-muted">{plural(n ?? 0, one, many)}</div>
    </div>
  )
}

/** Perfil v3.1. Exportado também como `ProfileModal` (nome antigo). */
export function ProfileScreen({
  identity,
  pubkey,
  onClose,
  variant = 'layer',
  layerId = PROFILE_LAYER_ID,
  onOpenSettings,
  onOpenPost,
}: ProfileModalProps) {
  const pub = pubkey ?? identity.npub
  const isOwn = pub === identity.npub
  return isOwn ? (
    <OwnProfile
      identity={identity}
      onClose={onClose}
      variant={variant}
      layerId={layerId}
      onOpenSettings={onOpenSettings}
      onOpenPost={onOpenPost}
    />
  ) : (
    <OtherProfile identity={identity} pub={pub} onClose={onClose} variant={variant} onOpenPost={onOpenPost} />
  )
}

export const ProfileModal = ProfileScreen

// ─── 07a · meu perfil ────────────────────────────────────────────────

type OwnTab = 'posts' | 'pinned' | 'lists'

function OwnProfile({
  identity,
  onClose,
  variant,
  layerId,
  onOpenSettings,
  onOpenPost,
}: {
  identity: DriftIdentity
  onClose: () => void
  variant: 'layer' | 'tab'
  layerId: string
  onOpenSettings?: () => void
  onOpenPost?: (id: string) => void
}) {
  const pub = identity.npub
  const metadata = useUserMetadata(pub)
  const weight = useUserWeight(pub)
  const identities = useIdentitiesStore((s) => s.list)
  const [stats, setStats] = useState<OwnStats | null>(null)
  const [tab, setTab] = useState<OwnTab>('posts')
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let cancelled = false
    void loadOwnStats(pub)
      .then((s) => {
        if (!cancelled) setStats(s)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [pub])

  const open = (id: string, component: Parameters<typeof pushLayer>[0]['component'], props?: Record<string, unknown>) =>
    pushLayer({ id, component, parent: variant === 'layer' ? layerId : undefined, props })

  function openSettings() {
    if (onOpenSettings) onOpenSettings()
    else open('settings', SettingsHome, { identity })
  }

  function openSwitch() {
    if (identities.length > 1) {
      open('identity-picker', IdentityPickerSheet, {
        current: pub,
        onCreate: () => {
          popLayer({ id: 'identity-picker' })
          openSwitcher()
        },
      })
    } else {
      openSwitcher()
    }
  }

  function openSwitcher() {
    open('switcher', IdentitySwitcher, {
      onRequestExport: () => {
        popLayer({ id: 'switcher' })
        open('chave', KeyBackupScreen, { identity, layerId: 'chave' })
      },
    })
  }

  async function copyNpub() {
    try {
      await navigator.clipboard.writeText(identity.npubBech32)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      /* sem permissão: o npub segue visível */
    }
  }

  const name = profileName(metadata, pub)
  const gear = <HeaderIconButton icon="engrenagem" label="Ajustes" onClick={openSettings} />

  return (
    <V31Page
      ariaLabel="Perfil"
      title="Perfil"
      big={variant === 'tab'}
      variant={variant}
      left={variant === 'layer' ? <HeaderIconButton icon="voltar" label="Voltar" onClick={onClose} /> : undefined}
      right={gear}
      testId="profile-own"
    >
      <div className="pb-6 font-sans">
        <div className="flex items-center gap-3.5 px-4 pt-1.5">
          <ProfileAvatar metadata={metadata} pub={pub} size={64} />
          <div className="min-w-0 flex-1">
            <div className="tracking-head truncate font-display text-[22px] font-bold text-drift-text" data-testid="profile-name">
              {name}
            </div>
            <div className="flex items-center text-[13px] font-medium text-drift-muted">
              <span className="font-mono">{shortNpub(identity.npubBech32)}</span>
              <button
                type="button"
                onClick={() => void copyNpub()}
                aria-label={copied ? 'chave pública copiada' : 'copiar chave pública'}
                className={`flex h-11 w-11 items-center justify-center rounded-lg ${FOCUS}`}
              >
                <Icon name={copied ? 'check' : 'copiar'} size={16} />
              </button>
            </div>
          </div>
        </div>

        {metadata?.about && <p className="mx-4 mt-3 text-[14px] leading-[1.45] text-drift-body">{metadata.about}</p>}

        <div className="mx-4 mt-3 flex gap-2">
          <Btn
            kind="line"
            className="min-h-11 flex-1"
            onClick={() => open('profile-edit', EditProfileCard, { npub: pub, currentMetadata: metadata })}
          >
            <Icon name="lapis" size={18} />
            Editar perfil
          </Btn>
          <Btn kind="line" className="min-h-11 flex-1" onClick={openSwitch}>
            Trocar identidade
          </Btn>
        </div>

        <button
          type="button"
          onClick={() => open('profile-stats', ProfileStatsCard, { identity })}
          aria-label="Ver estatísticas"
          className={`mx-4 mt-4 flex w-[calc(100%-2rem)] gap-2.5 border-y border-drift-line py-3.5 text-left ${FOCUS}`}
          data-testid="profile-reach"
        >
          <Stat n={stats?.posts ?? null} one="post" many="posts" />
          <Stat n={stats?.spreaders ?? null} one="pessoa espalhou seus posts" many="espalharam seus posts" />
          <Stat n={stats?.cities ?? null} one="cidade" many="cidades" />
        </button>

        <Card className="mx-3 mt-3 px-3.5 py-3">
          {weight.weight > 0 ? (
            <>
              <div className="flex items-baseline justify-between">
                <span className="text-[14px] font-semibold text-drift-text">Seu peso na rede</span>
                <b className="font-mono text-[18px] font-semibold text-drift-text" data-testid="profile-weight">
                  {fmtDec(weight.weight)}
                </b>
              </div>
              <p className="mt-1.5 text-[12px] leading-[1.5] text-drift-muted">
                antiguidade <b className="font-mono font-semibold text-drift-text">{fmtDec(weight.antiquity)}</b> de 40 ·
                engajamento <b className="font-mono font-semibold text-drift-text">{fmtDec(weight.engagement)}</b> de 60 ·
                até <b className="font-mono font-semibold text-drift-text">{weight.maxSubposts}</b>{' '}
                {weight.maxSubposts === 1 ? 'parte' : 'partes'} por post. Só você vê.
              </p>
              {!driftCountsInReach(weight) && (
                <p className="mt-1.5 text-[13px] leading-[1.5] text-drift-body">{NEW_ACCOUNT_DRIFT_NOTE}</p>
              )}
            </>
          ) : (
            <>
              {/* Peso zero (conta nova): sem "0,0" — o que a pessoa já pode fazer. */}
              <span className="text-[14px] font-semibold text-drift-text">Seu peso na rede</span>
              <p className="mt-1.5 text-[13px] leading-[1.5] text-drift-body" data-testid="profile-weight-new">
                Você já pode postar, dar Drift e conversar. Seu Drift leva o post a quem confia em você.
              </p>
              <p className="mt-1 text-[13px] leading-[1.5] text-drift-body">{NEW_ACCOUNT_DRIFT_NOTE}</p>
            </>
          )}
          <button
            type="button"
            onClick={() => open('guia', GuideCard, { initialSection: 'algos' })}
            className={`-ml-1 mt-0.5 min-h-11 rounded-lg px-1 text-[13px] font-semibold text-drift-text ${FOCUS}`}
          >
            Como é calculado ›
          </button>
        </Card>

        <div className="mx-4 mt-3">
          <Segmented<OwnTab>
            ariaLabel="conteúdo do perfil"
            value={tab}
            onChange={setTab}
            items={[
              { value: 'posts', label: 'Posts' },
              { value: 'pinned', label: 'Fixados' },
              { value: 'lists', label: 'Listas' },
            ]}
          />
        </div>

        {tab === 'posts' && <PostGrid load={() => loadAuthorPosts(pub)} empty="Você ainda não publicou." onOpenPost={onOpenPost} />}
        {tab === 'pinned' && (
          <PostGrid load={() => loadPinnedPosts()} empty="Nada fixado. No menu de um post, toque em Fixar." onOpenPost={onOpenPost} />
        )}
        {tab === 'lists' && <ListsSummary onOpen={(t) => open('lists', LocalListsSettings, { initialTab: t })} />}
      </div>
    </V31Page>
  )
}

function ListsSummary({ onOpen }: { onOpen: (tab: 'pinned' | 'muted' | 'blocked' | 'nobring') => void }) {
  const following = useFollowsStore((s) => s.following.size)
  const muted = useModLocalStore((s) => s.muted.size)
  const blocked = useModLocalStore((s) => s.blocked.size)
  return (
    <Group className="!mx-3 !mt-2.5">
      <Row icon="seguir" label="Seguindo" right={<span className="font-mono">{fmtInt(following)}</span>} />
      <Row icon="silenciar" label="Silenciados" right={<span className="font-mono">{fmtInt(muted)}</span>} onClick={() => onOpen('muted')} />
      <Row icon="fechar" label="Bloqueados" right={<span className="font-mono">{fmtInt(blocked)}</span>} onClick={() => onOpen('blocked')} />
      <Row icon="naoVia" label="Não trazem" onClick={() => onOpen('nobring')} />
    </Group>
  )
}

function PostGrid({
  load,
  empty,
  onOpenPost,
}: {
  load: () => Promise<PostTile[]>
  empty: string
  onOpenPost?: (id: string) => void
}) {
  const [tiles, setTiles] = useState<PostTile[] | null>(null)
  useEffect(() => {
    let cancelled = false
    void load()
      .then((t) => {
        if (!cancelled) setTiles(t)
      })
      .catch(() => {
        if (!cancelled) setTiles([])
      })
    return () => {
      cancelled = true
    }
    // `load` é recriada a cada render; carregar uma vez por montagem.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  if (tiles === null) return <p className="mx-4 mt-4 text-[13px] text-drift-muted">Carregando…</p>
  if (tiles.length === 0) return <p className="mx-4 mt-4 text-[13px] leading-[1.5] text-drift-muted">{empty}</p>
  return (
    <ul className="mx-4 mt-2.5 grid grid-cols-3 gap-1">
      {tiles.map((t) => (
        <li key={t.id}>
          <button
            type="button"
            onClick={onOpenPost ? () => onOpenPost(t.id) : undefined}
            disabled={!onOpenPost}
            aria-label={t.text || 'post com imagem'}
            className={`block aspect-square w-full overflow-hidden rounded-lg text-left disabled:cursor-default ${FOCUS} ${
              t.imageUrl ? 'bg-drift-surf2' : 'bg-drift-text p-2 text-drift-bg'
            }`}
          >
            {t.imageUrl ? (
              <Image src={t.imageUrl} alt="" aspect="1/1" fit="cover" className="h-full w-full" />
            ) : (
              <span className="tracking-head line-clamp-5 font-display text-[12px] font-semibold leading-[1.25]">{t.text}</span>
            )}
          </button>
        </li>
      ))}
    </ul>
  )
}

// ─── Trocar identidade (07a) ─────────────────────────────────────────

export function IdentityPickerSheet({
  current,
  onCreate,
  onClose,
}: {
  current: string
  onCreate: () => void
  onClose: () => void
}) {
  const list = useIdentitiesStore((s) => s.list)
  return (
    <SlideUpOverlay onClose={onClose} variant="bottom-sheet" dragHandleVisible ariaLabel="Trocar identidade">
      <div className="pb-6 font-sans">
        <h2 className="tracking-head px-[18px] pt-1.5 font-display text-[22px] font-bold text-drift-text">
          Trocar identidade
        </h2>
        <p className="mx-[18px] mt-1.5 text-[14px] leading-[1.45] text-drift-body">Trocar recarrega o app com o feed da outra identidade.</p>
        <Group>
          {list.map((rec) => {
            const inUse = rec.npub === current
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
          <Row icon="criar" label="Criar ou importar identidade" right="" onClick={onCreate} />
        </Group>
      </div>
    </SlideUpOverlay>
  )
}

// ─── 07b · perfil de outra pessoa ────────────────────────────────────

type OtherTab = 'posts' | 'pinned'

function OtherProfile({
  identity,
  pub,
  onClose,
  variant,
  onOpenPost,
}: {
  identity: DriftIdentity
  pub: string
  onClose: () => void
  variant: 'layer' | 'tab'
  onOpenPost?: (id: string) => void
}) {
  const metadata = useUserMetadata(pub)
  const following = useFollowsStore((s) => s.following.has(pub))
  const muted = useModLocalStore((s) => s.muted.has(pub))
  const [stats, setStats] = useState<OtherStats | null>(null)
  const [tab, setTab] = useState<OtherTab>('posts')
  const [busy, setBusy] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)

  useEffect(() => {
    let cancelled = false
    void loadOtherStats(pub, identity.npub)
      .then((s) => {
        if (!cancelled) setStats(s)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [pub, identity.npub])

  const name = profileName(metadata, pub)
  const npub = npubOf(pub)

  async function toggleFollow() {
    if (busy) return
    setBusy(true)
    try {
      if (following) await unfollow(pub)
      else await follow(pub)
    } finally {
      setBusy(false)
    }
  }

  async function toggleMute() {
    if (muted) await unmute(pub)
    else await mute(pub)
    invalidateFeed()
  }

  async function handleBlock() {
    setMoreOpen(false)
    const ok = await dialog.confirm(`Nada de ${name} aparece para você: posts, drifts e conversa. Ninguém é avisado.`, {
      title: `Bloquear ${name}?`,
      okLabel: 'Bloquear',
      dangerous: true,
    })
    if (!ok) return
    await block(pub)
    invalidateFeed()
  }

  return (
    <V31Page
      ariaLabel={`Perfil de ${name}`}
      variant={variant}
      left={variant === 'layer' ? <HeaderIconButton icon="voltar" label="Voltar" onClick={onClose} /> : undefined}
      right={<HeaderIconButton icon="mais" label="Mais opções" onClick={() => setMoreOpen((v) => !v)} />}
      testId="profile-other"
    >
      <div className="pb-6 font-sans">
        {moreOpen && (
          <Group className="!mt-0">
            <Row
              icon="copiar"
              label="Copiar chave pública"
              right=""
              onClick={() => {
                void navigator.clipboard?.writeText(npub).catch(() => {})
                setMoreOpen(false)
              }}
            />
            <Row icon="fechar" label={`Bloquear ${name}`} right="" onClick={() => void handleBlock()} />
          </Group>
        )}
        <div className="flex items-center gap-3.5 px-4 pt-1.5">
          <ProfileAvatar metadata={metadata} pub={pub} size={64} />
          <div className="min-w-0 flex-1">
            <div className="tracking-head truncate font-display text-[22px] font-bold text-drift-text" data-testid="profile-name">
              {name}
            </div>
            <div className="mt-0.5 truncate text-[13px] font-medium text-drift-muted">
              <span className="font-mono">{shortNpub(npub)}</span>
              {stats?.city ? ` · ${stats.city}` : ''}
            </div>
          </div>
        </div>

        {metadata?.about && <p className="mx-4 mt-3 text-[14px] leading-[1.45] text-drift-body">{metadata.about}</p>}

        <div className="mx-4 mt-3 flex gap-2">
          <Btn kind={following ? 'line' : 'ink'} className="min-h-11 flex-1" onClick={() => void toggleFollow()} disabled={busy}>
            {following ? 'Seguindo' : 'Seguir'}
          </Btn>
          <Btn kind="line" className="min-h-11 flex-1" onClick={() => void toggleMute()}>
            {muted ? 'Silenciado' : 'Silenciar'}
          </Btn>
        </div>

        <div className="mx-4 mt-4 flex gap-2.5 border-y border-drift-line py-3.5" data-testid="profile-reach">
          <Stat n={stats?.posts ?? null} one="post" many="posts" />
          <Stat n={stats?.reached ?? null} one="post chegou a você" many="posts chegaram a você" />
          <Stat n={stats?.spreadMine ?? null} one="post seu que espalhou" many="seus posts que espalhou" />
        </div>

        <div className="mx-4 mt-3">
          <Segmented<OtherTab>
            ariaLabel="conteúdo do perfil"
            value={tab}
            onChange={setTab}
            items={[
              { value: 'posts', label: 'Posts' },
              { value: 'pinned', label: 'Fixados' },
            ]}
          />
        </div>
        {tab === 'posts' ? (
          <PostList key="posts" load={() => loadAuthorPosts(pub)} empty="Nenhum post desta pessoa chegou aqui ainda." onOpenPost={onOpenPost} />
        ) : (
          <PostList key="pinned" load={() => loadPinnedPosts(pub)} empty="Você não fixou nenhum post desta pessoa." onOpenPost={onOpenPost} />
        )}
        {muted && (
          <Callout className="mx-4 mt-3">Silenciado: os posts somem só para você. Os drifts continuam contando.</Callout>
        )}
      </div>
    </V31Page>
  )
}

function PostList({
  load,
  empty,
  onOpenPost,
}: {
  load: () => Promise<PostTile[]>
  empty: string
  onOpenPost?: (id: string) => void
}) {
  const [tiles, setTiles] = useState<PostTile[] | null>(null)
  useEffect(() => {
    let cancelled = false
    void load()
      .then((t) => {
        if (!cancelled) setTiles(t)
      })
      .catch(() => {
        if (!cancelled) setTiles([])
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  if (tiles === null) return <p className="mx-4 mt-4 text-[13px] text-drift-muted">Carregando…</p>
  if (tiles.length === 0) return <p className="mx-4 mt-4 text-[13px] leading-[1.5] text-drift-muted">{empty}</p>
  return (
    <ul className="mx-4 mt-2.5 space-y-2">
      {tiles.map((t) => (
        <li key={t.id}>
          <Card className="p-3.5">
            <button
              type="button"
              onClick={onOpenPost ? () => onOpenPost(t.id) : undefined}
              disabled={!onOpenPost}
              className={`block w-full text-left disabled:cursor-default ${FOCUS}`}
            >
              {t.imageUrl && (
                <Image src={t.imageUrl} alt="" aspect="16/9" fit="cover" className="mb-2.5 w-full overflow-hidden rounded-lg" />
              )}
              {t.text && (
                <span className="tracking-head block font-display text-[17px] font-semibold leading-[1.25] text-drift-text">
                  {t.text}
                </span>
              )}
              <span className="mt-2.5 inline-flex min-h-9 items-center gap-1.5 rounded-full bg-drift-surf2 pl-2 pr-3 text-[13px] font-medium text-drift-text">
                <DriftSymbol size={16} />
                <span>
                  <b className="font-mono font-semibold">{fmtInt(t.spreads)}</b> {plural(t.spreads, 'espalhou', 'espalharam')} ·{' '}
                  <b className="font-mono font-semibold">{fmtInt(t.cities)}</b> {plural(t.cities, 'cidade', 'cidades')}
                </span>
              </span>
            </button>
          </Card>
        </li>
      ))}
    </ul>
  )
}
