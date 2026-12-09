/**
 * Dados sintéticos da leva 5 (mapa, caminho, atividade) — o cenário do
 * design 06a: post de Elisa em Belém, 14 pessoas espalham em 9 horas.
 *
 *   Recife 3 · Salvador 3 (Iara é a 1ª) · Porto Alegre 3 · Brasília 3
 *   Fortaleza 1 (→ Ceará) · São Paulo 1 (→ São Paulo (estado))
 *   Belém só tem a autora (→ Pará)
 *
 * = 14 pessoas, 7 lugares, 9 horas. Mais: Lia só conversou; Bruno espalhou
 * e conversou; Sávio deu Sink (não pode aparecer em lugar nenhum).
 */

export const T0 = 1_700_000_000
export const H = 3600

export const ELISA = 'e'.repeat(64)
export const IARA = 'a1'.padEnd(64, '0')
export const LIA = 'f1'.padEnd(64, '0')
export const BRUNO = 'b1'.padEnd(64, '0')
export const SAVIO = 'c9'.padEnd(64, '0')
export const POST_ID = 'p'.repeat(64)

export const PLACES = {
  belem: { lat: -1.4, lng: -48.5 },
  recife: { lat: -8.1, lng: -34.9 },
  salvador: { lat: -12.9, lng: -38.5 },
  portoAlegre: { lat: -30.0, lng: -51.2 },
  brasilia: { lat: -15.8, lng: -47.9 },
  fortaleza: { lat: -3.7, lng: -38.5 },
  saoPaulo: { lat: -23.5, lng: -46.6 },
}

export interface SpreadRow { pub: string; createdAt: number; location: { lat: number; lng: number } | null }

function pk(tag: string): string {
  return tag.padEnd(64, '0')
}

/** 14 Drifts do post de Elisa (Bruno incluso, em Recife). */
export const SPREADS: SpreadRow[] = [
  { pub: pk('r1'), createdAt: T0 + 0.7 * H, location: PLACES.recife },
  { pub: IARA, createdAt: T0 + 1.35 * H, location: PLACES.salvador },
  { pub: pk('p1'), createdAt: T0 + 1.9 * H, location: PLACES.portoAlegre },
  { pub: pk('r2'), createdAt: T0 + 2.1 * H, location: PLACES.recife },
  { pub: BRUNO, createdAt: T0 + 2.4 * H, location: PLACES.recife },
  { pub: pk('s2'), createdAt: T0 + 2.6 * H, location: PLACES.salvador },
  { pub: pk('f1x'), createdAt: T0 + 2.9 * H, location: PLACES.fortaleza },
  { pub: pk('s3'), createdAt: T0 + 3.0 * H, location: PLACES.salvador },
  { pub: pk('p2'), createdAt: T0 + 3.2 * H, location: PLACES.portoAlegre },
  { pub: pk('d1'), createdAt: T0 + 3.5 * H, location: PLACES.brasilia },
  { pub: pk('d2'), createdAt: T0 + 4.0 * H, location: PLACES.brasilia },
  { pub: pk('p3'), createdAt: T0 + 5.0 * H, location: PLACES.portoAlegre },
  { pub: pk('d3'), createdAt: T0 + 6.0 * H, location: PLACES.brasilia },
  { pub: pk('sp1'), createdAt: T0 + 9 * H, location: PLACES.saoPaulo },
]

export const COMMENTS = [
  { pub: LIA, createdAt: T0 + 1.5 * H },
  { pub: BRUNO, createdAt: T0 + 2.5 * H },
]

export const NAMES: Record<string, string> = {
  [ELISA]: 'Elisa Moraes',
  [IARA]: 'Iara Souza',
  [LIA]: 'Lia Campos',
  [BRUNO]: 'Bruno Reis',
}
