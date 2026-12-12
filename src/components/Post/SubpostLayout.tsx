/**
 * SubpostLayout — V4 three-layout system + V8 full card content.
 *
 * V4 introduziu layout enum (portrait/landscape/text). V8 expandiu o
 * contrato: SubpostLayout agora renderiza o CARD COMPLETO (não só a
 * mídia) — incluindo tag row, título Syne, body italic, meta stats,
 * dots indicator. Razão: cada layout posiciona estes blocos de forma
 * radicalmente diferente (mockup v0.7), e renderizar de fora obrigaria
 * positioning hacks. Camada V4 "pure de subpost" virou "pure de
 * (subpost, post, idx, total)" — ainda determinística (§7).
 *
 * 3 templates (CSS reference: drift.html mockup linhas 65-105):
 *
 *   portrait — flex column. Media flex:1 top. Dots middle (border
 *     top/bottom). Text block bottom (tag/title/body/meta).
 *
 *   landscape — display block. Media absolute fill com gradient bottom.
 *     Dots absolute z-3 acima do text. Text block absolute bottom
 *     transparent (sobre o gradient).
 *
 *   text — flex column. Sem media. Dots top (border-bottom). Text block
 *     flex:1 centered. Decorative letter Syne 800 100px absolute
 *     bottom-right (aria-hidden).
 *
 * Switch exhaustive (assertNever) — adicionar layout novo a
 * LAYOUT_VALUES sem case quebra a build.
 *
 * HEURISTIC title/body split: subpost.text não tem campo title
 * separado. Synthesis determinística (§7):
 *   - text vazio          → title='', body='' (subpost só com imagem
 *                           não mostra label "(sem texto)" — UX preserva
 *                           card limpo, deixa só a imagem falar)
 *   - text 1 linha curta  → title=text, body=''
 *   - text com '\n'       → title=primeira linha, body=resto
 *   - text long sem \n    → title=primeira frase (split '. '),
 *                           body=resto. Se não tem '. ', title='',
 *                           body=text inteiro.
 *
 * TAG synthesis: post.category · lugar (de lat/lng, `useCardPlace`) ||
 * post.contentWarning || "Deriva".
 * Sempre uppercase + tracking 2.5px (mockup .c-tag).
 */

import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Subpost, Post, LayoutKind } from '../../types/drift'
import { DEFAULT_LAYOUT } from '../../types/drift'
import { Image } from '../UI/Image'
import { imageShapeFromDim, imageShapeFromSize, parseDim, type ImageShape } from '../../lib/layout-inference'
import { ReachPill } from './ReachPill'
import { AuthorChip } from '../UI/AuthorChip'
import { ContagionViaChip } from './ContagionViaChip'
import { contentWarningLabel } from '../Create/ContentWarningChips'
import { cachedCardPlace, loadCardPlace, validPoint } from '../../lib/card-place'
import { appElapsed } from '../../config/time-scale'

export interface SubpostLayoutProps {
  subpost: Subpost
  post: Post
  /** 0-indexed position in subposts array. Pra dots indicator. */
  subpostIdx: number
  /** Total de subposts. DotsIndicator retorna null se ≤1. */
  subpostsTotal: number
}

export function SubpostLayout({
  subpost,
  post,
  subpostIdx,
  subpostsTotal,
}: SubpostLayoutProps): ReactNode {
  const layout: LayoutKind = subpost.layout ?? DEFAULT_LAYOUT
  const props = { subpost, post, subpostIdx, subpostsTotal }

  switch (layout) {
    case 'portrait':
    case 'landscape':
      // Rodada 2 (D1): com foto, quem decide a forma é a própria foto
      // (dim do NIP-94 → tamanho natural → subpost.layout). Sem foto,
      // texto.
      return hasPhoto(subpost) ? <PhotoLayout {...props} /> : <TextLayout {...props} />
    case 'text':
      return <TextLayout {...props} />
    default:
      return assertNever(layout)
  }
}

function hasPhoto(subpost: Subpost): boolean {
  return (subpost.type === 'image' || subpost.type === 'text+image') && !!subpost.imageUrl
}

function assertNever(x: never): never {
  throw new Error(`SubpostLayout: layout não tratado (${String(x)})`)
}

// ─── Pure helpers (testáveis) ────────────────────────────────────────

/**
 * Synthesize tag row do post. Determinístico.
 * Ex.: "Notícias · Bahia" (categoria + lugar), "⚠ Sensível" (contentWarning,
 *      rótulo em português), "Deriva" (fallback).
 *
 * `place`: lugar resolvido de lat/lng (`useCardPlace`). O app grava `city`
 * vazia na tag `location`; `post.location.city` só vale para evento de
 * outro cliente que mande o nome, e só quando não há lugar resolvido.
 */
export function synthesizeTag(post: Post, place?: string | null): string {
  // v3.1: "Notícias · Recife" — sem caixa alta, primeira letra maiúscula.
  const cap = (t: string) => (t ? t.charAt(0).toLocaleUpperCase('pt-BR') + t.slice(1) : t)
  const parts: string[] = []
  if (post.category) parts.push(cap(post.category))
  const where = place?.trim() || post.location?.city?.trim()
  if (where) parts.push(cap(where))
  if (parts.length === 0 && post.contentWarning) {
    return `⚠ ${cap(contentWarningLabel(String(post.contentWarning)))}`
  }
  if (parts.length === 0) return 'Deriva'
  return parts.join(' · ')
}

/**
 * Lugar do card a partir de lat/lng (B4). O gazetteer entra por import
 * dinâmico (card-place.ts) para não pesar no chunk de entrada; até
 * resolver (ou sem local), devolve null e a tag fica "Deriva".
 */
export function useCardPlace(location: Post['location']): string | null {
  const lat = location?.lat
  const lng = location?.lng
  const point = validPoint({ lat, lng }) ? { lat: lat as number, lng: lng as number } : null
  const [place, setPlace] = useState<string | null>(() => (point ? cachedCardPlace(point) ?? null : null))
  useEffect(() => {
    if (lat === undefined || lng === undefined || !validPoint({ lat, lng })) {
      setPlace(null)
      return
    }
    const hit = cachedCardPlace({ lat, lng })
    if (hit !== undefined) {
      setPlace(hit)
      return
    }
    // Ponto novo ainda sem nome: nada do post anterior fica na tag.
    setPlace(null)
    let alive = true
    loadCardPlace({ lat, lng })
      .then((p) => alive && setPlace(p))
      .catch(() => alive && setPlace(null))
    return () => {
      alive = false
    }
  }, [lat, lng])
  return place
}

/**
 * Synthesize title/body do subpost.text. Determinístico.
 * Heurística: \n divide; senão primeiro `. ` divide; senão tudo é body.
 */
export function splitTitleBody(text: string | null): {
  title: string
  body: string
} {
  // Subpost sem texto (só imagem, p.ex.) — retorna empty pra que
  // SubpostLayout não renderize título placeholder. User feedback
  // 2026-05-08: "Quando tiver imagem mas não houver texto, nao deve
  // aparecer essa label (sem texto)".
  if (!text || !text.trim()) return { title: '', body: '' }
  const trimmed = text.trim()

  // 1. Newline divide?
  const nl = trimmed.indexOf('\n')
  if (nl > 0) {
    return {
      title: trimmed.slice(0, nl).trim(),
      body: trimmed.slice(nl + 1).trim(),
    }
  }

  // 2. Curto e sem newline → tudo é title
  if (trimmed.length <= 60) {
    return { title: trimmed, body: '' }
  }

  // 3. Longo e sem newline → split na primeira sentença
  const dot = trimmed.indexOf('. ')
  if (dot > 0 && dot < 80) {
    return {
      title: trimmed.slice(0, dot + 1).trim(),
      body: trimmed.slice(dot + 2).trim(),
    }
  }

  // 4. Sem split natural — tudo vai no body
  return { title: '', body: trimmed }
}

/**
 * Format meta stats numéricos. 22100 → "22.1K".
 */
export function formatStat(n: number): string {
  if (n < 1000) return String(n)
  if (n < 1_000_000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K`
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
}

/**
 * Format "tempo atrás" no formato compacto do mockup ("6H", "3D", "12MIN").
 * Determinístico — recebe `now` em segundos opcionalmente pra testes.
 */
export function timeAgoCompact(unixSeconds: number, now = Math.floor(Date.now() / 1000)): string {
  // Idade exibida em tempo do APP (= real com escala 1; config/time-scale.ts).
  const diff = appElapsed(now - unixSeconds)
  // v3.1: "há 6 h", "há 2 d" — minúsculas, com espaço.
  if (diff < 60) return `${Math.max(0, diff)} s`
  if (diff < 3600) return `${Math.floor(diff / 60)} min`
  if (diff < 86400) return `${Math.floor(diff / 3600)} h`
  return `${Math.floor(diff / 86400)} d`
}

// ─── Card pieces (compartilhadas pelos 3 layouts) ────────────────────

function CardText({
  post,
  subpost,
  variant,
  expanded = false,
  onToggleExpanded,
}: {
  post: Post
  subpost: Subpost
  /**
   * 'inset' = bg surface + padding 14/17/18 (portrait/text default).
   * 'overlay' = bg transparent (landscape, sobre gradient).
   * 'centered' = padding 28/22/28, body sem clamp (text layout / expanded).
   */
  variant: 'inset' | 'overlay' | 'centered'
  /**
   * V9.7 (user pedido 2026-05-09): quando true, body renderiza sem
   * clamp e o botão vira "ver menos". Layouts Portrait/Landscape
   * escondem a imagem nesse modo e setam variant='centered'. Default
   * false (estado original do card).
   */
  expanded?: boolean
  /** Toggle handler — only fired pelos botões "ver mais"/"ver menos". */
  onToggleExpanded?: () => void
}) {
  const place = useCardPlace(post.location)
  const tag = synthesizeTag(post, place)
  const { title, body } = splitTitleBody(subpost.text)
  // V9.4 — detecta overflow do body com clamp pra mostrar "ver mais".
  // V9.8 (2026-05-15, Lighthouse forced-reflow audit): movido de
  // useLayoutEffect → useEffect + rAF. Razão: feed com N posts × M
  // subposts disparava N*M reads sync de scrollHeight/clientHeight na
  // commit phase, forçando style+layout flush e gerando warning de
  // forced-reflow no Lighthouse. Agora a medida roda post-paint,
  // batchada num único rAF que o browser resolve em uma layout pass.
  // Custo: 1 frame (~16ms) entre paint inicial (texto clampado com
  // "..." nativo do CSS) e aparição do botão "ver mais". Flicker
  // imperceptível — o conteúdo do card já está correto, só o toggle
  // aparece um frame depois. Re-checa quando body/variant/expanded
  // mudam. User pedido 2026-05-09: "alguns textos grande estão com
  // '...' no final, deveria ter '...ver mais' como ação que abre card
  // com texto completo".
  const bodyRef = useRef<HTMLParagraphElement>(null)
  const [bodyOverflows, setBodyOverflows] = useState(false)
  useEffect(() => {
    // Quando expanded, body não tem clamp → não medimos overflow
    // (sempre cabe). Forçar true libera renderização do "ver menos"
    // mesmo se o texto antes overflowava. Sync update OK aqui: nenhum
    // read DOM antes, só write de state.
    if (expanded) {
      setBodyOverflows(true)
      return
    }
    let cancelled = false
    const rafId = requestAnimationFrame(() => {
      if (cancelled) return
      const el = bodyRef.current
      if (!el) {
        setBodyOverflows(false)
        return
      }
      setBodyOverflows(el.scrollHeight > el.clientHeight + 1)
    })
    return () => {
      cancelled = true
      cancelAnimationFrame(rafId)
    }
  }, [body, variant, expanded])
  const age = timeAgoCompact(post.createdAt)

  const wrapperBg = variant === 'overlay' ? '' : 'bg-drift-surface'
  // pb maior pra inset (Portrait): user feedback 2026-05-07 — depois
  // que removemos o p-4 do wrapper externo do card no PostViewer, o
  // pb-[18px] anterior deixava o meta line "colado" no fim do card
  // (faltavam 16px que vinham do p-4). Bumpa pra pb-7 (28px) só no
  // inset; overlay (Landscape) e centered (Text) ficam intocados.
  // Padding tokens vêm do design-system mockup v0.7 (definidos em
  // tailwind.config.js + CSS vars em index.css). 'inset' Portrait
  // dispensa pt — texto fica abaixo da imagem que já tem padding
  // visual via gradient ou bg.
  const padding =
    variant === 'centered'
      ? 'px-card-x-wide py-7'
      : variant === 'overlay'
      ? // recuo à direita (~58 px) para o trilho Drift/Sink/Conversa
        'pl-card-x pr-[58px] pt-3.5 pb-card'
      : 'px-card-x pb-7'

  // Layout 'text' (variant='centered') flex flex-col justify-center
  // pra texto subir do meio. Outros: bloco normal.
  const flex = variant === 'centered' ? 'flex flex-1 flex-col justify-center' : ''

  // Body line-clamp:
  // - inset/overlay: clamp-3 (cards menores no feed)
  // - centered: NO CLAMP — com TEXT_MAX_CHARS=250 unified (user feedback
  //   2026-05-08), body cabe naturalmente em viewport mobile sem truncar.
  //   Defesa real é o limite na origem (Compose + Reply). splitTitleBody
  //   geralmente quebra em "." → title curto (1-10 chars) + body resto;
  //   no pior caso (sem split natural), title='' e body inteiro renderiza
  //   em fluid-xs italic — fit confortável.
  const bodyClamp = variant === 'centered' ? '' : 'line-clamp-3'
  // Title size:
  // - centered: text-fluid-display (clamp 13-16px) — text-3xl static (30px)
  //   estourava em mobile narrow. Display 16px max preserva hierarquia
  //   visual sem romper grid. Pra titles legítimos curtos (1-2 sentenças
  //   pré-period split), display é generoso o suficiente.
  // - outros: text-xl (mantém)
  const titleSize = variant === 'centered' ? 'text-[30px]' : 'text-[24px]'
  const titleClamp = ''

  // User feedback 2026-05-17: texto sobre imagem ainda perde contraste
  // em fotos super claras (gradient ajuda mas não basta). Aplica
  // text-shadow halo+offset SÓ na variant 'overlay' (Landscape com
  // gradient sobre foto). 'inset' e 'centered' têm bg sólido drift-
  // surface → shadow ali polui sem ganho. Classes em index.css
  // @layer utilities. Tunável (alpha+blur) sem tocar markup.
  const overImage = variant === 'overlay'
  const titleShadow = overImage ? 'text-on-image-title' : ''
  const bodyShadow = overImage ? 'text-on-image-body' : ''
  const metaShadow = overImage ? 'text-on-image-meta' : ''

  return (
    <div className={`relative ${wrapperBg} ${padding} ${flex}`}>
      <div className={`mb-2 text-[13px] font-semibold ${overImage ? 'text-white/90' : 'text-drift-muted'} ${metaShadow}`}>
        {tag}
      </div>
      {/* Lily Sprint N+2 P2.11 — author header sutil. Aparece SÓ no
          primeiro subpost (subpostIdx 0 via prop drilling não disponível
          aqui — usamos heurística: se post.authorAvatar OU authorAlias
          presentes E variant é overlay/inset/centered, renderiza). Fallback
          identicon + `anon…<last6>` (mesma convenção ProfileModal). */}
      {/* Aba Contágio: quem trouxe o post, acima do autor — no fluxo do
          texto, sem cobrir imagem nem a linha de números. */}
      {post.arrivedVia && post.arrivedVia.length > 0 && <ContagionViaChip vias={post.arrivedVia} />}
      <div className="mb-2">
        <AuthorChip
          authorPub={post.authorPub}
          alias={post.authorAlias}
          picture={post.authorAvatar}
          size="sm"
          overlay={variant === 'overlay'}
          when={`há ${age}`}
        />
      </div>
      {title && (
        <h2
          className={`tracking-head mb-2 font-display font-bold leading-[1.12] ${overImage ? 'text-white' : 'text-drift-text'} ${titleSize} ${titleClamp} ${titleShadow}`}
        >
          {title}
        </h2>
      )}
      {body && (
        <p
          ref={bodyRef}
          className={`mb-2 text-[15px] leading-[1.45] ${overImage ? 'text-white/85' : 'text-drift-body'} ${bodyClamp} ${bodyShadow}`}
        >
          {body}
        </p>
      )}
      {body && bodyOverflows && onToggleExpanded && (
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault()
            e.stopPropagation()
            onToggleExpanded()
          }}
          // pointer-events-auto: em Portrait/Landscape o CardText vive
          // dentro de um overlay com pointer-events-none (libera tap da
          // imagem). Sem este override o botão herda none → não clica.
          // User report 2026-05-09. touch-action:none delega gestos
          // pro SwipeHandler pai (não bloqueia swipe nav).
          className={`pointer-events-auto mb-2 inline-flex min-h-11 items-center self-start rounded text-[14px] font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text ${overImage ? 'text-white' : 'text-drift-text'}`}
          style={{ touchAction: 'none' }}
          // V10.6 — opt-out de long-press (tap explícito pra expandir
          // texto não deve virar moderação).
          data-no-longpress="true"
          aria-label={expanded ? 'recolher texto' : 'expandir texto'}
        >
          {expanded ? 'ver menos' : 'ver mais'}
        </button>
      )}
      {/* Round 4 Fase B (F-11 friction fix): meta line com ícones em vez
          de labels jargão. Antes: "DRIFT 22.1K · SUBS 3 · HÁ 6H" — três
          abreviações em três idiomas conceituais (verbo PT/EN, plural EN,
          advérbio PT). Agora: símbolos universais + número.
          Tooltips preservam significado pra screen readers. */}
      {/* v3.1: o alcance vira a pílula "N espalharam · M cidades ›",
          que abre o caminho do post. Nenhum número de sink. */}
      <div className="mt-1">
        <ReachPill postId={post.id} spreads={post.spreads} overImage={overImage} />
      </div>
    </div>
  )
}

// ─── Templates ───────────────────────────────────────────────────────

/**
 * Rodada 2 (D1): escolhe retrato × larga. Ordem: `dim` do NIP-94 →
 * tamanho natural medido no carregamento → `subpost.layout` do autor.
 */
function PhotoLayout(props: SubpostLayoutProps) {
  const { subpost } = props
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null)
  // Troca de foto (carrossel reaproveita o componente): mede de novo.
  useEffect(() => setNatural(null), [subpost.imageUrl])
  const fromDim = imageShapeFromDim(subpost.meta?.dim)
  const fromNatural = natural ? imageShapeFromSize(natural.w, natural.h) : null
  const shape: ImageShape =
    fromDim ?? fromNatural ?? (subpost.layout === 'portrait' ? 'portrait' : 'wide')
  const ratio = parseDim(subpost.meta?.dim) ?? (natural ? [natural.w, natural.h] as [number, number] : null)
  const onNaturalSize = fromDim
    ? undefined
    : (w: number, h: number) => setNatural((n) => (n && n.w === w && n.h === h ? n : { w, h }))
  return shape === 'portrait' ? (
    <PortraitLayout {...props} onNaturalSize={onNaturalSize} />
  ) : (
    <WideLayout {...props} ratio={ratio} onNaturalSize={onNaturalSize} />
  )
}

/** Texto expandido ("ver mais"): some a foto, o texto centraliza. */
function ExpandedText({ post, subpost, onCollapse }: { post: Post; subpost: Subpost; onCollapse: () => void }) {
  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-drift-surface">
      <CardText post={post} subpost={subpost} variant="centered" expanded onToggleExpanded={onCollapse} />
    </div>
  )
}

/** Degradê só na base, para o texto (D1). */
const PORTRAIT_GRADIENT =
  'linear-gradient(180deg, transparent 45%, rgba(0,0,0,.38) 64%, rgba(0,0,0,.8) 100%)'

/**
 * Retrato: a foto cobre o card inteiro (cover, centro), no corte que o
 * autor escolheu. Degradê só na base; texto por cima dele.
 */
function PortraitLayout({
  subpost,
  post,
  onNaturalSize,
}: SubpostLayoutProps & { onNaturalSize?: ((w: number, h: number) => void) | undefined }) {
  const [expanded, setExpanded] = useState(false)
  if (expanded) return <ExpandedText post={post} subpost={subpost} onCollapse={() => setExpanded(false)} />
  return (
    <div className="relative h-full w-full overflow-hidden bg-black" data-shape="portrait">
      <div className="absolute inset-0 overflow-hidden">
        <Image
          src={subpost.imageUrl!}
          meta={subpost.meta}
          alt={subpost.meta?.alt ?? ''}
          fit="cover"
          position="center"
          className="block h-full w-full"
          aspect="auto"
          lightbox
          {...(onNaturalSize ? { onNaturalSize } : {})}
        />
      </div>
      {/* Camada de cima puramente visual: pointer-events-none deixa o toque
          chegar na foto (toque duplo abre a foto). Botões do texto
          (autor, alcance, ver mais) reabilitam o ponteiro. */}
      <div className="pointer-events-none absolute inset-0 z-[2]" style={{ background: PORTRAIT_GRADIENT }}>
        <div className="absolute inset-x-0 bottom-0">
          <CardText post={post} subpost={subpost} variant="overlay" onToggleExpanded={() => setExpanded(true)} />
        </div>
      </div>
    </div>
  )
}

/** Proporção da caixa da foto larga antes de saber o tamanho real. */
const WIDE_FALLBACK_RATIO: [number, number] = [4, 3]

/**
 * Foto larga (paisagem, quadrada, panorama): encosta no topo, inteira
 * (contain), na proporção do arquivo. Abaixo, a área do texto. Atrás do
 * card, a própria foto em miniatura de 16 px esticada, com véu escuro —
 * sem filtro.
 */
function WideLayout({
  subpost,
  post,
  ratio,
  onNaturalSize,
}: SubpostLayoutProps & {
  ratio: [number, number] | null
  onNaturalSize?: ((w: number, h: number) => void) | undefined
}) {
  const [expanded, setExpanded] = useState(false)
  if (expanded) return <ExpandedText post={post} subpost={subpost} onCollapse={() => setExpanded(false)} />
  const [w, h] = ratio ?? WIDE_FALLBACK_RATIO
  return (
    <div className="relative h-full w-full overflow-hidden bg-black" data-shape="wide">
      <Image src={subpost.imageUrl!} backdrop className="absolute inset-0 h-full w-full" />
      <div
        aria-hidden="true"
        data-testid="photo-veil"
        className="pointer-events-none absolute inset-0"
        style={{ background: 'rgba(0,0,0,.55)' }}
      />
      {/* Recuo = o quanto a faixa de status cobre o topo do card (0 sem
          faixa, e fora do feed). Ver Feed/FeedCardFrame.tsx. */}
      <div className="relative z-[1] flex h-full w-full flex-col" style={{ paddingTop: 'var(--status-band-inset, 0px)' }}>
        <div
          data-testid="wide-photo"
          className="relative w-full shrink-0 overflow-hidden"
          // Faixa de status apareceu/sumiu com a foto na tela: ela desliza
          // até o recuo novo só com transform (FLIP em FeedCardFrame). O
          // texto abaixo não recebe transform.
          style={{
            aspectRatio: `${w} / ${h}`,
            maxHeight: '72%',
            transform: 'translateY(var(--status-band-slide, 0px))',
            transition: 'var(--status-band-slide-transition, none)',
          }}
        >
          <Image
            src={subpost.imageUrl!}
            meta={subpost.meta}
            alt={subpost.meta?.alt ?? ''}
            fit="contain"
            position="top"
            className="block h-full w-full !bg-transparent"
            aspect="auto"
            lightbox
            {...(onNaturalSize ? { onNaturalSize } : {})}
          />
        </div>
        <div className="pointer-events-none flex min-h-0 flex-1 flex-col justify-end">
          <CardText post={post} subpost={subpost} variant="overlay" onToggleExpanded={() => setExpanded(true)} />
        </div>
      </div>
    </div>
  )
}

function TextLayout({ subpost, post }: SubpostLayoutProps) {

  return (
    <div className="flex h-full w-full flex-col bg-drift-surface">
      {/* V9.2: CardDots saiu daqui pro SubpostCarousel (top bar). */}

      {/* Text flex:1 centered. */}
      <div className="relative flex flex-1 flex-col justify-center overflow-hidden">
        <CardText post={post} subpost={subpost} variant="centered" />

        {/* v3.1 (01b): sem letra decorativa — o trilho de ações ocupa a
            borda direita do card. */}
      </div>
    </div>
  )
}
