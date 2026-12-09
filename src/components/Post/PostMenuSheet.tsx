/**
 * Menu do post (v3.1 · 02a; post próprio · 02d). Folha de baixo que
 * substitui o antigo leque de ícones. Abre pelo "⋯" do card ou segurando
 * o card 500 ms.
 *
 * Quais itens aparecem vem de `lib/post-menu.ts` (lógica pura, testada).
 * Aqui só o desenho: cabeçalho com autor e começo do post, atalhos em
 * blocos, linhas com a consequência escrita embaixo do rótulo.
 */
import { Icon } from '../Brand/Brand'
import { Initials } from '../Settings/v31-ui'
import { SlideUpOverlay } from '../UI/SlideUpOverlay'
import { useSheetEscape } from './useSheetEscape'
import type { PostMenuRow, PostMenuRowKey, PostMenuTile, PostMenuTileKey } from '../../lib/post-menu'

export interface PostMenuSheetProps {
  /** "Seu post" ou o nome de quem escreveu. */
  heading: string
  /** Iniciais para o avatar. */
  initials: string
  /** Começo do post (uma linha). */
  snippet: string
  tiles: PostMenuTile[]
  rows: PostMenuRow[]
  onTile: (key: PostMenuTileKey) => void
  onRow: (key: PostMenuRowKey) => void
  onClose: () => void
}

export function PostMenuSheet({ heading, initials, snippet, tiles, rows, onTile, onRow, onClose }: PostMenuSheetProps) {
  useSheetEscape(onClose)
  return (
    <SlideUpOverlay
      variant="bottom-sheet"
      dragToDismiss
      dragHandleVisible
      onClose={onClose}
      ariaLabel="menu do post"
    >
      <div className="pb-[max(12px,env(safe-area-inset-bottom))] font-sans" data-testid="post-menu-sheet" data-no-longpress="true">
        <div className="flex items-center gap-3 px-4 pb-3 pt-1">
          <Initials text={initials} size={36} />
          <div className="min-w-0">
            <div className="truncate text-[16px] font-semibold text-drift-text">{heading}</div>
            {snippet && <div className="truncate text-[13px] text-drift-muted">{snippet}</div>}
          </div>
        </div>

        <div
          className="grid gap-2 px-3 pb-3"
          style={{ gridTemplateColumns: `repeat(${tiles.length}, minmax(0, 1fr))` }}
          role="group"
          aria-label="atalhos do post"
        >
          {tiles.map((t) => (
            <button
              key={t.key}
              type="button"
              disabled={t.disabled}
              onClick={() => onTile(t.key)}
              data-menu-tile={t.key}
              className="flex min-h-[64px] flex-col items-center justify-center gap-1.5 rounded-xl bg-drift-surf2 px-1 py-2 text-[12px] font-semibold text-drift-text transition-colors hover:bg-drift-line/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text disabled:opacity-40"
            >
              <Icon name={t.icon} size={20} />
              <span className="max-w-full truncate">{t.label}</span>
            </button>
          ))}
        </div>

        <ul className="border-t border-drift-line">
          {rows.map((r) => (
            <li key={r.key} className="border-b border-drift-line last:border-b-0">
              <button
                type="button"
                onClick={() => onRow(r.key)}
                data-menu-row={r.key}
                className="flex min-h-[52px] w-full items-center gap-4 px-4 py-2.5 text-left transition-colors hover:bg-drift-surf2 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-drift-text"
              >
                {r.icon && (
                  <span aria-hidden="true" className="shrink-0 text-drift-text">
                    <Icon name={r.icon} size={20} />
                  </span>
                )}
                <span className="flex min-w-0 flex-1 flex-col">
                  <span
                    className={`text-[15px] font-medium ${r.tone === 'warning' ? 'text-drift-warning' : 'text-drift-text'}`}
                  >
                    {r.label}
                  </span>
                  {r.sub && <span className="text-[13px] leading-snug text-drift-muted">{r.sub}</span>}
                </span>
                {r.opens && (
                  <span aria-hidden="true" className="shrink-0 text-drift-muted">
                    ›
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </SlideUpOverlay>
  )
}
