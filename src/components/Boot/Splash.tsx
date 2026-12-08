/**
 * Splash — símbolo de abertura animado (design 14a).
 *
 * Geometria em `SPLASH` (brand-data.ts); tempos e curvas copiados da
 * animação de referência do design (`splashCss`/`splashSvg`): a origem
 * surge, os raios se desenham, duas pontas propagam no máximo 2 ciclos
 * e a ponta de 160° afunda uma vez e fica. Nada externo: o CSS vai
 * inline. Com `prefers-reduced-motion` (ou `still`) o símbolo é estático.
 */
import { useEffect, useState } from 'react'
import { BRAND_RED, Wordmark } from '../Brand/Brand'
import { SPLASH } from '../Brand/brand-data'

const CYCLE = 2.4
const START = 1.0

export const SPLASH_CSS = `
.drift-sp line{fill:none}
.drift-sp circle{transform-box:fill-box;transform-origin:center}
.drift-sp .o{animation:drift-sp-o .4s cubic-bezier(.3,1.5,.5,1) both}
.drift-sp .l1{stroke-dasharray:1;stroke-dashoffset:1;animation:drift-sp-l1 .35s ease-out both}
.drift-sp .n1{animation:drift-sp-n .28s cubic-bezier(.3,1.5,.5,1) both}
.drift-sp .l2{stroke-dasharray:1;stroke-dashoffset:1;animation:drift-sp-l2 ${CYCLE}s ease-out 2 both}
.drift-sp .n2{animation:drift-sp-n2 ${CYCLE}s ease-out 2 both}
.drift-sp .sk{animation:drift-sp-sk .9s ease-in-out both}
.drift-sp-wm{animation:drift-sp-wm .45s ease-out .75s both}
@keyframes drift-sp-o{0%{transform:scale(0)}100%{transform:scale(1)}}
@keyframes drift-sp-l1{to{stroke-dashoffset:0}}
@keyframes drift-sp-n{0%{transform:scale(0)}100%{transform:scale(1)}}
@keyframes drift-sp-l2{0%{stroke-dashoffset:1;opacity:1}25%{stroke-dashoffset:0}70%{stroke-dashoffset:0;opacity:1}90%,100%{stroke-dashoffset:0;opacity:0}}
@keyframes drift-sp-n2{0%,18%{transform:scale(0);opacity:1}30%{transform:scale(1)}70%{opacity:1;transform:scale(1)}90%,100%{opacity:0;transform:scale(1)}}
@keyframes drift-sp-sk{from{transform:translateY(0);opacity:1}to{transform:translateY(10px);opacity:.15}}
@keyframes drift-sp-wm{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.drift-sp *,.drift-sp-wm{animation:none!important;stroke-dashoffset:0!important}.drift-sp .l2,.drift-sp .n2{opacity:0}}`

/** `true` quando o sistema pede menos movimento. Lido no mount e reativo. */
export function usePrefersReducedMotion(): boolean {
  const query = '(prefers-reduced-motion: reduce)'
  const [reduce, setReduce] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(query).matches
      : false,
  )
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia(query)
    const on = () => setReduce(mq.matches)
    mq.addEventListener?.('change', on)
    return () => mq.removeEventListener?.('change', on)
  }, [])
  return reduce
}

/** Só o símbolo (SVG). `still` desenha a forma final, sem animação. */
export function SplashSymbol({ size = 300, still = false }: { size?: number; still?: boolean }) {
  const [dx, dy] = SPLASH.offset
  const delay = (s: number) => ({ animationDelay: `${s}s` })
  return (
    <svg
      className={still ? 'drift-sp drift-sp-still' : 'drift-sp'}
      data-still={still ? 'true' : 'false'}
      width={size}
      height={size}
      viewBox="-25 -25 150 150"
      style={{ overflow: 'visible' }}
      aria-hidden
    >
      <g transform={`translate(${dx} ${dy})`}>
        {!still &&
          [...SPLASH.g3.map((e) => ({ ...e, w: 3 })), ...SPLASH.g2.map((e) => ({ ...e, w: 3.5 }))].map((e, i) => (
            <g key={`g${i}`} className="text-drift-muted">
              <line
                className="l2"
                pathLength={1}
                x1={e.x1}
                y1={e.y1}
                x2={e.x2}
                y2={e.y2}
                stroke="currentColor"
                strokeWidth={e.w}
                strokeLinecap="round"
                style={delay(START + e.d)}
              />
              <circle className="n2" cx={e.x2} cy={e.y2} r={e.r} fill="currentColor" style={delay(START + e.d)} />
            </g>
          ))}
        {SPLASH.spokes.map((s, i) => (
          <g
            key={i}
            className={i === SPLASH.sinkTip && !still ? 'sk' : undefined}
            style={i === SPLASH.sinkTip && !still ? delay(START + 1.2) : undefined}
          >
            <line
              className={still ? undefined : 'l1'}
              pathLength={1}
              x1={s.x1}
              y1={s.y1}
              x2={s.x2}
              y2={s.y2}
              stroke="currentColor"
              strokeWidth={SPLASH.w}
              strokeLinecap="butt"
              style={still ? undefined : delay(0.12 + i * 0.045)}
            />
            <circle
              className={still ? undefined : 'n1'}
              cx={s.x2}
              cy={s.y2}
              r={s.r}
              fill="currentColor"
              style={still ? undefined : delay(0.4 + i * 0.045)}
            />
          </g>
        ))}
        <circle className={still ? undefined : 'o'} cx={50} cy={50} r={SPLASH.o} fill={BRAND_RED} />
      </g>
    </svg>
  )
}

/**
 * Tela 14a: símbolo + marca nominal + status ("Conectando…") no rodapé.
 * Ocupa a tela toda; o pai decide quando trocar pela 14b.
 */
export function Splash({ status = 'Conectando…' }: { status?: string }) {
  const reduce = usePrefersReducedMotion()
  return (
    <main
      className="relative flex min-h-[100dvh] flex-col items-center justify-center overflow-hidden bg-drift-bg font-sans text-drift-text"
      aria-busy="true"
    >
      <style>{SPLASH_CSS}</style>
      <div className="-mt-16 flex flex-col items-center">
        <SplashSymbol size={240} still={reduce} />
        <div className={reduce ? 'mt-2' : 'drift-sp-wm mt-2'}>
          <Wordmark size={48} />
        </div>
      </div>
      <p
        role="status"
        aria-live="polite"
        className="absolute bottom-16 px-6 text-center text-[13px] font-medium text-drift-muted"
      >
        {status}
      </p>
    </main>
  )
}
