/**
 * Menu do post (v3.1 · 02a e 02d) — lógica pura de quais itens aparecem.
 * Substitui o antigo leque (`actions-fan`).
 *
 *  - Atalhos no topo: Compartilhar, Copiar link, Fixar e (post de outra
 *    pessoa) Seguir.
 *  - Linhas: Ver caminho deste post; Por que está aqui (só post de outra
 *    pessoa); Como este post foi ordenado; Não trazer mais por X (só se
 *    o post chegou por alguém); Silenciar; Bloquear; Denunciar.
 *  - Post próprio: sem seguir/silenciar/bloquear/denunciar/por que está
 *    aqui; no fim, "Apagar post".
 *
 * Silenciar e Bloquear dizem a consequência na própria linha. Nenhum
 * número de sink e nenhuma nota final aparecem aqui.
 */

export type PostMenuTileKey = 'share' | 'copy-link' | 'pin' | 'follow'
export type PostMenuRowKey =
  | 'path'
  | 'share-image'
  | 'why'
  | 'order'
  | 'no-bring'
  | 'mute'
  | 'block'
  | 'report'
  | 'delete'

export interface PostMenuTile {
  key: PostMenuTileKey
  icon: 'compartilhar' | 'link' | 'fixar' | 'seguir' | 'check'
  label: string
  disabled?: boolean
}

export interface PostMenuRow {
  key: PostMenuRowKey
  icon: 'caminhos' | 'imagem' | 'lente' | 'ordem' | 'naoVia' | 'silenciar' | 'fechar' | 'denunciar' | null
  label: string
  sub?: string
  /** Abre outra tela (mostra ›). */
  opens?: boolean
  tone?: 'warning'
}

export interface PostMenuInput {
  isMine: boolean
  /** `null` enquanto carrega do banco: Fixar fica desabilitado. */
  pinned: boolean | null
  isFollowing: boolean
  /** Primeiro nome de quem escreveu ("Ana"). */
  authorFirst: string
  /** Primeiro nome de quem trouxe o post (aba Boca a boca), se houver. */
  viaFirst: string | null
  /** "214 espalharam em 31 cidades" (sem nenhum número de sink). */
  reachLine: string
  currentHasImage: boolean
  linkCopied?: boolean
}

/** Consequência de apagar: a mesma no menu e na confirmação. */
export const DELETE_POST_CONSEQUENCE =
  'Os relays recebem o pedido de remoção; cópias já espalhadas podem continuar existindo.'

export function buildPostMenu(input: PostMenuInput): { tiles: PostMenuTile[]; rows: PostMenuRow[] } {
  const { isMine, pinned, isFollowing, authorFirst, viaFirst, reachLine, currentHasImage, linkCopied } = input

  const tiles: PostMenuTile[] = [
    { key: 'share', icon: 'compartilhar', label: 'Compartilhar' },
    { key: 'copy-link', icon: linkCopied ? 'check' : 'link', label: linkCopied ? 'Link copiado' : 'Copiar link' },
    {
      key: 'pin',
      icon: 'fixar',
      label: pinned ? 'Desfixar' : isMine ? 'Fixar no perfil' : 'Fixar',
      disabled: pinned === null,
    },
  ]
  if (!isMine) {
    tiles.push({
      key: 'follow',
      icon: isFollowing ? 'check' : 'seguir',
      label: isFollowing ? `Seguindo ${authorFirst}` : `Seguir ${authorFirst}`,
    })
  }

  const rows: PostMenuRow[] = [{ key: 'path', icon: 'caminhos', label: 'Ver caminho deste post', sub: reachLine, opens: true }]
  if (currentHasImage) rows.push({ key: 'share-image', icon: 'imagem', label: 'Compartilhar imagem' })
  if (!isMine) {
    rows.push({
      key: 'why',
      icon: 'lente',
      label: 'Por que está aqui',
      sub: viaFirst ? `Chegou por ${viaFirst} · o que pesou no seu feed` : 'O que pesou para ele aparecer no seu feed',
      opens: true,
    })
  }
  rows.push({ key: 'order', icon: 'ordem', label: 'Como este post foi ordenado', opens: true })

  if (isMine) {
    rows.push({
      key: 'delete',
      icon: null,
      label: 'Apagar post',
      sub: DELETE_POST_CONSEQUENCE,
      tone: 'warning',
    })
    return { tiles, rows }
  }

  if (viaFirst) {
    rows.push({ key: 'no-bring', icon: 'naoVia', label: `Não trazer mais por ${viaFirst}`, sub: 'só na aba Boca a boca' })
  }
  rows.push(
    {
      key: 'mute',
      icon: 'silenciar',
      label: `Silenciar ${authorFirst}`,
      sub: 'os posts somem só para você; a ordem não muda para ninguém',
    },
    {
      key: 'block',
      icon: 'fechar',
      label: `Bloquear ${authorFirst}`,
      sub: 'nada dessa pessoa aparece para você, nem os drifts; ela não é avisada',
    },
    { key: 'report', icon: 'denunciar', label: 'Denunciar', opens: true },
  )
  return { tiles, rows }
}

/** "Ana Ribeiro" → "Ana"; vazio → "anon". */
export function firstName(name: string | null | undefined): string {
  const t = (name ?? '').trim()
  return t ? t.split(/\s+/)[0]! : 'anon'
}

/** Linha de alcance do menu: "214 espalharam em 31 cidades". */
export function reachMenuLine(people: number, cities: number): string {
  const p = `${people} ${people === 1 ? 'espalhou' : 'espalharam'}`
  if (cities <= 0) return p
  return `${p} em ${cities} ${cities === 1 ? 'cidade' : 'cidades'}`
}
