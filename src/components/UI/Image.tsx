/**
 * Image — `<img>` com skeleton enquanto carrega + fallback visual em
 * erro. Usado em Feed (preview) e PostViewer (fullscreen).
 *
 * Por que existe: nostr.build serve via CDN mas com ocasionais latências
 * altas. Sem skeleton, layout pula quando a imagem chega — UX ruim em
 * mobile com conexão instável. Com skeleton, o espaço é reservado e o
 * conteúdo desliza suavemente.
 *
 * **Track B.2** — quando `meta` é passado, a imagem é resolvida via
 * `blobs.fetchBlobUrl(meta)`: tenta Helia local → HTTP url → IPFS
 * gateway, com hash verify obrigatório se `meta.hash` está presente.
 * Sem `meta`, cai pro `src` direto (compat retro com posts pré-RFC).
 *
 * O fetch via blobs é **lazy + assíncrono** — primeiro pinta o skeleton,
 * depois resolve `<img src>` quando a Promise volta. Render path crítico
 * fica leve (sem importar Helia até hover/scroll-into-view).
 */

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
// `m` é o primitive leve do framer-motion (LazyMotion). Features via main.tsx.
import { m, AnimatePresence, useReducedMotion } from 'framer-motion'
import type { BlobMeta } from '../../lib/nip94'
import {
  lightboxBackdropVariants,
  lightboxImageVariants,
} from '../../lib/motion-variants'

export interface ImageProps {
  /** Fallback URL quando `meta` é ausente ou fetch via blobs falha. */
  src: string
  /** Track B.2 — metadado NIP-94. Se presente, usa fetch verificado. */
  meta?: BlobMeta
  alt?: string
  className?: string
  /** Aspect ratio CSS pra reservar espaço enquanto carrega. Ex: '16/9', '1/1'. Default: 'auto'. */
  aspect?: string
  /** Modo de ajuste — `contain` (default — preserva integralidade) ou `cover`. */
  fit?: 'contain' | 'cover'
  /**
   * Alinhamento do conteúdo da imagem dentro do `<img>`. CSS
   * `object-position`. Default 'center' (centro). Use `'top'` em
   * Portrait pra evitar letterbox no topo (faces costumam ficar no
   * topo de retratos — alinhar top mantém o sujeito visível, sobra
   * cai embaixo).
   */
  position?: 'center' | 'top' | 'bottom'
  /**
   * Quando true, o `<img>` renderiza em tamanho natural (`width:auto;
   * height:auto`) em vez de `h-full w-full`. `object-fit` e
   * `object-position` viram inertes nesse modo (não há scaling). Use
   * em Landscape onde queremos a imagem servida tal qual o autor
   * subiu, com overflow no container cortando o que extrapola — user
   * feedback 2026-05-07: "estilo mínimo correto pra paisagem".
   */
  natural?: boolean
  draggable?: boolean
  /**
   * Quando true, tap/click abre lightbox fullscreen com imagem limpa
   * (sobre backdrop preto, click-out / ESC fecha). User feedback
   * 2026-05-08: "deve haver um jeito de abrir e fechar a imagem em
   * primeiro plano". Use em PostViewer/CommentCard onde imagem é
   * conteúdo (não só decorativa).
   */
  lightbox?: boolean
  /**
   * Rodada 2 (D1): avisa o tamanho natural da imagem ao carregar. O card
   * usa isso para decidir retrato × larga quando o post não traz `dim`.
   */
  onNaturalSize?: (w: number, h: number) => void
  /**
   * Rodada 2 (D1): modo fundo. Desenha a própria foto em miniatura de
   * 16 px esticada (cover), aria-hidden, sem lightbox. O desfoque vem da
   * ampliação da miniatura — nenhum CSS filter/blur. Se o canvas não puder
   * ler a imagem (origem sem CORS), cai numa segunda <img> em cover,
   * ampliada e meio transparente sobre preto.
   */
  backdrop?: boolean
  onLoad?: () => void
  onError?: () => void
}

/** `blob:` e `data:` já são os bytes: desenha direto, sem fetchBlobUrl. */
export function isDirectSrc(src: string): boolean {
  return /^(blob:|data:)/i.test(src)
}

export function Image({
  src,
  meta,
  alt = '',
  className = '',
  aspect = 'auto',
  fit = 'contain',
  position = 'center',
  natural = false,
  draggable = false,
  lightbox = false,
  onNaturalSize,
  backdrop = false,
  onLoad,
  onError,
}: ImageProps) {
  if (backdrop) return <BackdropImage src={src} className={className} />
  return (
    <PhotoImage
      src={src}
      {...(meta ? { meta } : {})}
      alt={alt}
      className={className}
      aspect={aspect}
      fit={fit}
      position={position}
      natural={natural}
      draggable={draggable}
      lightbox={lightbox}
      {...(onNaturalSize ? { onNaturalSize } : {})}
      {...(onLoad ? { onLoad } : {})}
      {...(onError ? { onError } : {})}
    />
  )
}

function PhotoImage({
  src,
  meta,
  alt = '',
  className = '',
  aspect = 'auto',
  fit = 'contain',
  position = 'center',
  natural = false,
  draggable = false,
  lightbox = false,
  onNaturalSize,
  onLoad,
  onError,
}: Omit<ImageProps, 'backdrop'>) {
  const [state, setState] = useState<'loading' | 'loaded' | 'error'>('loading')
  const [lightboxOpen, setLightboxOpen] = useState(false)
  // User pedido 2026-05-09 (v9.3): voltar pra double-click. Razões:
  // - Single-click conflitava com swipe quando user tinha intenção de
  //   navegar mas o toque era curto demais.
  // - Padrão Instagram/Twitter: tap navega/like, doubleclick zoom.
  // Implementação: counter via onClick (2 cliques < 400ms / < 40px de
  // distância). Mobile-friendly — onClick em touch fires depois do
  // browser classificar como tap (Framer drag detect já filtra swipes).
  // touch-action:none no wrapper garante que tap fires no JS.
  const lastTapRef = useRef<{ t: number; x: number; y: number } | null>(null)
  const DOUBLE_TAP_MS = 400
  const DOUBLE_TAP_SLOP_PX = 40
  // Track B.2 — quando meta está presente e tem cid|hash, tenta resolver
  // via blobs.fetchBlobUrl (Helia + verify). Senão, usa src direto.
  const [resolvedSrc, setResolvedSrc] = useState<string>(src)

  // Stable refs pra useEffect deps — meta é object, recriado a cada
  // refresh do feed (rowToPost sempre cria novo subpost). Sem isso,
  // useEffect re-roda a cada render → fetchBlobUrl loop.
  // User diagnóstico 2026-05-08 confirmou: re-fetch infinito vinha
  // daqui. Comparar por `meta.cid`/`meta.hash` resolve — referência
  // do object pode mudar mas chaves estáveis não.
  const metaCid = meta?.cid
  const metaHash = meta?.hash

  useEffect(() => {
    // Sem meta com cid/hash — usa src direto (legacy ou só url).
    // Rodada 2: blob:/data: (prévia do compositor, fotos do dev-seed) já
    // são os bytes — desenha direto mesmo que a meta traga hash/cid.
    if ((!metaCid && !metaHash) || isDirectSrc(src)) {
      setResolvedSrc(src)
      return
    }

    // Reconstrói meta minimal a partir das chaves estáveis pra
    // passar a fetchBlobUrl. Mime/size/dim viriam do object original
    // mas só cid/hash são necessárias pro fetch (mime usado na
    // construção do Blob, default ok).
    const stableMeta = { cid: metaCid, hash: metaHash, mime: meta?.mime }
    let canceled = false
    const ctrl = new AbortController()

    void (async () => {
      try {
        const { fetchBlobUrl } = await import('../../lib/blobs')
        const url = await fetchBlobUrl(stableMeta, { signal: ctrl.signal })
        if (!canceled) setResolvedSrc(url)
      } catch (err) {
        // Falha total (incluindo hash mismatch em todas as rotas) — cai
        // pro src original. Hash verify ainda protegeu contra conteúdo
        // trocado: o `<img>` carregaria do mesmo url, sem garantia, mas
        // pelo menos o user vê algo. Em contexto de censura, o user
        // pode ter desligado IPFS — preserva UX.
        //
        // Audit 2026-05-20: cause 'no-source' (meta sem url nem cid)
        // não é bug — é o caso normal de post antigo sem NIP-94 meta
        // OU imagem direta sem metadata. Log debug em vez de warn pra
        // não poluir console em produção. Outros causes (hash-mismatch,
        // all-sources-failed) continuam warn — esses são anomalias.
        //
        // Type guard por name+cause (em vez de `instanceof BlobError`)
        // evita import top-level de lib/blobs — preserva o lazy chunk
        // split (Helia fica fora do critical path).
        const isNoSource =
          err instanceof Error &&
          err.name === 'BlobError' &&
          (err as { cause?: string }).cause === 'no-source'
        // Barney audit 2026-05-20: console.debug em prod abre observabilidade
        // adversarial via DevTools (atacante correlaciona "image sem-meta" com
        // padrão de consumo). Gate em import.meta.env.DEV mantém o sinal
        // local pra developer sem expor em produção. Outros causes (warn)
        // continuam — anomalia real precisa visibilidade pra debugging do user.
        if (isNoSource) {
          if (import.meta.env.DEV) {
            // eslint-disable-next-line no-console
            console.debug('[Image] sem NIP-94 meta, usando src direto')
          }
        } else {
          console.warn('[Image] fetch via blobs falhou, fallback pra src direto:', err)
        }
        if (!canceled) setResolvedSrc(src)
      }
    })()

    return () => {
      canceled = true
      ctrl.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, metaCid, metaHash])

  // ESC fecha lightbox quando aberta.
  useEffect(() => {
    if (!lightboxOpen) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setLightboxOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lightboxOpen])

  const isInteractive = lightbox && state === 'loaded'
  const Wrapper = isInteractive ? 'button' : 'div'
  const wrapperProps = isInteractive
    ? {
        type: 'button' as const,
        onClick: (e: React.MouseEvent) => {
          const now = performance.now()
          const last = lastTapRef.current
          if (
            last &&
            now - last.t <= DOUBLE_TAP_MS &&
            Math.abs(e.clientX - last.x) <= DOUBLE_TAP_SLOP_PX &&
            Math.abs(e.clientY - last.y) <= DOUBLE_TAP_SLOP_PX
          ) {
            lastTapRef.current = null
            e.preventDefault()
            e.stopPropagation()
            setLightboxOpen(true)
            return
          }
          lastTapRef.current = { t: now, x: e.clientX, y: e.clientY }
        },
        onKeyDown: (e: ReactKeyboardEvent) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            setLightboxOpen(true)
          }
        },
        'aria-label': alt
          ? `abrir imagem em primeiro plano: ${alt} (toque duplo)`
          : 'abrir imagem em primeiro plano (toque duplo)',
        title: 'toque duplo pra abrir',
        // V10.6 (2026-05-15) — REMOVIDO data-no-longpress. Antes: V9.17
        // explicitamente bloqueava long-press sobre imagem ("preservar
        // double-tap"). Agora: user pediu que long-press 5s funcione em
        // QUALQUER área do card (incluindo onde imagem está), porque em
        // Portrait/Landscape com imagem o button cobre o card inteiro
        // — sem long-press sobre imagem, é impossível acionar moderação.
        // Double-tap → lightbox e long-press → moderação coexistem por
        // janelas temporais disjuntas (400ms vs 5000ms). Opt-out fica
        // SÓ em buttons de tap-direto (dots, ver mais, ⋮).
        // touch-action: 'none' delega TUDO pro JS — necessário pra
        // que o Framer drag do SwipeHandler pai veja os movimentos
        // de pan iniciados sobre a imagem. Com 'manipulation' o
        // browser intercepta pan nativo, virando no-op (sem scroll
        // horizontal na página) e Framer drag morre na área da
        // imagem. User report 2026-05-09: "navegar pra direita ou
        // esquerda está bugado entre os subposts". React onClick
        // continua disparando em taps (lightbox); Framer drag agora
        // captura swipes (subpost nav + spread/bury).
        // V9.18 (user report 2026-05-14: "ao segurar exibe menu nativo
        // do browser — copiar, baixar, compartilhar"): -webkit-touch-
        // callout suprime o callout iOS; user-select none + onContextMenu
        // preventDefault suprime menu de contexto Android/desktop.
        style: {
          aspectRatio: aspect,
          touchAction: 'none',
          WebkitTouchCallout: 'none',
          WebkitUserSelect: 'none',
          userSelect: 'none',
        } as React.CSSProperties,
        onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
        className: `relative block w-full overflow-hidden bg-drift-surface/40 cursor-zoom-in focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-accent2 ${className}`,
      }
    : {
        style: { aspectRatio: aspect },
        className: `relative overflow-hidden bg-drift-surface/40 ${className}`,
      }

  return (
    <>
    <Wrapper {...wrapperProps}>
      {state === 'loading' && (
        <div className="absolute inset-0 animate-pulse bg-gradient-to-br from-drift-surface to-drift-bg" />
      )}

      {state === 'error' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 font-sans text-[11px] text-drift-muted/40">
          <span className="text-base">⊘</span>
          <span>imagem indisponível</span>
        </div>
      )}

      <img
        src={resolvedSrc}
        alt={alt}
        draggable={draggable}
        onContextMenu={(e) => e.preventDefault()}
        style={
          natural
            ? {
                // Tamanho natural — width/height auto, sem object-fit.
                // Container tem overflow-hidden; pixels que extrapolam
                // são cortados. object-position guia qual região fica
                // visível quando há overflow.
                width: 'auto',
                height: 'auto',
                objectPosition:
                  position === 'top'
                    ? 'center top'
                    : position === 'bottom'
                    ? 'center bottom'
                    : 'center center',
                WebkitTouchCallout: 'none',
                WebkitUserSelect: 'none',
                userSelect: 'none',
              }
            : {
                objectFit: fit,
                objectPosition:
                  position === 'top'
                    ? 'center top'
                    : position === 'bottom'
                    ? 'center bottom'
                    : 'center center',
                WebkitTouchCallout: 'none',
                WebkitUserSelect: 'none',
                userSelect: 'none',
              }
        }
        className={
          natural
            ? `transition-opacity duration-200 ${
                state === 'loaded' ? 'opacity-100' : 'opacity-0'
              }`
            : `h-full w-full transition-opacity duration-200 ${
                fit === 'cover' ? 'object-cover' : 'object-contain'
              } ${state === 'loaded' ? 'opacity-100' : 'opacity-0'}`
        }
        onLoad={(e) => {
          setState('loaded')
          const el = e.currentTarget
          if (onNaturalSize && el.naturalWidth > 0 && el.naturalHeight > 0) {
            onNaturalSize(el.naturalWidth, el.naturalHeight)
          }
          onLoad?.()
        }}
        onError={() => {
          setState('error')
          onError?.()
        }}
      />
    </Wrapper>

    {createPortal(
      <LightboxOverlay
        open={lightboxOpen}
        src={resolvedSrc}
        alt={alt ?? ''}
        onClose={() => setLightboxOpen(false)}
      />,
      document.body,
    )}
    </>
  )
}

// ─── Fundo em miniatura (rodada 2 · D1) ──────────────────────────────

const TINY_SIDE = 16
const TINY_CACHE_MAX = 200
/**
 * LRU simples: src → blob: URL da miniatura 16×16 (PNG), ou `null` quando
 * o canvas não pôde ler. Ao sair do cache (ou ser sobrescrito), o blob: é
 * revogado — mas só quando nenhum card montado ainda o usa.
 */
const tinyCache = new Map<string, string | null>()
/** Quantos cards montados usam cada blob: (contagem de referências). */
const tinyRefs = new Map<string, number>()
/** blob: que já saiu do cache mas ainda está em uso: revoga no último release. */
const tinyOrphans = new Set<string>()

function retainTiny(url: string): void {
  tinyRefs.set(url, (tinyRefs.get(url) ?? 0) + 1)
}

function releaseTiny(url: string): void {
  const n = (tinyRefs.get(url) ?? 0) - 1
  if (n > 0) {
    tinyRefs.set(url, n)
    return
  }
  tinyRefs.delete(url)
  if (tinyOrphans.delete(url)) URL.revokeObjectURL(url)
}

/** Tira o blob: de circulação: revoga já, ou no desmonte do último que o usa. */
function dropTiny(url: string | null | undefined): void {
  if (!url || !url.startsWith('blob:')) return
  if ((tinyRefs.get(url) ?? 0) > 0) tinyOrphans.add(url)
  else URL.revokeObjectURL(url)
}

function cacheGet(src: string): string | null | undefined {
  if (!tinyCache.has(src)) return undefined
  const v = tinyCache.get(src) ?? null
  tinyCache.delete(src)
  tinyCache.set(src, v)
  return v
}

function cacheSet(src: string, v: string | null): void {
  const prev = tinyCache.get(src)
  if (prev !== v) dropTiny(prev)
  tinyCache.delete(src)
  tinyCache.set(src, v)
  while (tinyCache.size > TINY_CACHE_MAX) {
    const oldest = tinyCache.keys().next().value
    if (oldest === undefined) break
    const url = tinyCache.get(oldest)
    tinyCache.delete(oldest)
    dropTiny(url)
  }
}

/** Tamanho atual do cache (testes). */
export function _tinyThumbCacheSize(): number {
  return tinyCache.size
}

/**
 * Miniatura 16×16 da imagem via canvas → PNG (blob: URL), com cache LRU
 * (~200). Só lê a própria foto do post já exibida — não é impressão
 * digital do aparelho.
 * `undefined` enquanto calcula; `null` se o canvas ficou "tainted" (origem
 * sem CORS) ou não existe — o chamador usa o fallback.
 */
export function useTinyThumb(src: string): string | null | undefined {
  const [thumb, setThumb] = useState<string | null | undefined>(() => cacheGet(src))
  useEffect(() => {
    // blob: que este card está usando; liberado no desmonte / troca de src.
    let held: string | null = null
    const hold = (v: string | null) => {
      if (!v || held === v) return
      retainTiny(v)
      held = v
    }
    const letGo = () => {
      if (held) releaseTiny(held)
      held = null
    }
    const hit = cacheGet(src)
    if (hit !== undefined) {
      hold(hit)
      setThumb(hit)
      return letGo
    }
    setThumb(undefined)
    if (typeof document === 'undefined') return
    let alive = true
    const probe = new window.Image()
    if (!isDirectSrc(src) && /^https?:/i.test(src)) {
      try {
        if (new URL(src, window.location.href).origin !== window.location.origin) {
          probe.crossOrigin = 'anonymous'
        }
      } catch {
        /* URL inválida: o onerror resolve */
      }
    }
    const done = (v: string | null) => {
      if (tinyCache.has(src)) {
        // Outro card com a mesma foto terminou antes: usa a miniatura dele
        // e revoga a nossa, que sobrou.
        const existing = cacheGet(src) ?? null
        if (existing !== v && v && v.startsWith('blob:')) URL.revokeObjectURL(v)
        v = existing
      } else {
        cacheSet(src, v)
      }
      if (alive) {
        hold(v)
        setThumb(v)
      }
    }
    probe.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = TINY_SIDE
        canvas.height = TINY_SIDE
        const ctx = canvas.getContext('2d')
        if (!ctx) return done(null)
        ctx.drawImage(probe, 0, 0, TINY_SIDE, TINY_SIDE)
        canvas.toBlob((blob) => done(blob ? URL.createObjectURL(blob) : null), 'image/png')
      } catch {
        // SecurityError: canvas tainted
        done(null)
      }
    }
    probe.onerror = () => done(null)
    probe.src = src
    return () => {
      alive = false
      probe.onload = null
      probe.onerror = null
      letGo()
    }
  }, [src])
  return thumb
}

/**
 * Fundo do card de foto larga: a própria foto em miniatura de 16 px
 * esticada em cover. A ampliação da miniatura já desfoca — nenhum filtro
 * por quadro. Fallback (canvas tainted): segunda <img> cover, ampliada
 * (scale 1.15) e com opacidade .5 sobre preto.
 */
function BackdropImage({ src, className = '' }: { src: string; className?: string }) {
  const thumb = useTinyThumb(src)
  const tainted = thumb === null
  return (
    <div
      aria-hidden="true"
      data-testid="photo-backdrop"
      data-backdrop={tainted ? 'fallback' : 'thumb'}
      className={`pointer-events-none overflow-hidden bg-black ${className}`}
    >
      {thumb && (
        <img
          src={thumb}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="h-full w-full"
          style={{ objectFit: 'cover', imageRendering: 'auto' }}
        />
      )}
      {tainted && (
        <img
          src={src}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="h-full w-full"
          style={{ objectFit: 'cover', transform: 'scale(1.15)', opacity: 0.5 }}
        />
      )}
    </div>
  )
}

// ─── LightboxOverlay (Round 4 Fase B B4) ─────────────────────────────

/**
 * Lightbox fullscreen com fade tokenizado. Substitui o pop abrupto
 * pre-Round 4. Backdrop em motion-fast, imagem em motion-base com
 * scale sutil (0.92 → 1) — preserva sense of "imagem subindo pra
 * frente" sem ser flashy.
 */
function LightboxOverlay({
  open,
  src,
  alt,
  onClose,
}: {
  open: boolean
  src: string
  alt: string
  onClose: () => void
}) {
  const reduced = useReducedMotion() ?? false
  const backdrop = lightboxBackdropVariants(reduced)
  const image = lightboxImageVariants(reduced)
  return (
    <AnimatePresence>
      {open && (
        <m.div
          {...backdrop}
          role="dialog"
          aria-modal="true"
          aria-label={alt ? `imagem em primeiro plano: ${alt}` : 'imagem em primeiro plano'}
          onClick={onClose}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/95 backdrop-blur-sm p-4 cursor-zoom-out"
        >
          <m.img
            {...image}
            src={src}
            alt={alt}
            onClick={(e) => e.stopPropagation()}
            className="max-h-full max-w-full object-contain cursor-default select-none"
            draggable={false}
          />
          <button
            onClick={onClose}
            aria-label="fechar"
            title="fechar (ESC)"
            className="absolute right-4 top-4 rounded-full border border-drift-accent bg-black/40 p-2 text-drift-accent hover:bg-drift-accent/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-accent2"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </m.div>
      )}
    </AnimatePresence>
  )
}
