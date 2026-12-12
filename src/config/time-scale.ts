/**
 * Escala de tempo para testes manuais (só desenvolvimento).
 *
 * Uma variável encolhe, na mesma proporção, todas as DURAÇÕES de regra do
 * app: com escala S, uma duração D do app vale D/S em tempo real.
 * Ex.: S=168 → 1 semana = 1 h, 48 h ≈ 17 min, 1 dia ≈ 8,6 min.
 *
 *   VITE_DRIFT_TIME_SCALE=168 npx vite --port 5196
 *
 * O RELÓGIO NÃO é escalado: `Date.now()` e o `created_at` dos eventos
 * continuam reais, porque relays e outros clientes não conhecem a escala.
 * Escala só o que é regra de negócio (janelas, antiguidade, decaimento,
 * virada do dia dos pesos) e a exibição de idade ("há 2 h"), para a tela
 * bater com a regra. Timeouts de rede, retries, caches e retenção de
 * armazenamento ficam em tempo real (README, seção "Tempo acelerado").
 *
 * Segurança: em build de produção a escala é SEMPRE 1, mesmo com a
 * variável definida. `import.meta.env.DEV` vira `false` literal no build e
 * o minificador elimina a leitura da variável do bundle.
 */

/** Maior escala aceita: 10 080 → 1 semana do app = 1 min real. */
export const MAX_TIME_SCALE = 10_080

/**
 * Regra pura de leitura (testável sem mexer em `import.meta.env`).
 * Fora de desenvolvimento → 1. Inválido (vazio, NaN, ≤ 0, infinito) → 1.
 * Acima do teto → teto.
 */
export function resolveTimeScale(env: { DEV?: boolean; PROD?: boolean; raw?: string | undefined }): number {
  if (env.DEV !== true || env.PROD === true) return 1
  const raw = env.raw?.trim()
  if (!raw) return 1
  if (!/^\d+(\.\d+)?$/.test(raw)) return 1
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) return 1
  return Math.min(n, MAX_TIME_SCALE)
}

/** Domínio de produção: NUNCA aceita escala, nem com `?escala=`. */
export const PRODUCTION_HOSTS: readonly string[] = ['drift-wheat-one.vercel.app']

/**
 * Escala só para PREVIEW publicado (deploy de PR na Vercel), para exercitar
 * espalhamento e envelhecimento sem esperar dias. Regras (pura, testável):
 * o host precisa ser `*.vercel.app` e NÃO ser o de produção; o valor vem de
 * `?escala=N` (ou do último valor guardado) e passa pela mesma validação do
 * dev. Qualquer outro host → 1.
 */
export function resolvePreviewScale(input: {
  hostname: string
  search: string
  stored?: string | null
}): number {
  const host = input.hostname.toLowerCase()
  if (!host.endsWith('.vercel.app') || PRODUCTION_HOSTS.includes(host)) return 1
  const fromUrl = new URLSearchParams(input.search).get('escala')
  return resolveTimeScale({ DEV: true, PROD: false, raw: fromUrl ?? input.stored ?? undefined })
}

function readPreviewScale(): number {
  if (typeof window === 'undefined' || !window.location) return 1
  let stored: string | null = null
  try {
    stored = window.localStorage.getItem('drift.escala')
  } catch {
    /* sem storage: só vale a URL */
  }
  const n = resolvePreviewScale({
    hostname: window.location.hostname,
    search: window.location.search,
    stored,
  })
  try {
    if (n !== 1) window.localStorage.setItem('drift.escala', String(n))
    else window.localStorage.removeItem('drift.escala')
  } catch {
    /* ignora */
  }
  return n
}

function readTimeScale(): number {
  // O `if` com `DEV` literal precisa ficar em volta da leitura da variável:
  // no build de produção o ramo morre inteiro (verificado em dist/).
  // `typeof` primeiro: fora do Vite (Node puro do Playwright, que importa o
  // seed nos specs E2E) `import.meta.env` não existe e ler `.DEV` quebrava o
  // carregamento de todo spec. No Vite a expressão continua estática e o
  // ramo morre no build de produção.
  if (typeof import.meta.env !== 'undefined' && import.meta.env.DEV && !import.meta.env.PROD) {
    return resolveTimeScale({ DEV: true, PROD: false, raw: import.meta.env.VITE_DRIFT_TIME_SCALE })
  }
  return readPreviewScale()
}

/** Escala ativa. 1 = tempo real (sempre em produção). */
export const TIME_SCALE: number = readTimeScale()

/** Duração do app (ms) → ms reais. Com escala 1 devolve o mesmo número. */
export function scaledMs(ms: number): number {
  return TIME_SCALE === 1 ? ms : ms / TIME_SCALE
}

/** Duração do app (s) → s reais. Com escala 1 devolve o mesmo número. */
export function scaledSec(sec: number): number {
  return TIME_SCALE === 1 ? sec : sec / TIME_SCALE
}

/**
 * Tempo real decorrido → tempo do app, para EXIBIÇÃO ("há 2 h"). Mesma
 * unidade na entrada e na saída. Com escala 1 devolve o mesmo número.
 */
export function appElapsed(real: number): number {
  return TIME_SCALE === 1 ? real : real * TIME_SCALE
}
