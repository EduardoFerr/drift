/**
 * FeedTabs — seletor de aba do feed (Global / Seguindo / Em alta / Contágio).
 *
 * V_pre0 extraiu de App.tsx; V3.2 (reskin) adicionou indicator slide
 * elastic + paleta v0.7. V_2026-05-17 (HIMYM consenso 4/4) remove o
 * botão refresh manual do header — substituído por:
 *   1. tap-on-active-tab → refresh + scroll-to-top + markFeedSeen
 *      (pattern dominante 2026 — Twitter/Bluesky/Threads/Instagram)
 *   2. invalidateFeed() automático debounced 150ms via onNostrEvent
 *   3. dot indicator chartreuse nas tabs como sinal de "tem novo"
 *
 * Rationale arquitetural (Ted): refreshFeed() faz a MESMA query SQLite
 * que invalidateFeed() já dispara — único delta real é markFeedSeen(),
 * agora wired no tap-active-tab.
 */

// `m` é o primitive leve do framer-motion (LazyMotion). Features via main.tsx.
import { markFeedSeen, refreshFeed, setFeedTab, useFeedStore } from '../../lib/feed'

type FeedTab = 'global' | 'following' | 'trending' | 'contagio'

export interface FeedTabsProps {
  /**
   * Callback opcional disparado quando user toca na tab que JÁ está
   * ativa — gesto "voltar pro topo" (Twitter/Bluesky pattern).
   * App.tsx usa pra resetar `idxByTab[tab]` pra 0. Manifesto §24:
   * default é preservar posição por tab; este gesto é opt-in explícito.
   *
   * V_2026-05-17: tap-active-tab agora também faz refresh + markFeedSeen
   * (substitui botão refresh manual removido).
   */
  onActiveTabTap?: () => void
}

export function FeedTabs({ onActiveTabTap }: FeedTabsProps = {}) {
  const tab = useFeedStore((s) => s.tab)
  const unseenByTab = useFeedStore((s) => s.unseenByTab)

  /**
   * Click handler pra cada tab. Se já é ativa, dispara o combo
   * "refresh + clear unseen + scroll-to-top". Senão, troca pra essa tab
   * (setFeedTab já faz refresh internamente).
   */
  function handleTabClick(targetTab: FeedTab) {
    if (targetTab === tab) {
      void refreshFeed()
      markFeedSeen()
      onActiveTabTap?.()
    } else {
      void setFeedTab(targetTab)
    }
  }

  // v3.1: nomes públicos em português e capitalizados. "Contágio" é
  // nome interno; a aba se chama "Boca a boca".
  const tabs: { id: FeedTab; label: string; hint?: string }[] = [
    { id: 'global', label: 'Global' },
    { id: 'following', label: 'Seguindo' },
    { id: 'trending', label: 'Em alta' },
    { id: 'contagio', label: 'Boca a boca', hint: 'o que chegou pelas pessoas que você segue' },
  ]

  return (
    <div
      className="flex items-stretch gap-4 overflow-x-auto px-4 font-sans text-[14px] font-semibold [scrollbar-width:none]"
      role="tablist"
      aria-label="feed"
    >
      {tabs.map((t) => (
        <FeedTabBtn
          key={t.id}
          active={tab === t.id}
          unseen={tab === t.id ? 0 : unseenByTab[t.id]}
          onClick={() => handleTabClick(t.id)}
          title={
            tab === t.id
              ? 'tocar de novo: atualizar e voltar ao primeiro'
              : [
                  t.hint,
                  unseenByTab[t.id] > 0 && `${unseenByTab[t.id]} ${unseenByTab[t.id] === 1 ? 'novo' : 'novos'}`,
                ].filter(Boolean).join(' · ') || undefined
          }
          label={t.label}
        />
      ))}
    </div>
  )
}

function FeedTabBtn({
  active,
  unseen = 0,
  onClick,
  label,
  title,
}: {
  active: boolean
  /** Count de posts novos na tab (qualquer tab — ativa ou não). */
  unseen?: number
  onClick: () => void
  label: string
  title?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      role="tab"
      aria-selected={active}
      // Nome explícito "Global, 2 novos": com o sr-only absoluto o Chromium
      // montava "Global , 2 novos" (espaço antes da vírgula).
      aria-label={unseen > 0 && !active ? `${label}, ${unseen} ${unseen === 1 ? 'novo' : 'novos'}` : undefined}
      className={`relative inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center whitespace-nowrap transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-drift-text ${
        active ? 'text-drift-text' : 'text-drift-muted hover:text-drift-text'
      }`}
    >
      {label}
      {/* aba ativa: sublinhado de 2 px na cor do texto */}
      {active && (
        <span aria-hidden="true" className="absolute inset-x-0 bottom-1.5 h-[2px] bg-drift-text" />
      )}
      {/* ponto de não vistos: nunca na aba ativa */}
      {unseen > 0 && !active && (
        <span aria-hidden="true" className="absolute -right-[7px] top-3 h-1.5 w-1.5 rounded-full bg-drift-text" />
      )}
    </button>
  )
}

export type { FeedTab }
