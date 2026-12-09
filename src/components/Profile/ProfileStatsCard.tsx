/**
 * Estatísticas do perfil (v3.1 · tela 16e) — só para o próprio perfil.
 *
 * Alcance em pessoas e cidades, por semana, e o peso na rede explicado.
 * Tudo calculado do banco local. Sem número de sink em lugar nenhum.
 * Cidades: só de quem escolheu mostrar o local; com menos de 3 pessoas
 * a cidade some e a contagem vai para o país (k-anonimato).
 */
import { useEffect, useState } from 'react'
import { FullPageCard } from '../UI/FullPageCard'
import { useUserWeight } from '../../hooks/useUserWeight'
import { Card, fmtDec, fmtInt } from '../Settings/v31-ui'
import { WEEKS, loadStats16e, type Stats16e } from './profile-data'
import { plural } from '../../lib/post-path'
import type { DriftIdentity } from '../../types/drift'

export interface ProfileStatsCardProps {
  identity: DriftIdentity
  onClose: () => void
}

export function ProfileStatsCard({ identity, onClose }: ProfileStatsCardProps) {
  const pub = identity.npub
  const weight = useUserWeight(pub)
  const [stats, setStats] = useState<Stats16e | null>(null)

  useEffect(() => {
    let cancelled = false
    void loadStats16e(pub)
      .then((s) => {
        if (!cancelled) setStats(s)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [pub])

  const weekly = stats?.weekly ?? Array.from({ length: WEEKS }, () => 0)
  const maxWeek = Math.max(1, ...weekly)
  const places = stats?.places ?? []
  const maxPlace = Math.max(1, ...places.map((p) => p.people))

  return (
    <FullPageCard onClose={onClose} title="Estatísticas" ariaLabel="Estatísticas do perfil">
      <div className="pb-8 font-sans">
        <div className="mx-4 flex gap-2.5 border-b border-drift-line pb-3.5">
          <StatBig n={stats?.posts ?? null} one="post" many="posts" />
          <StatBig n={stats?.spreaders ?? null} one="pessoa espalhou" many="pessoas espalharam" />
          <StatBig n={stats?.cities ?? null} one="cidade, só de quem mostra" many="cidades, só de quem mostra" />
        </div>

        <Card className="mx-3 mt-3.5 p-3.5">
          <h3 className="text-[14px] font-semibold text-drift-text">Pessoas que espalharam, por semana</h3>
          <div className="mt-3 flex h-24 items-end gap-1.5" role="img" aria-label={`Por semana: ${weekly.join(', ')}`}>
            {weekly.map((n, i) => (
              <div
                key={i}
                className={`flex-1 rounded-t-[3px] ${i === weekly.length - 1 ? 'bg-drift-text' : 'bg-drift-line'}`}
                style={{ height: `${Math.max(4, (n / maxWeek) * 100)}%` }}
              />
            ))}
          </div>
          <div className="mt-1.5 flex justify-between text-[12px] text-drift-muted">
            <span>há {WEEKS} semanas</span>
            <span>
              esta semana · <span className="font-mono">{fmtInt(weekly[weekly.length - 1] ?? 0)}</span>
            </span>
          </div>
        </Card>

        <Card className="mx-3 mt-3 p-3.5">
          <h3 className="text-[14px] font-semibold text-drift-text">Cidades onde seus posts mais pegaram</h3>
          <p className="mt-0.5 text-[12px] leading-[1.45] text-drift-muted">
            Só quem escolheu mostrar o local; menos de 3 pessoas vai para o país
          </p>
          {places.length === 0 ? (
            <p className="mt-3 text-[13px] text-drift-muted">Ainda não há lugares com gente suficiente.</p>
          ) : (
            <ul className="mt-3 space-y-2.5">
              {places.map((p) => (
                <li key={p.name}>
                  <div className="flex justify-between text-[13px] text-drift-text">
                    <span className="truncate">{p.name}</span>
                    <span className="font-mono">{fmtInt(p.people)}</span>
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-drift-surf2">
                    <div className="h-full rounded-full bg-drift-text" style={{ width: `${(p.people / maxPlace) * 100}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="mx-3 mt-3 p-3.5">
          <div className="flex items-baseline justify-between">
            <span className="text-[14px] font-semibold text-drift-text">Seu peso na rede</span>
            <b className="font-mono text-[18px] font-semibold text-drift-text">{fmtDec(weight.weight)}</b>
          </div>
          <p className="mt-1.5 text-[13px] leading-[1.5] text-drift-body">
            Antiguidade: <span className="font-mono">{fmtDec(weight.antiquity)}</span> de 40 (semanas desde a âncora
            no Bitcoin). Engajamento: <span className="font-mono">{fmtDec(weight.engagement)}</span> de 60, pelo peso de
            quem deu drift e conversou. Denúncias confirmadas e dias sem atividade descontam.
          </p>
        </Card>
      </div>
    </FullPageCard>
  )
}

/** Número + rótulo; `one` quando n = 1 ("1 post"), `many` no resto. */
function StatBig({ n, one, many }: { n: number | null; one: string; many: string }) {
  return (
    <div className="min-w-0 flex-1">
      <div className="font-mono text-[22px] font-semibold text-drift-text">{n === null ? '…' : fmtInt(n)}</div>
      <div className="mt-0.5 text-[12px] leading-[1.3] text-drift-muted">{plural(n ?? 0, one, many)}</div>
    </div>
  )
}
