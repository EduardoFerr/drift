/**
 * `lazy()` com `.preload()` — telas, folhas e modais que só abrem por
 * ação saem do chunk de entrada, mas não podem "piscar" ao abrir.
 *
 * Padrão:
 *   const Sheet = lazyWithPreload(() => import('./Sheet').then((m) => ({ default: m.Sheet })))
 *   preloadWhenIdle(Sheet.preload)            // depois da 1ª pintura
 *   <button onPointerEnter={Sheet.preload}>   // intenção (hover/toque)
 *
 * O `import()` é memoizado: `preload()` e o `lazy()` do React usam a
 * MESMA promessa. Quando o módulo já chegou, o componente renderiza a
 * implementação real direto (sem passar pelo `lazy`, que suspenderia
 * por um tick mesmo com a promessa resolvida) — o toque abre a folha
 * sem fallback nenhum. A escolha é fixada por montagem (useState), então
 * um módulo que chega no meio da vida do componente não o remonta. Se o
 * fetch falhar, a promessa memoizada é descartada (a próxima chamada
 * tenta de novo) e o erro segue para o LazyBoundary do chamador.
 */
import {
  createElement,
  lazy,
  useState,
  type ComponentProps,
  type ComponentType,
  type FunctionComponent,
} from 'react'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyComponent = ComponentType<any>

export type PreloadableComponent<T extends AnyComponent> = FunctionComponent<ComponentProps<T>> & {
  preload: () => Promise<unknown>
}

export function lazyWithPreload<T extends AnyComponent>(
  factory: () => Promise<{ default: T }>,
): PreloadableComponent<T> {
  let pending: Promise<{ default: T }> | null = null
  let loaded: T | null = null
  const load = (): Promise<{ default: T }> => {
    if (!pending) {
      pending = factory().then(
        (mod) => {
          loaded = mod.default
          return mod
        },
        (err: unknown) => {
          pending = null
          throw err
        },
      )
    }
    return pending
  }
  const Lazy = lazy(load)
  const Preloadable = ((props: ComponentProps<T>) => {
    const [Impl] = useState<AnyComponent>(() => loaded ?? Lazy)
    return createElement(Impl, props)
  }) as PreloadableComponent<T>
  Preloadable.preload = () => load().catch(() => undefined)
  return Preloadable
}

type IdleWindow = Window & {
  requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
}

/**
 * Agenda `loaders` para depois do `load` da página, num momento ocioso
 * (fora do caminho da 1ª pintura/LCP). Safari sem requestIdleCallback cai
 * num setTimeout. Falhas são silenciosas: o carregamento sob demanda
 * continua valendo como reserva.
 */
export function preloadWhenIdle(...loaders: Array<() => Promise<unknown>>): void {
  if (typeof window === 'undefined') return
  const run = () => {
    const w = window as IdleWindow
    const go = () => {
      for (const l of loaders) void l().catch(() => undefined)
    }
    if (typeof w.requestIdleCallback === 'function') w.requestIdleCallback(go, { timeout: 4000 })
    else setTimeout(go, 1500)
  }
  if (document.readyState === 'complete') run()
  else window.addEventListener('load', run, { once: true })
}
