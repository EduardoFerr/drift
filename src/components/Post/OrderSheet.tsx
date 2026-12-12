/**
 * "Como este post foi ordenado" (de-para v3.1 F18, tela 02b).
 *
 * Substitui a pílula DERIVA do topo. Mostra a fórmula pública e os termos
 * que o usuário pode conferir: quantas pessoas deram drift, quanta
 * conversa, a idade. Nunca mostra o número de sinks nem o valor final do
 * score — com o final daria para calcular o sink.
 */
import { decayDivisor } from '../../lib/scoring'
import { scaledSec } from '../../config/time-scale'
import { FullPageCard } from '../UI/FullPageCard'

export interface OrderTerms {
  spreads: number
  comments: number
  createdAt: number
  now: number
}

export function orderTerms(t: OrderTerms) {
  const ageHours = Math.max(0, (t.now - t.createdAt) / scaledSec(3600))
  return {
    drift: t.spreads,
    conversa: t.comments,
    idadeHoras: ageHours,
    divisor: decayDivisor(ageHours),
  }
}

const fmt = (n: number, d = 0) => n.toLocaleString('pt-BR', { maximumFractionDigits: d, minimumFractionDigits: d })

export function OrderSheet({ terms, onClose }: { terms: OrderTerms; onClose: () => void }) {
  const o = orderTerms(terms)
  return (
    <FullPageCard onClose={onClose} title="Como este post foi ordenado" ariaLabel="como este post foi ordenado">
      <div className="space-y-4 px-4 py-5 text-[15px] text-drift-text" data-testid="order-sheet">
        <p className="text-drift-body">
          A ordem é a mesma para todo mundo e qualquer pessoa pode refazer a conta.
        </p>
        <div className="rounded-2xl border border-drift-border/40 bg-drift-surface px-4 py-4 text-center">
          <div className="text-[15px]">drift − 0,3 × sink + conversa</div>
          <div className="mx-auto my-1 h-px w-3/4 bg-drift-text" aria-hidden="true" />
          <div className="text-[15px]">(horas + 2)<sup>1,5</sup></div>
        </div>
        <dl className="divide-y divide-drift-border/40 rounded-2xl border border-drift-border/40 bg-drift-surface">
          <div className="flex min-h-11 items-center justify-between px-4">
            <dt>Drift</dt>
            <dd><span className="font-sans">{fmt(o.drift)}</span> {o.drift === 1 ? 'pessoa' : 'pessoas'}</dd>
          </div>
          <div className="flex min-h-11 items-center justify-between px-4">
            <dt>Conversa</dt>
            <dd><span className="font-sans">{fmt(o.conversa)}</span> {o.conversa === 1 ? 'comentário' : 'comentários'}</dd>
          </div>
          <div className="flex min-h-11 items-center justify-between px-4">
            <dt>Idade</dt>
            <dd><span className="font-sans">{fmt(o.idadeHoras, 1)}</span> h</dd>
          </div>
        </dl>
        <p className="text-[13px] text-drift-muted">
          Cada drift pesa pelo histórico de quem deu. Sinks são públicos na rede, mas o app não
          os soma na tela; por isso o valor final também não aparece.
        </p>
      </div>
    </FullPageCard>
  )
}
