/**
 * Folha "chegou por" (aba Contágio): explica por que o post chegou e
 * oferece o gesto local "não trazer mais por X" para cada pessoa que o
 * trouxe. O gesto corta as recomendações de X (os DRIFTs dele param de
 * trazer post) e dá ao SINK e à denúncia de X o peso de quem o leitor só
 * segue; os posts que X escreve continuam chegando. Fica no aparelho;
 * desfaz aqui mesmo ("desfazer") ou em Configurações › Pessoas e listas › Não
 * trazem.
 *
 * Por quê: na simulação, com denúncia em só 10% dos spams vistos, a isca
 * vai a 12%; este gesto usado em 20% das vezes a segura (spec §4.8). É o
 * jeito de dizer "esse contato me traz lixo" sem denunciar post honesto e
 * sem deixar de seguir em público.
 */

import { useEffect, useRef, useState } from 'react'
import { SlideUpOverlay } from '../UI/SlideUpOverlay'
import { setNoBring } from '../../lib/contagion-data'
import { holdFeed, invalidateFeed } from '../../lib/feed'
import { PersonNameKey } from './ContagionViaChip'
import { useSheetEscape } from './useSheetEscape'

// v3.1: mesma família visual da 02c (Por que está aqui) — sem caixa-alta
// forçada, alvos de 48 px.
const BTN =
  'flex min-h-12 items-center justify-center rounded-xl border border-drift-line bg-drift-surface px-4 text-[15px] font-semibold text-drift-text transition-colors hover:bg-drift-surf2 focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text disabled:opacity-40'

export function ContagionViaSheet({ vias, onClose }: { vias: readonly string[]; onClose: () => void }) {
  const [done, setDone] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState<string | null>(null)
  const [changed, setChanged] = useState(false)
  // Última ação: o botão da linha troca (o tocado some), então o foco vai
  // para o novo botão da mesma linha, e o leitor de tela ouve o resultado.
  const [last, setLast] = useState<{ pub: string; cut: boolean } | null>(null)
  const buttons = useRef(new Map<string, HTMLButtonElement>())

  // A lista não se mexe com a folha aberta: um evento do relay que
  // recalculasse a aba tiraria o post — e esta folha, que mora no card
  // dele — da tela no meio da ação. Os refreshes pedidos rodam ao fechar.
  useEffect(() => holdFeed(), [])

  // Só quando a ação muda (não a cada renderização): não rouba o foco de
  // quem já foi para outro lugar da folha.
  useEffect(() => {
    if (last) buttons.current.get(last.pub)?.focus()
  }, [last])

  const keep = (pub: string) => (el: HTMLButtonElement | null) => {
    if (el) buttons.current.set(pub, el)
    else buttons.current.delete(pub)
  }

  async function toggle(pub: string, cut: boolean) {
    if (busy) return
    setBusy(pub)
    try {
      await setNoBring(pub, cut)
      setChanged(true)
      setDone((d) => {
        const next = new Set(d)
        if (cut) next.add(pub)
        else next.delete(pub)
        return next
      })
      setLast({ pub, cut })
    } finally {
      setBusy(null)
    }
  }

  function close() {
    if (changed) invalidateFeed()
    onClose()
  }
  useSheetEscape(close)

  const many = vias.length > 1
  return (
    <SlideUpOverlay variant="bottom-sheet" dragToDismiss dragHandleVisible onClose={close} ariaLabel="Chegou por">
      <div className="px-4 pb-[max(16px,env(safe-area-inset-bottom))] font-sans" data-testid="via-sheet">
        <h2 className="font-display text-[22px] font-bold tracking-head text-drift-text">Chegou por</h2>
        <p className="mt-1 text-[14px] leading-snug text-drift-body">
          {many ? 'Estas pessoas deram drift' : 'Esta pessoa deu drift'} neste post, e você segue{' '}
          {many ? 'elas' : 'ela'}. Por isso ele chegou até você.
        </p>
        <ul className="mt-3 flex flex-col gap-2">
          {vias.map((pub) => (
            <li key={pub} className="rounded-xl border border-drift-line bg-drift-surface px-3 py-2.5">
              <span className="flex min-w-0 text-[15px] font-semibold text-drift-text">
                <PersonNameKey pub={pub} />
              </span>
              {done.has(pub) ? (
                <span className="mt-2 flex items-center justify-between gap-3">
                  <span className="text-[14px] text-drift-body">Não traz mais posts para você</span>
                  <button
                    type="button"
                    ref={keep(pub)}
                    disabled={busy !== null}
                    onClick={() => void toggle(pub, false)}
                    className={BTN}
                  >
                    Desfazer
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  ref={keep(pub)}
                  disabled={busy !== null}
                  onClick={() => void toggle(pub, true)}
                  className={`${BTN} mt-2 w-full py-2 text-center`}
                >
                  <span className="min-w-0">
                    Não trazer mais por <PersonNameKey pub={pub} />
                  </span>
                </button>
              )}
            </li>
          ))}
        </ul>
        {/* sempre montada: região que nasce com texto não é anunciada */}
        <p role="status" className="sr-only">
          {last &&
            (last.cut ? (
              <>
                Pronto: <PersonNameKey pub={last.pub} /> não traz mais posts para a sua aba Boca a boca
              </>
            ) : (
              <>
                Desfeito: <PersonNameKey pub={last.pub} /> volta a trazer posts para a sua aba Boca a boca
              </>
            ))}
        </p>
        <p className="mt-3 text-[13px] leading-[1.45] text-drift-muted">
          Os posts que {many ? 'essas pessoas escrevem' : 'essa pessoa escreve'} continuam aparecendo. Só param
          de chegar, por {many ? 'elas' : 'ela'}, posts de outras pessoas na aba Boca a boca, e o Sink e a
          denúncia {many ? 'delas' : 'dela'} passam a pesar como os de quem você só segue. Fica neste aparelho.
          Dá para desfazer aqui ou em Configurações › Pessoas e listas › Não trazem. Se o post é spam ou
          golpe, denuncie pelo menu ⋯.
        </p>
        <button type="button" onClick={close} className={`${BTN} mt-3 w-full`}>
          Fechar
        </button>
      </div>
    </SlideUpOverlay>
  )
}
