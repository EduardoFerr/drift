/**
 * Lugares do mapa v3.1 (tela 05, 06, 08) — tudo local, sem serviço externo.
 *
 * O cliente oficial não faz geocodificação reversa (§17/§28): um ponto é só
 * lat/lng arredondado pela granularidade que a pessoa escolheu. Para dar nome
 * aos pontos, este módulo traz um gazetteer pequeno embutido (capitais e
 * cidades grandes do Brasil + metrópoles do mundo) e casa cada ponto com a
 * cidade mais próxima, se estiver perto o bastante.
 *
 * k-anonimato (K ≥ 3): uma cidade só é nomeada quando ao menos 3 PESSOAS
 * distintas com local caem nela, no recorte que está na tela. Abaixo disso o
 * ponto sobe para o estado (Brasil) ou para o país (fora), posicionado no
 * centro da região — nunca nas coordenadas da cidade.
 *
 * Alcance (revisão técnica, 2026-12-11): é higiene de EXIBIÇÃO — o Drift não
 * aponta sozinho a cidade de uma pessoa. NÃO protege contra quem lê os
 * eventos: a tag `location` vai assinada e pública com lat/lng arredondado
 * pela granularidade (geolocation.ts) e `created_at` exato. A proteção real
 * é na publicação (granularidade), não aqui. Valor único: Perfil importa
 * este K.
 *
 * Puro e determinístico (§7).
 */

import type { GeoPoint } from '../types/drift'

export const K_ANON = 3

export interface Place {
  /** Chave estável (ex.: `c:Salvador`, `r:BA`). */
  key: string
  /** Nome exibido. Região com mesmo nome de cidade ganha sufixo: "São Paulo (estado)". */
  label: string
  lat: number
  lng: number
  level: 'city' | 'region'
  /** Para região: 'estado' ou 'país' (texto da lista "mostrado no estado"). */
  regionKind?: 'estado' | 'país' | 'região'
}

interface RegionDef { name: string; lat: number; lng: number; kind: 'estado' | 'país' }

// Centros aproximados (não capitais) — o ponto do estado não pode cair em
// cima da capital, senão o "sobe para o estado" mostraria a cidade.
const REGIONS: Record<string, RegionDef> = {
  AC: { name: 'Acre', lat: -9.0, lng: -70.5, kind: 'estado' },
  AL: { name: 'Alagoas', lat: -9.6, lng: -36.6, kind: 'estado' },
  AP: { name: 'Amapá', lat: 1.4, lng: -51.8, kind: 'estado' },
  AM: { name: 'Amazonas', lat: -4.2, lng: -64.6, kind: 'estado' },
  BA: { name: 'Bahia', lat: -12.5, lng: -41.7, kind: 'estado' },
  CE: { name: 'Ceará', lat: -5.2, lng: -39.5, kind: 'estado' },
  DF: { name: 'Distrito Federal', lat: -15.75, lng: -47.75, kind: 'estado' },
  ES: { name: 'Espírito Santo', lat: -19.6, lng: -40.7, kind: 'estado' },
  GO: { name: 'Goiás', lat: -15.9, lng: -49.6, kind: 'estado' },
  MA: { name: 'Maranhão', lat: -5.1, lng: -45.3, kind: 'estado' },
  MT: { name: 'Mato Grosso', lat: -12.9, lng: -56.0, kind: 'estado' },
  MS: { name: 'Mato Grosso do Sul', lat: -20.5, lng: -54.8, kind: 'estado' },
  MG: { name: 'Minas Gerais', lat: -18.5, lng: -44.6, kind: 'estado' },
  PA: { name: 'Pará', lat: -3.8, lng: -52.5, kind: 'estado' },
  PB: { name: 'Paraíba', lat: -7.1, lng: -36.8, kind: 'estado' },
  PR: { name: 'Paraná', lat: -24.6, lng: -51.6, kind: 'estado' },
  PE: { name: 'Pernambuco', lat: -8.4, lng: -37.9, kind: 'estado' },
  PI: { name: 'Piauí', lat: -7.4, lng: -42.7, kind: 'estado' },
  RJ: { name: 'Rio de Janeiro', lat: -22.3, lng: -42.6, kind: 'estado' },
  RN: { name: 'Rio Grande do Norte', lat: -5.8, lng: -36.6, kind: 'estado' },
  RS: { name: 'Rio Grande do Sul', lat: -29.8, lng: -53.2, kind: 'estado' },
  RO: { name: 'Rondônia', lat: -10.9, lng: -62.8, kind: 'estado' },
  RR: { name: 'Roraima', lat: 2.1, lng: -61.4, kind: 'estado' },
  SC: { name: 'Santa Catarina', lat: -27.2, lng: -50.4, kind: 'estado' },
  SP: { name: 'São Paulo', lat: -22.2, lng: -48.7, kind: 'estado' },
  SE: { name: 'Sergipe', lat: -10.6, lng: -37.4, kind: 'estado' },
  TO: { name: 'Tocantins', lat: -10.2, lng: -48.3, kind: 'estado' },
  PT: { name: 'Portugal', lat: 39.6, lng: -8.0, kind: 'país' },
  FR: { name: 'França', lat: 46.6, lng: 2.4, kind: 'país' },
  DE: { name: 'Alemanha', lat: 51.1, lng: 10.4, kind: 'país' },
  ES_: { name: 'Espanha', lat: 40.2, lng: -3.6, kind: 'país' },
  IT: { name: 'Itália', lat: 42.8, lng: 12.5, kind: 'país' },
  NL: { name: 'Países Baixos', lat: 52.2, lng: 5.5, kind: 'país' },
  PL: { name: 'Polônia', lat: 52.0, lng: 19.4, kind: 'país' },
  SE_: { name: 'Suécia', lat: 62.0, lng: 15.0, kind: 'país' },
  AT: { name: 'Áustria', lat: 47.6, lng: 14.1, kind: 'país' },
  IE: { name: 'Irlanda', lat: 53.2, lng: -8.0, kind: 'país' },
  GB: { name: 'Reino Unido', lat: 54.0, lng: -2.5, kind: 'país' },
  JP: { name: 'Japão', lat: 36.5, lng: 138.0, kind: 'país' },
  KR: { name: 'Coreia do Sul', lat: 36.4, lng: 127.9, kind: 'país' },
  SG: { name: 'Singapura', lat: 1.3, lng: 103.9, kind: 'país' },
  TH: { name: 'Tailândia', lat: 15.5, lng: 101.0, kind: 'país' },
  ID: { name: 'Indonésia', lat: -2.5, lng: 118.0, kind: 'país' },
  PH: { name: 'Filipinas', lat: 12.9, lng: 122.0, kind: 'país' },
  IN: { name: 'Índia', lat: 22.0, lng: 79.0, kind: 'país' },
  TW: { name: 'Taiwan', lat: 23.7, lng: 121.0, kind: 'país' },
  MY: { name: 'Malásia', lat: 4.2, lng: 102.0, kind: 'país' },
  VN: { name: 'Vietnã', lat: 16.0, lng: 107.0, kind: 'país' },
  US: { name: 'Estados Unidos', lat: 39.8, lng: -98.6, kind: 'país' },
  CA: { name: 'Canadá', lat: 56.1, lng: -106.3, kind: 'país' },
  MX: { name: 'México', lat: 23.6, lng: -102.5, kind: 'país' },
  AU: { name: 'Austrália', lat: -25.3, lng: 133.8, kind: 'país' },
  AR: { name: 'Argentina', lat: -35.0, lng: -65.0, kind: 'país' },
  UY: { name: 'Uruguai', lat: -32.8, lng: -56.0, kind: 'país' },
  CL: { name: 'Chile', lat: -35.7, lng: -71.5, kind: 'país' },
  PY: { name: 'Paraguai', lat: -23.4, lng: -58.4, kind: 'país' },
  CO: { name: 'Colômbia', lat: 4.6, lng: -74.3, kind: 'país' },
  PE_: { name: 'Peru', lat: -9.2, lng: -75.0, kind: 'país' },
  NG: { name: 'Nigéria', lat: 9.1, lng: 8.7, kind: 'país' },
  ZA: { name: 'África do Sul', lat: -29.0, lng: 25.0, kind: 'país' },
  EG: { name: 'Egito', lat: 26.8, lng: 30.8, kind: 'país' },
  TR: { name: 'Turquia', lat: 39.0, lng: 35.2, kind: 'país' },
}

// [nome, lat, lng, região]
const CITIES: ReadonlyArray<readonly [string, number, number, string]> = [
  ['São Paulo', -23.55, -46.63, 'SP'], ['Rio de Janeiro', -22.91, -43.17, 'RJ'],
  ['Brasília', -15.79, -47.88, 'DF'], ['Salvador', -12.97, -38.5, 'BA'],
  ['Fortaleza', -3.73, -38.52, 'CE'], ['Belo Horizonte', -19.92, -43.94, 'MG'],
  ['Manaus', -3.1, -60.02, 'AM'], ['Curitiba', -25.43, -49.27, 'PR'],
  ['Recife', -8.05, -34.88, 'PE'], ['Goiânia', -16.68, -49.25, 'GO'],
  ['Belém', -1.45, -48.49, 'PA'], ['Porto Alegre', -30.03, -51.23, 'RS'],
  ['São Luís', -2.53, -44.3, 'MA'], ['Maceió', -9.67, -35.74, 'AL'],
  ['Natal', -5.79, -35.21, 'RN'], ['Teresina', -5.09, -42.8, 'PI'],
  ['João Pessoa', -7.12, -34.86, 'PB'], ['Aracaju', -10.91, -37.07, 'SE'],
  ['Cuiabá', -15.6, -56.1, 'MT'], ['Campo Grande', -20.47, -54.62, 'MS'],
  ['Florianópolis', -27.6, -48.55, 'SC'], ['Vitória', -20.32, -40.34, 'ES'],
  ['Porto Velho', -8.76, -63.9, 'RO'], ['Rio Branco', -9.97, -67.81, 'AC'],
  ['Macapá', 0.03, -51.07, 'AP'], ['Boa Vista', 2.82, -60.67, 'RR'],
  ['Palmas', -10.18, -48.33, 'TO'], ['Campinas', -22.91, -47.06, 'SP'],
  ['Santos', -23.96, -46.33, 'SP'], ['Juiz de Fora', -21.76, -43.35, 'MG'],
  ['Uberlândia', -18.92, -48.28, 'MG'], ['Ribeirão Preto', -21.18, -47.81, 'SP'],
  ['Londrina', -23.31, -51.16, 'PR'], ['Joinville', -26.3, -48.85, 'SC'],
  ['Feira de Santana', -12.27, -38.97, 'BA'], ['Campina Grande', -7.23, -35.88, 'PB'],
  ['Caxias do Sul', -29.17, -51.18, 'RS'], ['Sorocaba', -23.5, -47.46, 'SP'],
  ['São José dos Campos', -23.18, -45.88, 'SP'], ['Pelotas', -31.77, -52.34, 'RS'],
  ['Maringá', -23.42, -51.94, 'PR'],
  ['Lisboa', 38.72, -9.14, 'PT'], ['Porto', 41.15, -8.61, 'PT'],
  ['Paris', 48.85, 2.35, 'FR'], ['Berlim', 52.52, 13.4, 'DE'],
  ['Madri', 40.42, -3.7, 'ES_'], ['Roma', 41.9, 12.5, 'IT'],
  ['Amsterdã', 52.37, 4.9, 'NL'], ['Varsóvia', 52.23, 21.01, 'PL'],
  ['Estocolmo', 59.33, 18.06, 'SE_'], ['Viena', 48.21, 16.37, 'AT'],
  ['Dublin', 53.35, -6.26, 'IE'], ['Londres', 51.51, -0.13, 'GB'],
  ['Tóquio', 35.68, 139.69, 'JP'], ['Seul', 37.57, 126.98, 'KR'],
  ['Singapura', 1.35, 103.82, 'SG'], ['Bangkok', 13.76, 100.5, 'TH'],
  ['Jacarta', -6.21, 106.85, 'ID'], ['Manila', 14.6, 120.98, 'PH'],
  ['Mumbai', 19.08, 72.88, 'IN'], ['Nova Délhi', 28.61, 77.21, 'IN'],
  ['Taipé', 25.03, 121.57, 'TW'], ['Kuala Lumpur', 3.14, 101.69, 'MY'],
  ['Ho Chi Minh', 10.82, 106.63, 'VN'], ['Nova York', 40.71, -74.0, 'US'],
  ['São Francisco', 37.77, -122.42, 'US'], ['Toronto', 43.65, -79.38, 'CA'],
  ['Cidade do México', 19.43, -99.13, 'MX'], ['Sydney', -33.87, 151.21, 'AU'],
  ['Buenos Aires', -34.6, -58.38, 'AR'], ['Montevidéu', -34.9, -56.16, 'UY'],
  ['Santiago', -33.45, -70.67, 'CL'], ['Assunção', -25.26, -57.58, 'PY'],
  ['Bogotá', 4.71, -74.07, 'CO'], ['Lima', -12.05, -77.04, 'PE_'],
  ['Lagos', 6.52, 3.38, 'NG'], ['Joanesburgo', -26.2, 28.04, 'ZA'],
  ['Cairo', 30.04, 31.24, 'EG'], ['Istambul', 41.01, 28.98, 'TR'],
]

/** Raio para casar um ponto com uma cidade do gazetteer. */
const CITY_RADIUS_KM = 60
/** Ponto grosso (granularidade "país") casa com a região num raio maior. */
const REGION_RADIUS_KM = 900

const CITY_NAMES = new Set(CITIES.map((c) => c[0]))

function regionPlace(code: string): Place {
  const r = REGIONS[code]!
  return {
    key: `r:${code}`,
    label: CITY_NAMES.has(r.name) ? `${r.name} (${r.kind})` : r.name,
    lat: r.lat,
    lng: r.lng,
    level: 'region',
    regionKind: r.kind,
  }
}

/** Distância aproximada em km (equiretangular — basta para comparar). */
export function approxKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const dLng0 = Math.abs(aLng - bLng) % 360
  const dLng = Math.min(dLng0, 360 - dLng0)
  const x = dLng * Math.cos((((aLat + bLat) / 2) * Math.PI) / 180)
  return Math.hypot(x, aLat - bLat) * 111
}

export interface ResolvedPlace {
  /** Cidade, quando o ponto casa com uma e é fino o bastante. */
  city: Place | null
  /** Região (estado/país) ou balde grosso para pontos sem nome. */
  region: Place
}

/**
 * Nome e região de um ponto. Ponto de granularidade "país" (lat e lng
 * inteiros) nunca ganha cidade: a pessoa escolheu não dizer a cidade.
 */
export function resolvePlace(p: Pick<GeoPoint, 'lat' | 'lng'>): ResolvedPlace {
  const coarse = Number.isInteger(p.lat) && Number.isInteger(p.lng)
  let best = -1
  let bestKm = Infinity
  for (let i = 0; i < CITIES.length; i++) {
    const c = CITIES[i]!
    const km = approxKm(p.lat, p.lng, c[1], c[2])
    if (km < bestKm) { bestKm = km; best = i }
  }
  const c = best >= 0 ? CITIES[best]! : null
  if (c && !coarse && bestKm <= CITY_RADIUS_KM) {
    return {
      city: { key: `c:${c[0]}`, label: c[0], lat: c[1], lng: c[2], level: 'city' },
      region: regionPlace(c[3]),
    }
  }
  if (c && bestKm <= REGION_RADIUS_KM) return { city: null, region: regionPlace(c[3]) }
  // Sem nome conhecido: balde de 5° (~550 km), no centro do balde.
  const bLat = Math.round(p.lat / 5) * 5
  // 180° O e 180° L são a mesma linha: uma célula só (revisão B6).
  const bLngRaw = Math.round(p.lng / 5) * 5
  const bLng = bLngRaw === -180 ? 180 : bLngRaw
  return {
    city: null,
    region: {
      key: `g:${bLat},${bLng}`,
      label: `Região ${fmtDeg(bLat, 'N', 'S')}, ${fmtDeg(bLng, 'L', 'O')}`,
      lat: bLat,
      lng: bLng,
      level: 'region',
      regionKind: 'região',
    },
  }
}

function fmtDeg(v: number, pos: string, neg: string): string {
  if (v === 0) return '0°'
  return `${Math.abs(v)}° ${v > 0 ? pos : neg}`
}

/**
 * Atribui o lugar EXIBIDO a cada item, aplicando k-anonimato: a cidade só
 * aparece quando ≥ K pessoas distintas (do conjunto passado) caem nela; senão
 * o item sobe para a região. Itens sem ponto recebem null.
 *
 * Devolve um array alinhado com `items`.
 */
export function assignDisplayPlaces<T>(
  items: readonly T[],
  getPoint: (t: T) => Pick<GeoPoint, 'lat' | 'lng'> | null | undefined,
  getPerson: (t: T) => string,
  k: number = K_ANON,
  /**
   * Quem entra na conta do K (padrão: todos). Conta nova não entra: senão
   * duas contas falsas "na cidade" revelariam a cidade de uma pessoa real.
   * Quem não entra ainda recebe o lugar exibido (cidade só se já tem K).
   */
  countsForK: (t: T) => boolean = () => true,
): Array<Place | null> {
  const resolved = items.map((it) => {
    const p = getPoint(it)
    return p ? resolvePlace(p) : null
  })
  const peopleByCity = new Map<string, Set<string>>()
  resolved.forEach((r, i) => {
    if (!r?.city || !countsForK(items[i]!)) return
    let s = peopleByCity.get(r.city.key)
    if (!s) { s = new Set(); peopleByCity.set(r.city.key, s) }
    s.add(getPerson(items[i]!))
  })
  return resolved.map((r) => {
    if (!r) return null
    if (r.city && (peopleByCity.get(r.city.key)?.size ?? 0) >= k) return r.city
    return r.region
  })
}

/**
 * Quantos lugares distintos EXIBIDOS (com k-anonimato) há num conjunto de
 * pontos de pessoas. A mesma conta de `assignDisplayPlaces`: é o total de
 * "cidades" do Perfil, coerente com o card e o Caminho de cada post.
 */
export function countDisplayPlaces(
  points: ReadonlyArray<{ pub: string; loc: Pick<GeoPoint, 'lat' | 'lng'> | null | undefined }>,
  k: number = K_ANON,
): number {
  const display = assignDisplayPlaces(points, (p) => p.loc, (p) => p.pub, k)
  const keys = new Set<string>()
  for (const d of display) if (d) keys.add(d.key)
  return keys.size
}

/** Texto curto de quando o lugar subiu para a região (lista 17e). */
export function rolledUpNote(p: Place): string | null {
  if (p.level !== 'region') return null
  if (p.regionKind === 'país') return 'poucas pessoas: mostrado no país'
  if (p.regionKind === 'região') return 'poucas pessoas: mostrado na região'
  return 'poucas pessoas: mostrado no estado'
}
