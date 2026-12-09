/**
 * CropScreen — "Ajustar foto" (rodada 2, D2; desenho Rodada2 §2).
 *
 * Abre ao anexar uma foto no Novo drift. Barra "Cancelar · Ajustar foto ·
 * Usar"; palco com a foto, máscara escura fora do quadro e grade em
 * terços; pílulas "Retrato 4:5 · Quadrada · Paisagem 16:9 · Original".
 * Arrastar posiciona e pinçar aproxima (Pointer Events); no teclado, setas
 * movem e + / − aproximam. "Original" não tem quadro nem arrasto: a foto
 * vai inteira, só regravada.
 *
 * "Usar" regrava no aparelho (`renderImage`): o canvas descarta local e
 * modelo do aparelho. Se a regravação falhar, a tela continua aberta com o
 * aviso "Não deu para preparar a foto. Nada foi enviado." e nada sobe.
 * "Cancelar" (ou Esc) fecha sem mexer na foto já anexada. Se a regravação
 * ainda estiver em curso ("Preparando…"), o resultado que chegar depois é
 * descartado: cancelar, Esc ou fechar a tela nunca anexa nem envia a foto.
 */
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { m, useReducedMotion } from 'framer-motion'
import {
  CROP_ASPECT,
  CROP_FORMATS,
  CROP_LABEL,
  MAX_ZOOM,
  PROCESS_FAILED_MESSAGE,
  clampView,
  cropRect,
  initialView,
  renderImage,
  type CropFormat,
  type CropView,
} from '../../lib/image-crop'
import { MOTION } from '../../lib/motion'
import {
  FULL_PAGE_CARD_CONTAINER_CLASS,
  fullPageCardMotionAnimate,
  fullPageCardMotionExit,
  fullPageCardMotionInitial,
} from '../UI/FullPageCard'
import { useFocusTrap } from '../UI/useFocusTrap'
import { FOCUS } from '../Settings/v31-ui'

export interface CropResult {
  blob: Blob
  width: number
  height: number
  format: CropFormat
}

export interface CropScreenProps {
  file: Blob
  /** Formato com que a tela abre (ao reabrir, o último escolhido). */
  initialFormat?: CropFormat
  onCancel: () => void
  onDone: (r: CropResult) => void
}

/** Sugestão inicial: retrato para foto em pé, paisagem para deitada. */
export function suggestFormat(w: number, h: number): CropFormat {
  if (w <= 0 || h <= 0) return 'retrato'
  const r = w / h
  if (r < 0.9) return 'retrato'
  if (r <= 1.1) return 'quadrada'
  return 'paisagem'
}

const PAD = 16

interface Box {
  w: number
  h: number
}

/** Quadro (px de tela) centrado no palco, com a proporção do formato. */
function frameIn(stage: Box, aspect: number): { left: number; top: number; w: number; h: number } {
  const maxW = Math.max(1, stage.w - PAD * 2)
  const maxH = Math.max(1, stage.h - PAD * 2)
  let w = maxW
  let h = w / aspect
  if (h > maxH) {
    h = maxH
    w = h * aspect
  }
  return { left: (stage.w - w) / 2, top: (stage.h - h) / 2, w, h }
}

export function CropScreen({ file, initialFormat, onCancel, onDone }: CropScreenProps) {
  // A URL nasce e morre no mesmo efeito. Com useMemo + revoke no cleanup, o
  // remonte do StrictMode revogava a URL ainda em uso e a foto nunca
  // carregava ("Usar" ficava desabilitado para sempre).
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    const u = URL.createObjectURL(file)
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [file])

  const [img, setImg] = useState<Box | null>(null)
  const [format, setFormat] = useState<CropFormat>(initialFormat ?? 'retrato')
  const [touchedFormat, setTouchedFormat] = useState(!!initialFormat)
  const [view, setView] = useState<CropView>(initialView)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const stageRef = useRef<HTMLDivElement | null>(null)
  const [stage, setStage] = useState<Box>({ w: 300, h: 400 })
  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const measure = () => {
      const r = el.getBoundingClientRect()
      if (r.width > 0 && r.height > 0) setStage({ w: r.width, h: r.height })
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Cancelar, Esc ou desmontar durante "Preparando…": o resultado que
  // chegar depois é jogado fora (nada anexa, nada sobe).
  const cancelledRef = useRef(false)
  useEffect(() => {
    cancelledRef.current = false
    return () => {
      cancelledRef.current = true
    }
  }, [])
  function cancel() {
    cancelledRef.current = true
    onCancel()
  }

  const rootRef = useRef<HTMLDivElement | null>(null)
  useFocusTrap(rootRef)
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.stopPropagation()
        cancelledRef.current = true
        onCancel()
      }
    }
    // captura: o Esc fecha só esta tela, não o Novo drift por baixo.
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onCancel])

  const imgW = img?.w ?? 0
  const imgH = img?.h ?? 0
  const isOriginal = format === 'original'
  const aspect = CROP_ASPECT[format] ?? (imgW > 0 && imgH > 0 ? imgW / imgH : 3 / 4)
  const frame = frameIn(stage, aspect)
  const rect = imgW > 0 ? cropRect(imgW, imgH, format, view) : null
  // escala: px de tela por px da imagem
  const scale = rect ? frame.w / rect.sw : 1

  function chooseFormat(f: CropFormat) {
    setFormat(f)
    setTouchedFormat(true)
    setView(initialView())
    setError(null)
  }

  function update(next: CropView) {
    setView(clampView(next, imgW, imgH, format))
  }

  // ─── Arrastar e pinçar (Pointer Events) ──────────────────────────────
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const pinchDist = useRef<number | null>(null)

  function onPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (isOriginal || !img) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    pinchDist.current = null
  }

  function onPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    const prev = pointers.current.get(e.pointerId)
    if (!prev || isOriginal || !img) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()]
      const d = Math.hypot(a!.x - b!.x, a!.y - b!.y)
      if (pinchDist.current && d > 0) update({ ...view, zoom: (view.zoom * d) / pinchDist.current })
      pinchDist.current = d
      return
    }
    const dx = e.clientX - prev.x
    const dy = e.clientY - prev.y
    // mover o dedo para a direita leva a foto junto: o quadro vai para a esquerda.
    update({ ...view, cx: view.cx - dx / scale / imgW, cy: view.cy - dy / scale / imgH })
  }

  function onPointerEnd(e: ReactPointerEvent<HTMLDivElement>) {
    pointers.current.delete(e.pointerId)
    if (pointers.current.size < 2) pinchDist.current = null
  }

  function onKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (isOriginal || !img) return
    const step = 0.02
    let next: CropView | null = null
    if (e.key === 'ArrowLeft') next = { ...view, cx: view.cx - step }
    else if (e.key === 'ArrowRight') next = { ...view, cx: view.cx + step }
    else if (e.key === 'ArrowUp') next = { ...view, cy: view.cy - step }
    else if (e.key === 'ArrowDown') next = { ...view, cy: view.cy + step }
    else if (e.key === '+' || e.key === '=') next = { ...view, zoom: view.zoom * 1.1 }
    else if (e.key === '-' || e.key === '_') next = { ...view, zoom: view.zoom / 1.1 }
    if (next) {
      e.preventDefault()
      update(next)
    }
  }

  async function handleUse() {
    if (busy || !img) return
    setBusy(true)
    setError(null)
    try {
      const out = await renderImage(file, format, view)
      if (cancelledRef.current) return
      onDone({ ...out, format })
    } catch {
      if (cancelledRef.current) return
      // Nada sai do aparelho; a pessoa pode tentar outro formato ou cancelar.
      setError(PROCESS_FAILED_MESSAGE)
      setBusy(false)
    }
  }

  const reduced = useReducedMotion()
  const zoomPct = Math.round(((view.zoom - 1) / (MAX_ZOOM - 1)) * 100)

  return (
    <m.div
      initial={reduced ? { opacity: 0.95 } : fullPageCardMotionInitial()}
      animate={fullPageCardMotionAnimate()}
      exit={reduced ? { opacity: 0 } : fullPageCardMotionExit()}
      transition={reduced ? { duration: 0 } : MOTION.base}
      className={`${FULL_PAGE_CARD_CONTAINER_CLASS} z-50`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="drift-crop-title"
      data-crop-screen="true"
      ref={rootRef}
    >
      <header className="grid h-[52px] shrink-0 grid-cols-[1fr_auto_1fr] items-center px-4">
        <button
          type="button"
          onClick={cancel}
          aria-keyshortcuts="Escape"
          className={`-ml-2 flex min-h-11 items-center justify-self-start rounded-lg px-2 font-sans text-[15px] font-semibold text-drift-text ${FOCUS}`}
        >
          Cancelar
        </button>
        <h2 id="drift-crop-title" className="tracking-head font-display text-[18px] font-bold text-drift-text">
          Ajustar foto
        </h2>
        <button
          type="button"
          onClick={() => void handleUse()}
          disabled={busy || !img}
          data-crop-use="true"
          className={`-mr-2 flex min-h-11 min-w-11 items-center justify-center justify-self-end rounded-lg px-2 font-sans text-[15px] font-semibold text-drift-red disabled:opacity-40 ${FOCUS}`}
        >
          {busy ? 'Preparando…' : 'Usar'}
        </button>
      </header>

      <div
        ref={stageRef}
        tabIndex={isOriginal ? -1 : 0}
        role="group"
        aria-label={
          isOriginal
            ? 'Foto inteira, sem corte'
            : `Área de recorte, aproximação ${zoomPct}%. Arraste ou use as setas para posicionar; + e − aproximam.`
        }
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onKeyDown={onKeyDown}
        onWheel={(e) => {
          if (isOriginal || !img) return
          update({ ...view, zoom: view.zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08) })
        }}
        className={`relative min-h-[280px] flex-1 touch-none select-none overflow-hidden bg-drift-surf2 ${FOCUS} focus-visible:ring-inset ${
          isOriginal ? '' : 'cursor-grab active:cursor-grabbing'
        }`}
        data-crop-stage="true"
      >
        {url && (
          <img
            key={url}
            src={url}
            alt=""
            draggable={false}
            onLoad={(e) => {
              const el = e.currentTarget
              const w = el.naturalWidth
              const h = el.naturalHeight
              if (w > 0 && h > 0) {
                setImg({ w, h })
                if (!touchedFormat) setFormat(suggestFormat(w, h))
              }
            }}
            onError={() => setError(PROCESS_FAILED_MESSAGE)}
            className="pointer-events-none absolute max-w-none"
            style={
              rect
                ? {
                    left: frame.left - rect.sx * scale,
                    top: frame.top - rect.sy * scale,
                    width: imgW * scale,
                    height: imgH * scale,
                  }
                : { left: 0, top: 0, width: '100%', height: '100%', objectFit: 'contain' }
            }
          />
        )}
        {/* Quadro: máscara escura fora dele + grade em terços. */}
        {rect && !isOriginal && (
          <div
            aria-hidden="true"
            data-crop-frame={format}
            className="pointer-events-none absolute ring-2 ring-white"
            style={{
              left: frame.left,
              top: frame.top,
              width: frame.w,
              height: frame.h,
              boxShadow: '0 0 0 100vmax rgb(0 0 0 / 0.55)',
            }}
          >
            <span className="absolute inset-y-0 left-1/3 w-px bg-white/50" />
            <span className="absolute inset-y-0 left-2/3 w-px bg-white/50" />
            <span className="absolute inset-x-0 top-1/3 h-px bg-white/50" />
            <span className="absolute inset-x-0 top-2/3 h-px bg-white/50" />
          </div>
        )}
      </div>

      <div className="shrink-0 px-4 pb-7 pt-3">
        <div role="radiogroup" aria-label="Formato" className="flex flex-wrap justify-center gap-2">
          {CROP_FORMATS.map((f) => {
            const on = f === format
            return (
              <button
                key={f}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => chooseFormat(f)}
                className={`flex min-h-11 items-center rounded-full px-3.5 font-sans text-[14px] font-semibold ${FOCUS} ${
                  on
                    ? 'bg-drift-text text-drift-bg'
                    : 'bg-drift-surface text-drift-text ring-[1.5px] ring-inset ring-drift-line'
                }`}
              >
                {CROP_LABEL[f]}
              </button>
            )
          })}
        </div>
        {error && (
          <p role="alert" data-crop-error="true" className="mt-3 text-center font-sans text-[14px] font-semibold text-drift-warning">
            {error}
          </p>
        )}
        <p className="mt-3 text-center font-sans text-[13px] text-drift-muted">
          {isOriginal ? 'A foto vai inteira, sem corte.' : 'Arraste para posicionar. Pinça para aproximar.'}
        </p>
        <p className="mt-1 text-center font-sans text-[13px] leading-[1.4] text-drift-muted">
          O corte é feito no aparelho. Local e modelo do aparelho saem da foto antes do envio.
        </p>
      </div>
    </m.div>
  )
}
