/**
 * Conteúdo realista para exercitar o app (design, de-para, QA).
 *
 * O app ainda não foi lançado: este conjunto substitui o dev-seed sintético
 * ("conteúdo #421 por bg-7") por pessoas, cidades e conversas plausíveis,
 * para que cada superfície apareça com dados de verdade: posts com e sem
 * imagem, vários subposts, avisos de conteúdo, localização em 3 níveis,
 * DRIFT/SINK vindos de lugares diferentes (mapa), threads de comentários,
 * perfis kind 0 e follows kind 3 (aba contágio).
 *
 * Tudo é servido por um relay local em memória (`qa-infra-relay.ts`); nada
 * vai para relays públicos. Chaves são determinísticas (derivadas do apelido),
 * então ids e capturas se repetem entre execuções.
 */
import { createHash } from 'node:crypto'
import { finalizeEvent, getPublicKey } from 'nostr-tools/pure'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Ev = any

export const IMAGE_HOST = 'https://img.drift.test'

interface Persona {
  handle: string
  name: string
  about: string
  city: string
  country: string
  lat: number
  lng: number
}

export const PERSONAS: Persona[] = [
  { handle: 'ana', name: 'Ana Ribeiro', about: 'Fotógrafa de rua. Cerrado, concreto e céu.', city: 'Brasília', country: 'BR', lat: -15.79, lng: -47.88 },
  { handle: 'bruno', name: 'Bruno Takeda', about: 'Dev de dia, ciclista de madrugada.', city: 'São Paulo', country: 'BR', lat: -23.55, lng: -46.63 },
  { handle: 'carla', name: 'Carla Nunes', about: 'Jornalismo local em Recife. Fontes sempre no fio.', city: 'Recife', country: 'BR', lat: -8.05, lng: -34.88 },
  { handle: 'diego', name: 'Diego Alves', about: 'Inter, chimarrão e mapas antigos.', city: 'Porto Alegre', country: 'BR', lat: -30.03, lng: -51.23 },
  { handle: 'elisa', name: 'Elisa Moraes', about: 'Bióloga. Escrevo sobre rios e quem vive deles.', city: 'Belém', country: 'BR', lat: -1.45, lng: -48.5 },
  { handle: 'felipe', name: 'Felipe Costa', about: 'Brasileiro em Lisboa. Cozinha e saudade.', city: 'Lisboa', country: 'PT', lat: 38.72, lng: -9.14 },
  { handle: 'iara', name: 'Iara Santos', about: 'Professora, leitora, organizadora de clube do livro.', city: 'Salvador', country: 'BR', lat: -12.97, lng: -38.5 },
  // Sem perfil kind 0: aparece como anônimo (caso real e comum).
  { handle: 'anon', name: '', about: '', city: 'Curitiba', country: 'BR', lat: -25.43, lng: -49.27 },
]

export function secretKeyOf(handle: string): Uint8Array {
  return new Uint8Array(createHash('sha256').update(`drift-conteudo-realista:${handle}`).digest())
}
export const pubOf = (handle: string) => getPublicKey(secretKeyOf(handle))

type Gran = 'gps' | 'cidade' | 'pais' | null
function loc(p: Persona, g: Gran): string[] | null {
  if (!g) return null
  // Granularidade = arredondamento das coordenadas (país ~111 km, cidade ~11 km, GPS ~1 m).
  if (g === 'pais') return ['location', p.lat.toFixed(0), p.lng.toFixed(0), '', p.country]
  if (g === 'cidade') return ['location', p.lat.toFixed(1), p.lng.toFixed(1), p.city, p.country]
  return ['location', (p.lat + 0.0123).toFixed(4), (p.lng - 0.0087).toFixed(4), p.city, p.country]
}

interface PostSpec {
  key: string
  by: string
  hoursAgo: number
  category?: string
  cw?: 'nsfw' | 'violence' | 'spoiler' | 'ad'
  gran?: Gran
  subs: { text?: string; img?: string; layout?: 'portrait' | 'landscape' | 'text' }[]
}

export const POSTS: PostSpec[] = [
  { key: 'cascata', by: 'ana', hoursAgo: 21, category: 'cidade', gran: 'cidade', subs: [
    { text: 'A chuva de ontem abriu uma cascata nova perto do Parque da Cidade. Alguém mais viu?', img: 'cascata.jpg', layout: 'portrait' },
    { text: 'Fui de novo às 7h. A água já baixou, mas a trilha do lado do barranco está cedendo. Cuidado.', layout: 'text' },
  ] },
  { key: 'ciclovia', by: 'bruno', hoursAgo: 3, category: 'cidade', gran: 'cidade', subs: [
    { text: 'A ciclovia da Paulista fechou de novo sem aviso. Terceira vez no mês. Quem decide isso e por que ninguém avisa?', layout: 'text' },
  ] },
  { key: 'mare', by: 'carla', hoursAgo: 6, category: 'notícias', gran: 'cidade', subs: [
    { text: 'Maré alta de 2,6 m prevista para amanhã às 5h40 em Recife. Boa Viagem e o Pina costumam alagar acima de 2,4 m.', layout: 'text' },
    { text: 'Fonte: tábua da Marinha para o Porto do Recife. Se você mora no térreo perto do canal, vale subir o que dá hoje à noite.', layout: 'text' },
  ] },
  { key: 'mapa-antigo', by: 'diego', hoursAgo: 30, category: 'história', gran: 'cidade', subs: [
    { text: 'Achei num sebo um mapa de Porto Alegre de 1928. O Guaíba chegava onde hoje é a Mauá.', img: 'mapa.jpg', layout: 'landscape' },
    { text: 'Comparando com 2024: a enchente ocupou quase exatamente a linha d\'água antiga.', img: 'enchente.jpg', layout: 'landscape' },
    { text: 'O rio lembra onde era dele.', layout: 'text' },
  ] },
  { key: 'acai', by: 'elisa', hoursAgo: 9, category: 'meio ambiente', gran: 'cidade', subs: [
    { text: 'O preço do açaí na feira do Ver-o-Peso dobrou em 2 semanas. Os batedores dizem que a seca no Marajó atrasou a safra.', img: 'feira.jpg', layout: 'portrait' },
  ] },
  { key: 'pastel', by: 'felipe', hoursAgo: 14, category: 'comida', gran: 'pais', subs: [
    { text: 'Tentei fazer pastel de feira em Lisboa. A massa ficou ótima, o caldo de cana nem tentei.', img: 'pastel.jpg', layout: 'portrait' },
  ] },
  { key: 'clube', by: 'iara', hoursAgo: 26, category: 'livros', gran: 'cidade', subs: [
    { text: 'Clube do livro de dezembro: "Torto Arado". Primeiro encontro sábado, 16h, na biblioteca do Rio Vermelho. Aberto.', layout: 'text' },
  ] },
  { key: 'spoiler-final', by: 'iara', hoursAgo: 2, category: 'livros', cw: 'spoiler', subs: [
    { text: 'Sobre o final de Torto Arado: a voz que narra a terceira parte muda tudo o que a gente leu antes.', layout: 'text' },
  ] },
  { key: 'anon-onibus', by: 'anon', hoursAgo: 1, category: 'cidade', gran: 'pais', subs: [
    { text: 'Ônibus da linha Inter 2 parado há 40 min no terminal. Ninguém da URBS responde.', layout: 'text' },
  ] },
  { key: 'por-do-sol', by: 'ana', hoursAgo: 46, category: 'foto', gran: 'gps', subs: [
    { text: 'Pôr do sol do Eixo Monumental, 18h12.', img: 'por-do-sol.jpg', layout: 'portrait' },
  ] },
  { key: 'relay-proprio', by: 'bruno', hoursAgo: 18, category: 'tech', subs: [
    { text: 'Subi meu próprio relay Nostr num Raspberry Pi 4. 2 GB de RAM sobram. O guia "rode seu relay" do drift funcionou de primeira.', layout: 'text' },
    { text: 'Próximo passo: deixar ele acessível por .onion.', layout: 'text' },
  ] },
  { key: 'enquete-agua', by: 'carla', hoursAgo: 33, category: 'notícias', gran: 'cidade', subs: [
    { text: 'Falta d\'água no Ibura desde domingo. A Compesa diz que normaliza "nas próximas horas" há 3 dias.', layout: 'text' },
  ] },
  { key: 'arte-nu', by: 'felipe', hoursAgo: 40, category: 'arte', cw: 'nsfw', gran: 'pais', subs: [
    { text: 'Estudo de figura humana da aula de modelo vivo de ontem. Carvão sobre papel.', img: 'desenho.jpg', layout: 'portrait' },
  ] },
  { key: 'promo', by: 'anon', hoursAgo: 5, category: 'comércio', cw: 'ad', subs: [
    { text: 'Conserto de bicicleta a domicílio em Curitiba. Orçamento sem custo.', layout: 'text' },
  ] },
  { key: 'rio', by: 'elisa', hoursAgo: 52, category: 'meio ambiente', gran: 'gps', subs: [
    { text: 'O Tapajós está 4 m abaixo da média para dezembro. As praias que aparecem agora não aparecem há 20 anos.', img: 'rio.jpg', layout: 'landscape' },
  ] },
  { key: 'gol', by: 'diego', hoursAgo: 4, category: 'esporte', cw: 'spoiler', gran: 'cidade', subs: [
    { text: 'Placar do Gre-Nal de hoje, para quem ainda vai ver o VT: 2 a 1, virada nos acréscimos.', layout: 'text' },
  ] },
]

/** Quem driftou/sinkou o quê. Lugar do DRIFT = cidade de quem driftou (mapa de spread). */
export const DRIFTS: Record<string, string[]> = {
  cascata: ['bruno', 'carla', 'diego', 'elisa', 'iara', 'felipe'],
  mare: ['ana', 'elisa', 'iara', 'anon'],
  'mapa-antigo': ['ana', 'bruno', 'elisa', 'felipe', 'iara'],
  acai: ['carla', 'felipe', 'ana'],
  ciclovia: ['anon', 'diego'],
  'relay-proprio': ['diego', 'ana'],
  clube: ['carla', 'elisa'],
  'por-do-sol': ['felipe', 'iara', 'elisa'],
  rio: ['ana', 'carla', 'diego', 'iara'],
  pastel: ['iara'],
}
export const SINKS: Record<string, string[]> = {
  promo: ['ana', 'bruno', 'carla'],
  'anon-onibus': ['diego'],
  ciclovia: ['felipe'],
}

interface CommentSpec { key: string; on: string; by: string; text: string; reply?: string; minsAgo: number }
export const COMMENTS: CommentSpec[] = [
  { key: 'c1', on: 'cascata', by: 'iara', text: 'Vi sim! Passei de manhã, está enorme.', minsAgo: 120 },
  { key: 'c2', on: 'cascata', by: 'ana', reply: 'c1', text: 'Boa. Vou avisar do barranco no post.', minsAgo: 90 },
  { key: 'c3', on: 'cascata', by: 'bruno', text: 'Tem foto do outro ângulo?', minsAgo: 40 },
  { key: 'c4', on: 'mare', by: 'elisa', text: 'Em Belém a gente chama isso de maré de sizígia. Lua cheia amanhã também.', minsAgo: 200 },
  { key: 'c5', on: 'mare', by: 'carla', reply: 'c4', text: 'Exato, por isso a previsão está tão alta.', minsAgo: 180 },
  { key: 'c6', on: 'mapa-antigo', by: 'felipe', text: 'Que achado. Dá pra escanear em alta resolução?', minsAgo: 600 },
  { key: 'c7', on: 'mapa-antigo', by: 'diego', reply: 'c6', text: 'Vou levar num lugar que digitaliza acervo. Posto aqui.', minsAgo: 560 },
  { key: 'c8', on: 'ciclovia', by: 'anon', text: 'Mesma coisa na Faria Lima ontem.', minsAgo: 60 },
  { key: 'c9', on: 'acai', by: 'iara', text: 'Em Salvador ainda não chegou esse aumento.', minsAgo: 300 },
]

/** Follows (kind 3) entre as personas: alimentam a aba contágio quando o usuário segue alguém. */
export const FOLLOWS: Record<string, string[]> = {
  ana: ['bruno', 'carla', 'elisa'],
  bruno: ['ana', 'diego'],
  carla: ['elisa', 'iara'],
  iara: ['ana', 'carla', 'felipe'],
}

export function buildContent(nowSec = Math.floor(Date.now() / 1000)) {
  const by = Object.fromEntries(PERSONAS.map((p) => [p.handle, p]))
  const events: Ev[] = []
  const postIds: Record<string, string> = {}
  const postAuthor: Record<string, string> = {}

  for (const p of PERSONAS) {
    if (!p.name) continue
    events.push(finalizeEvent({ kind: 0, created_at: nowSec - 7 * 86400, tags: [], content: JSON.stringify({ name: p.name, about: p.about }) }, secretKeyOf(p.handle)))
  }
  for (const [who, list] of Object.entries(FOLLOWS)) {
    events.push(finalizeEvent({ kind: 3, created_at: nowSec - 6 * 86400, tags: list.map((h) => ['p', pubOf(h)]), content: '' }, secretKeyOf(who)))
  }
  for (const s of POSTS) {
    const p = by[s.by]!
    const tags: string[][] = [['drift-version', '1'], ['client', 'drift-official']]
    if (s.category) tags.push(['category', s.category])
    if (s.cw) tags.push(['content-warning', s.cw])
    const l = loc(p, s.gran ?? null)
    if (l) tags.push(l)
    const subposts = s.subs.map((x, i) => ({
      id: `s${i}`,
      type: x.img ? 'image' : 'text',
      text: x.text ?? null,
      imageUrl: x.img ? `${IMAGE_HOST}/${x.img}` : null,
      order: i,
      layout: x.layout ?? (x.img ? 'portrait' : 'text'),
    }))
    const ev = finalizeEvent({ kind: 9078, created_at: nowSec - Math.round(s.hoursAgo * 3600), tags, content: JSON.stringify({ subposts }) }, secretKeyOf(s.by))
    postIds[s.key] = ev.id
    postAuthor[s.key] = ev.pubkey
    events.push(ev)
  }
  const postTime = (k: string) => nowSec - Math.round(POSTS.find((p) => p.key === k)!.hoursAgo * 3600)
  for (const [k, list] of Object.entries(DRIFTS)) {
    list.forEach((h, i) => {
      const p = by[h]!
      const tags = [['e', postIds[k]!], ['p', postAuthor[k]!]]
      const l = loc(p, 'cidade')
      if (l) tags.push(l)
      events.push(finalizeEvent({ kind: 9079, created_at: postTime(k) + 600 * (i + 1), tags, content: '' }, secretKeyOf(h)))
    })
  }
  for (const [k, list] of Object.entries(SINKS)) {
    list.forEach((h, i) => events.push(finalizeEvent({ kind: 9080, created_at: postTime(k) + 900 * (i + 1), tags: [['e', postIds[k]!]], content: '' }, secretKeyOf(h))))
  }
  const commentIds: Record<string, { id: string; pub: string }> = {}
  for (const c of COMMENTS) {
    const parent = c.reply ? commentIds[c.reply]! : { id: postIds[c.on]!, pub: postAuthor[c.on]! }
    const tags = [
      ['E', postIds[c.on]!, '', postAuthor[c.on]!], ['K', '9078'], ['P', postAuthor[c.on]!],
      ['e', parent.id, '', parent.pub], ['k', c.reply ? '1111' : '9078'], ['p', parent.pub],
      ['drift-version', '1'], ['client', 'drift-official'],
    ]
    const ev = finalizeEvent({ kind: 1111, created_at: nowSec - c.minsAgo * 60, tags, content: c.text }, secretKeyOf(c.by))
    commentIds[c.key] = { id: ev.id, pub: ev.pubkey }
    events.push(ev)
  }
  return { events, postIds, commentIds }
}
