/**
 * AppearanceCard — Aparência (v3.1): tema e tela/teclado.
 *
 * Temas v3.1: Sistema (padrão), Claro e Escuro, cada um numa linha com
 * amostra de cor e nome. Tocar aplica na hora (`applyTheme`) e grava
 * (`theme_id`). Tema é decisão local: não vai para a rede nem muda a
 * ordem dos posts.
 *
 * Rodada 2 (F5): saiu o interruptor da onda de água ao segurar. O segurar do
 * card não tem mais a gota; a preferência antiga é ignorada sem erro.
 */

import { setPref, usePrefsStore } from '../../lib/prefs'
import { applyTheme, THEME_IDS, THEME_META, type ThemeId } from '../../lib/theme'
import { FullPageCard } from '../UI/FullPageCard'
import { Icon } from '../Brand/Brand'
import { Group, Note, Row, ToggleRow } from './v31-ui'

interface CardProps {
  onClose: () => void
}

export function AppearanceCard({ onClose }: CardProps) {
  const current = usePrefsStore((s) => s.theme_id)
  const compactMode = usePrefsStore((s) => s.compact_mode)
  const keyboardShortcuts = usePrefsStore((s) => s.keyboard_shortcuts)

  function handleSelect(id: ThemeId) {
    if (id === current) return
    // Aplica na hora (setAttribute no <html>) e grava depois.
    applyTheme(id)
    void setPref('theme_id', id)
  }

  return (
    <FullPageCard onClose={onClose} title="Aparência" ariaLabel="Aparência">
      <div className="pb-8 font-sans">
        <Group title="Tema" className="!mt-1">
          {THEME_IDS.map((id) => {
            const meta = THEME_META[id]
            const on = current === id
            return (
              <Row
                key={id}
                label={
                  <span className="flex items-center gap-3">
                    <ThemeSwatch themeId={id} />
                    {meta.name}
                  </span>
                }
                sub={meta.tagline}
                right={on ? <Icon name="check" size={20} className="text-drift-text" /> : ''}
                onClick={() => handleSelect(id)}
                ariaLabel={`${meta.name}${on ? ', em uso' : ''}`}
                testId={`theme-${id}`}
              />
            )
          })}
        </Group>
        <Note>O tema fica só neste aparelho. Não vai para a rede e não muda como os outros veem você.</Note>

        <Group title="Tela e teclado">
          <ToggleRow
            label="Modo compacto"
            sub="Esconde o topo e a barra de baixo no feed."
            checked={compactMode}
            onChange={(v) => void setPref('compact_mode', v)}
          />
          <ToggleRow
            label="Atalhos de teclado"
            sub="D dá Drift e S dá Sink, sempre com Enter para confirmar. Setas navegam."
            checked={keyboardShortcuts}
            onChange={(v) => void setPref('keyboard_shortcuts', v)}
          />
        </Group>
      </div>
    </FullPageCard>
  )
}

/**
 * Amostra do tema: círculo com o fundo e o texto daquele tema (Sistema
 * mostra metade clara, metade escura). Usa `data-theme` no escopo para
 * ler as variáveis do tema sem aplicá-lo à página.
 */
function ThemeSwatch({ themeId }: { themeId: ThemeId }) {
  if (themeId === 'sistema') {
    return (
      <span aria-hidden="true" className="flex h-7 w-7 shrink-0 overflow-hidden rounded-full ring-1 ring-inset ring-drift-line">
        <span data-theme="claro" className="h-full w-1/2 bg-drift-bg" />
        <span data-theme="escuro" className="h-full w-1/2 bg-drift-bg" />
      </span>
    )
  }
  return (
    <span
      aria-hidden="true"
      data-theme={themeId}
      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-drift-bg ring-1 ring-inset ring-drift-line"
    >
      <span className="h-2.5 w-2.5 rounded-full bg-drift-text" />
    </span>
  )
}
