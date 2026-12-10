/**
 * Peças visuais v3.1 das telas de Ajustes, Perfil e Denúncia (leva 6).
 *
 * Espelham o kit do design (telas.mjs: `group`, `row`, `toggle`, `seg`,
 * `btn`, `note`): grupo com título cinza e cartão de linhas, linha de
 * 56 px com ícone de 22 px, chave liga/desliga de 46×28, segmentado,
 * botões de 48 px. Só tokens `drift-*`; alvo de toque ≥ 44 px; foco
 * visível em tudo que é clicável.
 */
import type { ReactNode } from 'react'
import { Icon, type IconName } from '../Brand/Brand'

export const FOCUS =
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text'

/** Grupo: título pequeno + cartão com linhas separadas por fio. */
export function Group({
  title,
  children,
  className = '',
}: {
  title?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={`mx-3 mt-4 ${className}`}>
      {title && (
        <h3 className="px-1 pb-1.5 font-sans text-[13px] font-semibold text-drift-muted">
          {title}
        </h3>
      )}
      <div className="divide-y divide-drift-line overflow-hidden rounded-2xl bg-drift-surface ring-1 ring-inset ring-drift-line">
        {children}
      </div>
    </section>
  )
}

/** Cartão solto (mesma pele do grupo, sem título). */
export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={`rounded-2xl bg-drift-surface ring-1 ring-inset ring-drift-line ${className}`}
    >
      {children}
    </div>
  )
}

export interface RowProps {
  icon?: IconName | null
  label: ReactNode
  sub?: ReactNode
  /** Texto/elemento à direita. Sem `right` e com `onClick`, mostra ›. */
  right?: ReactNode
  onClick?: () => void
  /** `alert` = ocre (ação que apaga algo local). */
  tone?: 'default' | 'alert'
  disabled?: boolean
  testId?: string
  ariaLabel?: string
}

/** Linha de lista (56 px). Vira botão quando tem `onClick`. */
export function Row({ icon, label, sub, right, onClick, tone = 'default', disabled, testId, ariaLabel }: RowProps) {
  const labelColor = tone === 'alert' ? 'text-drift-warning' : 'text-drift-text'
  const inner = (
    <>
      {icon && <Icon name={icon} size={22} className="text-drift-text" />}
      <span className="min-w-0 flex-1">
        <span className={`block font-sans text-[15px] font-medium ${labelColor}`}>{label}</span>
        {sub && (
          <span className="mt-0.5 block font-sans text-[12px] leading-snug text-drift-muted">{sub}</span>
        )}
      </span>
      {right !== undefined ? (
        <span className="shrink-0 whitespace-nowrap font-sans text-[13px] font-medium text-drift-muted">
          {right}
        </span>
      ) : onClick ? (
        <Icon name="seta" size={18} className="text-drift-muted" />
      ) : null}
    </>
  )
  const cls = 'flex min-h-14 w-full items-center gap-3.5 px-4 py-2 text-left'
  if (!onClick) {
    return (
      <div className={cls} data-testid={testId}>
        {inner}
      </div>
    )
  }
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      data-testid={testId}
      className={`${cls} transition-colors hover:bg-drift-surf2/60 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS} focus-visible:ring-inset`}
    >
      {inner}
    </button>
  )
}

/** Chave liga/desliga (46×28 dentro de alvo de 44 px). */
export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean
  onChange: (next: boolean) => void
  label: string
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`flex h-11 w-[52px] shrink-0 items-center justify-center rounded-full disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`}
    >
      <span
        aria-hidden="true"
        className={`relative block h-7 w-[46px] rounded-full ring-1 ring-inset ring-drift-line transition-colors motion-reduce:transition-none ${
          checked ? 'bg-drift-text' : 'bg-drift-surf2'
        }`}
      >
        <span
          className={`absolute top-[3px] block h-[22px] w-[22px] rounded-full transition-all motion-reduce:transition-none ${
            checked ? 'left-[21px] bg-drift-bg' : 'left-[3px] bg-drift-surface'
          }`}
        />
      </span>
    </button>
  )
}

/** Linha com chave (64 px): título, explicação e a chave à direita. */
export function ToggleRow({
  icon,
  label,
  sub,
  checked,
  onChange,
  disabled,
}: {
  icon?: IconName
  label: string
  sub?: ReactNode
  checked: boolean
  onChange: (next: boolean) => void
  disabled?: boolean
}) {
  return (
    <div className={`flex min-h-16 items-center gap-3.5 px-4 py-2.5 ${disabled ? 'opacity-60' : ''}`}>
      {icon && <Icon name={icon} size={22} className="text-drift-text" />}
      <div className="min-w-0 flex-1">
        <div className="font-sans text-[15px] font-medium text-drift-text">{label}</div>
        {sub && <div className="mt-0.5 font-sans text-[12px] leading-snug text-drift-muted">{sub}</div>}
      </div>
      <Switch checked={checked} onChange={onChange} label={label} disabled={disabled} />
    </div>
  )
}

/** Nota de rodapé cinza. */
export function Note({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <p className={`mx-4 mt-2.5 font-sans text-[12px] leading-[1.45] text-drift-muted ${className}`}>
      {children}
    </p>
  )
}

/** Caixa de explicação (fundo surf2). */
export function Callout({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-[14px] bg-drift-surf2 px-3.5 py-3 font-sans text-[13px] leading-[1.5] text-drift-body ${className}`}>
      {children}
    </div>
  )
}

export interface SegItem<T extends string> {
  value: T
  label: string
  count?: number
}

/** Segmentado (abas). `columns=2` faz a grade 2×2 da tela 16b. */
export function Segmented<T extends string>({
  items,
  value,
  onChange,
  ariaLabel,
  columns,
}: {
  items: readonly SegItem<T>[]
  value: T
  onChange: (v: T) => void
  ariaLabel: string
  columns?: 2
}) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`${columns === 2 ? 'grid grid-cols-2 gap-1' : 'flex'} rounded-[14px] bg-drift-surf2 p-1 font-sans text-[13px] font-semibold`}
    >
      {items.map((it) => {
        const on = it.value === value
        return (
          <button
            key={it.value}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(it.value)}
            className={`flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-[10px] px-1.5 ${FOCUS} ${
              on ? 'bg-drift-surface text-drift-text shadow-drift-sm' : 'text-drift-muted'
            }`}
          >
            {it.label}
            {it.count !== undefined && <span className="font-mono font-medium">{it.count}</span>}
          </button>
        )
      })}
    </div>
  )
}

export type BtnKind = 'ink' | 'line' | 'ghost' | 'alert'

const BTN: Record<BtnKind, string> = {
  ink: 'bg-drift-text text-drift-bg disabled:bg-drift-surf2 disabled:text-drift-muted',
  line: 'bg-drift-surface text-drift-text ring-[1.5px] ring-inset ring-drift-line',
  ghost: 'text-drift-text',
  alert: 'text-drift-warning ring-[1.5px] ring-inset ring-drift-warning',
}

/** Botão v3.1 (48 px, cantos 14 px). */
export function Btn({
  kind = 'ink',
  children,
  onClick,
  disabled,
  className = '',
  type = 'button',
  ariaLabel,
  testId,
}: {
  kind?: BtnKind
  children: ReactNode
  onClick?: () => void
  disabled?: boolean
  className?: string
  type?: 'button' | 'submit'
  ariaLabel?: string
  testId?: string
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      data-testid={testId}
      className={`flex min-h-12 items-center justify-center gap-2 whitespace-nowrap rounded-[14px] px-3.5 font-sans text-[15px] font-semibold transition-opacity disabled:cursor-not-allowed ${BTN[kind]} ${FOCUS} ${className}`}
    >
      {children}
    </button>
  )
}

/**
 * Avatar de iniciais (fundo surf2, fio). Sem iniciais (pessoa sem nome),
 * o ícone de pessoa no lugar de letras soltas.
 */
export function Initials({ text, size = 36 }: { text: string; size?: number }) {
  return (
    <span
      aria-hidden="true"
      data-testid={text ? undefined : 'avatar-sem-nome'}
      className="flex shrink-0 items-center justify-center rounded-full bg-drift-surf2 font-sans font-semibold text-drift-text ring-1 ring-inset ring-drift-line"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.4) }}
    >
      {text || <Icon name="perfil" size={Math.round(size * 0.55)} />}
    </span>
  )
}

/** Número em mono (contagens, horas, alcance). */
export function Num({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <b className={`font-mono font-semibold ${className}`}>{children}</b>
}

/** Formata inteiro pt-BR (1.204). */
export function fmtInt(n: number): string {
  return Math.round(n).toLocaleString('pt-BR')
}

/** Formata decimal pt-BR com 1 casa (46,2). */
export function fmtDec(n: number): string {
  return n.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
}
