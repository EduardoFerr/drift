/**
 * theme — multi-tema runtime sem recompile.
 *
 * Estratégia (Ted Round 2026-05-17):
 *   - Contágio v3.1: Sistema (default), Claro, Escuro; temas antigos migram
 *   - Tokens em CSS vars (`src/styles/themes.css` → `[data-theme="X"]` blocks)
 *   - Tailwind config aponta utilities pra `var(--drift-X)`
 *   - Switch = `setAttribute('data-theme', id)` no `<html>` — zero JS
 *     overhead, sem repaint custoso (CSS engine handle natively)
 *
 * Persistência: `user_prefs.theme_id` (SQLite). Boot order:
 *   `loadPrefs() → applyTheme(prefs.theme_id || DEFAULT_THEME_ID)`
 *
 * Manifesto §7 (determinismo): tema é decisão local, NÃO vai pra rede,
 * NÃO afeta score/feed/weight. Outros clientes Drift veem o user
 * idêntico — só a UI local muda. LOCK_VIA_TEST garante isolamento.
 *
 * Sentimento de gesto (Robin v4 curadoria):
 *   - Cinder    → brasa fria, decay rápido (motion-fast favorita)
 *   - Rosenholz → página virando, demora poética (motion-emphasis)
 *   - Velatura  → tato físico, papel afundando (motion-card)
 */

export const THEME_IDS = ['sistema', 'claro', 'escuro'] as const

export type ThemeId = (typeof THEME_IDS)[number]

/** Tema que vira `data-theme` no `<html>` ("sistema" resolve para um destes). */
export type ResolvedThemeId = 'claro' | 'escuro'

export const DEFAULT_THEME_ID: ThemeId = 'sistema'

/**
 * Temas antigos (Cinder, Rosenholz, Velatura) migram pela luminância, sem
 * perder a escolha: os dois escuros viram Escuro, o claro vira Claro.
 * De-para v3.1 F116–F117. (O de-para dizia Rosenholz → Claro; Rosenholz é
 * escuro, então segue para Escuro.)
 */
export const LEGACY_THEME_MAP: Record<string, ThemeId> = {
  cinder: 'escuro',
  rosenholz: 'escuro',
  velatura: 'claro',
}

/** Cor de fundo de cada tema, para `<meta name="theme-color">`. */
export const THEME_BG: Record<ResolvedThemeId, string> = {
  claro: '#f5f4f0',
  escuro: '#131312',
}

/** Chave espelhada em localStorage para o boot sem flash (public/theme-boot.js). */
export const THEME_STORAGE_KEY = 'drift.theme'

/**
 * Type guard — narrow string pra `ThemeId`. Útil em `applyRow` de
 * prefs.ts pra rejeitar valores corrompidos no SQLite.
 */
export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && (THEME_IDS as readonly string[]).includes(value)
}

/** Valor salvo (novo ou antigo) → tema atual. Inválido → `null`. */
export function migrateThemeId(value: unknown): ThemeId | null {
  if (isThemeId(value)) return value
  if (typeof value === 'string' && value in LEGACY_THEME_MAP) return LEGACY_THEME_MAP[value]!
  return null
}

function prefersDark(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)').matches
    : false
}

export function resolveTheme(id: ThemeId): ResolvedThemeId {
  if (id === 'sistema') return prefersDark() ? 'escuro' : 'claro'
  return id
}

let mediaCleanup: (() => void) | null = null

/**
 * Aplica o tema: `data-theme` resolvido, `data-theme-pref` com a escolha,
 * `<meta name="theme-color">` com o fundo, e espelho em localStorage para
 * o próximo boot. Em "sistema", acompanha a troca de claro/escuro do SO.
 *
 * Manifesto §7: tema é decisão local, não vai pra rede nem afeta score.
 */
export function applyTheme(id: ThemeId): void {
  if (typeof document === 'undefined') return
  const resolved = resolveTheme(id)
  const root = document.documentElement
  root.setAttribute('data-theme', resolved)
  root.setAttribute('data-theme-pref', id)
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', THEME_BG[resolved])
  try {
    localStorage.setItem(THEME_STORAGE_KEY, id)
  } catch {
    /* modo privado: segue sem espelho */
  }
  mediaCleanup?.()
  mediaCleanup = null
  if (id === 'sistema' && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => applyTheme('sistema')
    mq.addEventListener?.('change', onChange)
    mediaCleanup = () => mq.removeEventListener?.('change', onChange)
  }
}

/**
 * Lê a escolha atual do DOM. Retorna `null` se ausente — caller
 * deve usar `DEFAULT_THEME_ID` como fallback.
 */
export function getCurrentTheme(): ThemeId | null {
  if (typeof document === 'undefined') return null
  return migrateThemeId(document.documentElement.getAttribute('data-theme-pref'))
}

/**
 * Metadados pra UI (AppearanceCard) — nome, tagline, mood.
 * Não usar em decisões de runtime (só apresentação visual).
 */
export interface ThemeMeta {
  id: ThemeId
  name: string
  tagline: string
  mood: string
  isLight: boolean
}

export const THEME_META: Record<ThemeId, ThemeMeta> = {
  sistema: {
    id: 'sistema',
    name: 'Sistema',
    tagline: 'Segue o claro ou escuro do aparelho',
    mood: 'automático',
    isLight: false,
  },
  claro: {
    id: 'claro',
    name: 'Claro',
    tagline: 'Papel claro, tinta preta, vermelho só na origem',
    mood: 'claro',
    isLight: true,
  },
  escuro: {
    id: 'escuro',
    name: 'Escuro',
    tagline: 'Fundo quase preto, texto claro',
    mood: 'escuro',
    isLight: false,
  },
}
