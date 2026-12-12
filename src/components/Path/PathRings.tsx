/**
 * Caminho deste post · Anéis (v3.1 06b). Origem no centro; cada pessoa a uma
 * distância proporcional ao tempo desde a publicação (anéis em T/9, T/3, T).
 * Ângulos por subárvore (árvore radial), determinísticos.
 *
 * Ponto cheio = espalhou (tamanho = quantas pessoas a partir dela).
 * Ponto vazado = conversou sem espalhar. Sink não existe aqui.
 *
 * Escala: `pathSpanSec` (post-path.ts) — da publicação ao último
 * acontecimento (incluindo quem só conversou) e, sem ninguém espalhando,
 * até agora. Antes era só até o último Drift (mín. 1 min): um post de 29 h
 * sem ninguém virava "0 min — 1 min" e o ponto vazado ficava fora da escala.
 */

import { pathSpanSec, ringsAriaLabel, type PostPath } from '../../lib/post-path'
import { FAINT_ALPHA } from '../../lib/map-color'
import { appElapsed } from '../../config/time-scale'

export const RINGS_W = 320

const INK = 'var(--drift-text)'
const LINE = 'var(--drift-line, var(--drift-border))'
const MUTED = 'var(--drift-muted)'
const BG = 'var(--drift-surface)'
const RED = 'var(--drift-red, var(--drift-accent))'
const RED_TEXT = 'var(--drift-accent)'

const RING_R = [46, 92, 140] as const
/** Folga (unidades do viewBox) entre o rótulo de um anel e um nome de lugar. */
const RING_LABEL_PAD = 8
/** Largura do texto em Inter 600 12px (~7,4 por letra). */
const textW = (t: string) => t.length * 7.4

/** Raio para um tempo `dt` (s) dado o total `T`: anéis em T/9, T/3, T. */
export function ringRadius(dtRaw: number, T: number): number {
  if (T <= 0) return RING_R[2]
  const dt = Math.max(0, dtRaw)
  const a = T / 9, b = T / 3
  if (dt <= a) return (dt / a) * RING_R[0]
  if (dt <= b) return RING_R[0] + ((dt - a) / (b - a)) * (RING_R[1] - RING_R[0])
  return RING_R[1] + (Math.min(dt, T) - b) / (T - b) * (RING_R[2] - RING_R[1])
}

/**
 * Duração curta para rótulos: "20 s", "3 min", "4 h", "3 d". Abaixo de 1 min
 * usa segundos (como players e Strava), para não virar "1 min" três vezes.
 */
export function shortDur(sec: number): string {
  // Duração exibida em tempo do APP (= real com escala 1; config/time-scale.ts).
  const s = Math.max(0, Math.round(appElapsed(sec)))
  if (s < 60) return `${s} s`
  const min = Math.round(s / 60)
  if (min < 60) return `${min} min`
  const h = Math.round(s / 3600)
  if (h < 48) return `${h} h`
  return `${Math.round(s / 86400)} d`
}

/**
 * Rótulos dos anéis (T/9, T/3, T). Rótulo igual ao do anel de fora é
 * escondido (string vazia): "1 min, 1 min, 3 min" vira "20 s, 1 min, 3 min",
 * e o que ainda repetir some.
 */
export function ringLabelTexts(T: number): [string, string, string] {
  const raw = [T / 9, T / 3, T].map(shortDur)
  return [raw[0] === raw[1] ? '' : raw[0]!, raw[1] === raw[2] ? '' : raw[1]!, raw[2]!]
}

/** Unidade do total, usada nos dois extremos do eixo: "0 min … 3 min", "0 h … 35 h". */
export function axisLabels(T: number): [string, string] {
  const end = shortDur(T)
  const unit = end.slice(end.indexOf(' ') + 1)
  return [`0 ${unit}`, end]
}

/** Escala T (s) dos Anéis e da barra de tempo; nunca menos de 1 min. */
export function ringsScaleSec(path: PostPath, nowSec?: number): number {
  return Math.max(60, pathSpanSec(path, nowSec))
}

export function PathRings({ path: countPath, drawPath, cursorSec, spanSec, nowSec }: {
  /** Caminho de quem conta: escala e leitura de tela. */
  path: PostPath
  /**
   * Caminho do desenho, com os Drifts de conta nova (de-para 2026-12-11):
   * ponto e linha claros, como no Mapa. Padrão: `path`.
   */
  drawPath?: PostPath
  cursorSec: number
  /** Escala T (s); padrão `ringsScaleSec(path, nowSec)`. */
  spanSec?: number
  nowSec?: number
}) {
  const c = RINGS_W / 2
  const T = spanSec ?? ringsScaleSec(countPath, nowSec)
  const path = drawPath ?? countPath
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
  // Barra no fim: tudo aparece (conta nova depois do último Drift que conta
  // fica no anel de fora — a escala é só de quem conta).
  const visible = (i: number) => path.people[i]!.at - path.startAt <= cursorSec + 1e-6 || cursorSec >= T - 1e-6
  const ringLabels = ringLabelTexts(T)
  const ringLabelPos = RING_R.map((r, i) => {
    const a = ([300, 72, 72][i]! * Math.PI) / 180
    return [c + Math.cos(a) * r - 6, c + Math.sin(a) * r + 4] as const
  })
  // Nomes de lugar sem sobreposição: 1ª pessoa de cada lugar, maiores
  // primeiro; à direita, senão à esquerda, senão sem nome (a linha do tempo
  // tem todos). Medidas reais do texto (Inter 600 12px: ~7,4 por letra,
  // 15 acima e 6 abaixo da linha de base, mais o contorno). Os rótulos dos
  // anéis entram com folga de RING_LABEL_PAD, para um nome não encostar no
  // "4 h" e os dois lerem como um só.
  const boxes: Array<[number, number, number, number]> = ringLabelPos
    .map(([x, y], i) => [x, y, ringLabels[i]!] as const)
    .filter(([, , t]) => t !== '')
    .map(([x, y, t]) => [x - 3 - RING_LABEL_PAD, y - 15 - RING_LABEL_PAD / 2, x + textW(t) + 3 + RING_LABEL_PAD, y + 6 + RING_LABEL_PAD / 2])
  if (path.people[0]!.place) boxes.push([c + 13, c - 11, c + 19 + textW(path.people[0]!.place.label), c + 10])
  // Raio desenhado de cada ponto (o da origem conta o anel vermelho). Um
  // nome não cobre ponto de ninguém: caixa que toca um círculo é recusada
  // (exercício em produção, 2026-12-11: "Portugal" cobria um ponto claro).
  const nodeR = (i: number): number => {
    const p = path.people[i]!
    if (i === 0) return 12
    if (p.role === 'talk') return 4.2
    if (p.faint) return p.talked ? 7.1 : 3.5
    return 3.5 + Math.min(6, p.descendants) * 1.3
  }
  const hitsNode = (box: readonly [number, number, number, number], self: number) =>
    pos.some(([x, y], j) => {
      if (j === self) return false
      const r = nodeR(j) + 1
      const dx = x - Math.max(box[0], Math.min(x, box[2])), dy = y - Math.max(box[1], Math.min(y, box[3]))
      return dx * dx + dy * dy < r * r
    })
  const labelAt = new Map<number, { x: number; y: number; anchor: 'start' | 'end' }>()
  const seenPlace = new Set<string>()
  const candidates = path.people
    .map((p, i) => ({ p, i }))
    .filter(({ p, i }) => {
      if (i === 0 || p.role !== 'spread' || !p.place || seenPlace.has(p.place.key) || p.place.key === path.people[0]!.place?.key) return false
      seenPlace.add(p.place.key)
      return true
    })
    // Quem conta tem prioridade no nome; conta nova depois.
    .sort((a, b) => Number(!!a.p.faint) - Number(!!b.p.faint) || b.p.descendants - a.p.descendants || a.i - b.i)
  for (const { p, i } of candidates) {
    const [x, y] = pos[i]!
    const r = nodeR(i)
    const w = textW(p.place!.label) + 6
    // À direita, à esquerda; depois as mesmas um pouco acima e abaixo
    // (o nome ainda lê como do ponto, e escapa do vizinho).
    const sides = [{ x0: x + r + 2, lx: x + r + 5, anchor: 'start' as const }, { x0: x - r - 2 - w, lx: x - r - 5, anchor: 'end' as const }]
    for (const t of [0, -12, 12].flatMap((dy) => sides.map((sd) => ({ ...sd, dy })))) {
      // texto em y + 4 + dy: caixa de y + dy − 11 a y + dy + 10 (com o contorno de 6).
      const box: [number, number, number, number] = [t.x0, y + t.dy - 11, t.x0 + w, y + t.dy + 10]
      if (box[0] < 2 || box[2] > RINGS_W - 2) continue
      if (boxes.some((b) => b[0] < box[2] && box[0] < b[2] && b[1] < box[3] && box[1] < b[3])) continue
      if (hitsNode(box, i)) continue
      // O nome tem de ler como do próprio ponto: nenhum outro ponto mais
      // perto da caixa (revisão técnica do PR #22). Sem posição assim, sem
      // nome — melhor que nome no ponto errado; a Linha do tempo tem todos.
      // Mede pelo texto (sem a folga do contorno), que é o que se lê.
      const tw = textW(p.place!.label)
      const tx0 = t.anchor === 'start' ? t.lx : t.lx - tw
      const gap = (px: number, py: number) => Math.hypot(px - Math.max(tx0, Math.min(px, tx0 + tw)), py - Math.max(box[1], Math.min(py, box[3])))
      const own = gap(x, y)
      if (pos.some(([qx, qy], j) => j !== i && gap(qx, qy) < own)) continue
      boxes.push(box)
      labelAt.set(i, { x: t.lx, y: y + t.dy + 4, anchor: t.anchor })
      break
    }
  }
  const origin = path.people[0]!

  return (
    <svg viewBox={`0 0 ${RINGS_W} ${RINGS_W}`} width="100%" className="block h-auto w-full" role="img" aria-label={ringsAriaLabel(countPath, nowSec)} data-testid="path-rings">
      <g aria-hidden="true">
        {RING_R.map((r, i) => (
          <circle key={r} cx={c} cy={c} r={r} fill="none" stroke={LINE} strokeWidth={1} strokeDasharray={i === 2 ? undefined : '3 4'} />
        ))}
        {path.people.map((p, i) => {
          if (p.parent === null || !visible(i)) return null
          const [x1, y1] = pos[p.parent]!, [x2, y2] = pos[i]!
          if (p.faint) {
            return <path key={`e${i}`} d={`M${x1} ${y1}L${x2} ${y2}`} stroke={INK} strokeOpacity={FAINT_ALPHA} strokeWidth={1.5} strokeLinecap="round" data-faint="true" />
          }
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
          if (p.faint) {
            return (
              <g key={`n${i}`} data-role="spread" data-faint="true">
                <circle cx={x} cy={y} r={3.5} fill={INK} fillOpacity={0.4} />
                {p.talked && <circle cx={x} cy={y} r={6.5} fill="none" stroke={INK} strokeOpacity={0.4} strokeWidth={1.2} />}
                {labelAt.has(i) && p.place && (
                  <text x={labelAt.get(i)!.x} y={labelAt.get(i)!.y} textAnchor={labelAt.get(i)!.anchor} fill={MUTED} stroke={BG} strokeWidth={6} strokeLinejoin="round" paintOrder="stroke" className="font-sans text-[12px] font-semibold">
                    {p.place.label}
                  </text>
                )}
              </g>
            )
          }
          const r = 3.5 + Math.min(6, p.descendants) * 1.3
          return (
            <g key={`n${i}`} data-role="spread">
              <circle cx={x} cy={y} r={r} fill={INK} />
              {labelAt.has(i) && p.place && (
                <text x={labelAt.get(i)!.x} y={labelAt.get(i)!.y} textAnchor={labelAt.get(i)!.anchor} fill={INK} stroke={BG} strokeWidth={6} strokeLinejoin="round" paintOrder="stroke" className="font-sans text-[12px] font-semibold">
                  {p.place.label}
                </text>
              )}
            </g>
          )
        })}
        {RING_R.map((r, i) => {
          const [lx, ly] = ringLabelPos[i]!
          if (!ringLabels[i]) return null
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
