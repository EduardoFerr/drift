/**
 * Caminho deste post · Anéis (v3.1 06b). Origem no centro; cada pessoa a uma
 * distância proporcional ao tempo desde a publicação (anéis em T/9, T/3, T).
 * Ângulos por subárvore (árvore radial), determinísticos.
 *
 * Ponto cheio = espalhou (tamanho = quantas pessoas a partir dela).
 * Ponto vazado = conversou sem espalhar. Sink não existe aqui.
 */

import { formatDuration, type PostPath } from '../../lib/post-path'

export const RINGS_W = 320

const INK = 'var(--drift-text)'
const LINE = 'var(--drift-line, var(--drift-border))'
const MUTED = 'var(--drift-muted)'
const BG = 'var(--drift-surface)'
const RED = 'var(--drift-red, var(--drift-accent))'
const RED_TEXT = 'var(--drift-accent)'

const RING_R = [46, 92, 140] as const

/** Raio para um tempo `dt` (s) dado o total `T`: anéis em T/9, T/3, T. */
export function ringRadius(dt: number, T: number): number {
  if (T <= 0) return RING_R[2]
  const a = T / 9, b = T / 3
  if (dt <= a) return (dt / a) * RING_R[0]
  if (dt <= b) return RING_R[0] + ((dt - a) / (b - a)) * (RING_R[1] - RING_R[0])
  return RING_R[1] + (Math.min(dt, T) - b) / (T - b) * (RING_R[2] - RING_R[1])
}

function shortDur(sec: number): string {
  if (sec < 3600) return `${Math.max(1, Math.round(sec / 60))} min`
  if (sec < 48 * 3600) return `${Math.round(sec / 3600)} h`
  return `${Math.round(sec / 86400)} d`
}

export function PathRings({ path, cursorSec }: { path: PostPath; cursorSec: number }) {
  const c = RINGS_W / 2
  const T = Math.max(60, path.durationSec)
  const n = path.people.length
  // Peso de cada nó = 1 + filhos (inclui quem conversou) para dividir ângulo.
  const children: number[][] = path.people.map(() => [])
  path.people.forEach((p, i) => { if (p.parent !== null) children[p.parent]!.push(i) })
  const weight = new Array<number>(n).fill(0)
  for (let i = n - 1; i >= 0; i--) weight[i] = 1 + children[i]!.reduce((s, k) => s + weight[k]!, 0)
  const angle = new Array<number>(n).fill(0)
  const assign = (i: number, from: number, to: number) => {
    angle[i] = (from + to) / 2
    let a = from
    const total = children[i]!.reduce((s, k) => s + weight[k]!, 0) || 1
    for (const k of children[i]!) {
      const span = ((to - from) * weight[k]!) / total
      assign(k, a, a + span)
      a += span
    }
  }
  assign(0, -Math.PI / 2, (3 * Math.PI) / 2)

  const pos = path.people.map((p, i) => {
    if (i === 0) return [c, c] as const
    const r = Math.max(18, ringRadius(p.at - path.startAt, T))
    return [c + Math.cos(angle[i]!) * r, c + Math.sin(angle[i]!) * r] as const
  })
  const visible = (i: number) => path.people[i]!.at - path.startAt <= cursorSec + 1e-6
  const ringLabels = [T / 9, T / 3, T].map(shortDur)
  const ringLabelPos = RING_R.map((r, i) => {
    const a = ([300, 72, 72][i]! * Math.PI) / 180
    return [c + Math.cos(a) * r - 6, c + Math.sin(a) * r + 4] as const
  })
  // Nomes de lugar sem sobreposição: 1ª pessoa de cada lugar, maiores
  // primeiro; à direita, senão à esquerda, senão sem nome (a linha do tempo
  // tem todos).
  const boxes: Array<[number, number, number, number]> = ringLabelPos.map(([x, y], i) => [x - 2, y - 11, x + ringLabels[i]!.length * 7 + 2, y + 3])
  if (path.people[0]!.place) boxes.push([c + 14, c - 9, c + 18 + path.people[0]!.place.label.length * 7, c + 7])
  const labelAt = new Map<number, { x: number; anchor: 'start' | 'end' }>()
  const seenPlace = new Set<string>()
  const candidates = path.people
    .map((p, i) => ({ p, i }))
    .filter(({ p, i }) => {
      if (i === 0 || p.role !== 'spread' || !p.place || seenPlace.has(p.place.key) || p.place.key === path.people[0]!.place?.key) return false
      seenPlace.add(p.place.key)
      return true
    })
    .sort((a, b) => b.p.descendants - a.p.descendants || a.i - b.i)
  for (const { p, i } of candidates) {
    const [x, y] = pos[i]!
    const r = 3.5 + Math.min(6, p.descendants) * 1.3
    const w = p.place!.label.length * 7 + 4
    for (const t of [{ x0: x + r + 5, lx: x + r + 5, anchor: 'start' as const }, { x0: x - r - 5 - w, lx: x - r - 5, anchor: 'end' as const }]) {
      const box: [number, number, number, number] = [t.x0, y - 9, t.x0 + w, y + 7]
      if (box[0] < 2 || box[2] > RINGS_W - 2) continue
      if (boxes.some((b) => b[0] < box[2] && box[0] < b[2] && b[1] < box[3] && box[1] < b[3])) continue
      boxes.push(box)
      labelAt.set(i, { x: t.lx, anchor: t.anchor })
      break
    }
  }
  const origin = path.people[0]!

  return (
    <svg viewBox={`0 0 ${RINGS_W} ${RINGS_W}`} width="100%" className="block h-auto w-full" role="img" aria-label={`Anéis do caminho: ${path.spreaderCount} pessoas espalharam em ${formatDuration(path.durationSec)}.`} data-testid="path-rings">
      <g aria-hidden="true">
        {RING_R.map((r, i) => (
          <circle key={r} cx={c} cy={c} r={r} fill="none" stroke={LINE} strokeWidth={1} strokeDasharray={i === 2 ? undefined : '3 4'} />
        ))}
        {path.people.map((p, i) => {
          if (p.parent === null || !visible(i)) return null
          const [x1, y1] = pos[p.parent]!, [x2, y2] = pos[i]!
          const direct = p.parent === 0 && p.role === 'spread'
          return (
            <path key={`e${i}`} d={`M${x1} ${y1}L${x2} ${y2}`} stroke={direct ? INK : MUTED} strokeWidth={direct ? 2.4 : 1.6} strokeLinecap="round" strokeDasharray={p.role === 'talk' ? '2 3' : undefined} />
          )
        })}
        {path.people.map((p, i) => {
          if (i === 0 || !visible(i)) return null
          const [x, y] = pos[i]!
          if (p.role === 'talk') {
            return <circle key={`n${i}`} cx={x} cy={y} r={3.4} fill={BG} stroke={INK} strokeWidth={1.6} data-role="talk" />
          }
          const r = 3.5 + Math.min(6, p.descendants) * 1.3
          return (
            <g key={`n${i}`} data-role="spread">
              <circle cx={x} cy={y} r={r} fill={INK} />
              {labelAt.has(i) && p.place && (
                <text x={labelAt.get(i)!.x} y={y + 4} textAnchor={labelAt.get(i)!.anchor} fill={INK} stroke={BG} strokeWidth={6} strokeLinejoin="round" paintOrder="stroke" className="font-sans text-[12px] font-semibold">
                  {p.place.label}
                </text>
              )}
            </g>
          )
        })}
        {RING_R.map((r, i) => {
          const [lx, ly] = ringLabelPos[i]!
          return (
            <text key={`l${r}`} x={lx} y={ly} fill={MUTED} stroke={BG} strokeWidth={5} paintOrder="stroke" className="font-sans text-[12px] font-semibold">
              {ringLabels[i]}
            </text>
          )
        })}
        <circle cx={c} cy={c} r={12} fill={BG} stroke={RED} strokeWidth={2} />
        <circle cx={c} cy={c} r={7.5} fill={RED} data-role="origin" />
        {origin.place && (
          <text x={c + 16} y={c + 4} fill={RED_TEXT} stroke={BG} strokeWidth={4} paintOrder="stroke" className="font-sans text-[12px] font-bold">
            {origin.place.label}
          </text>
        )}
      </g>
    </svg>
  )
}
