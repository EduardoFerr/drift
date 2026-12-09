/**
 * "Por que está aqui" (v3.1 · 02c) — texto puro, testável.
 *
 * Três blocos: como o post chegou, o que a lente fez e a ordem pública.
 * Nunca mostra nota, posição calculada nem número de sink: só o que o
 * leitor pode conferir (quem trouxe, quantas pessoas que ele segue deram
 * drift, a força da própria lente).
 */

export interface WhyHereInput {
  /** Nome de quem trouxe (aba Boca a boca), se houver. */
  viaName: string | null
  followsVia: boolean
  /** "40 min", "2 h" — quando quem trouxe deu drift. */
  viaAgo: string | null
  followsAuthor: boolean
  authorFirst: string
  /** 0..1 — 0 é lente desligada. */
  lensStrength: number
  /** Quantas pessoas que o leitor segue deram drift neste post. */
  followsDrifted: number
}

export interface WhyHereLine {
  key: 'arrival' | 'lens' | 'order'
  icon: 'via' | 'lente' | 'ordem'
  title: string
  body: string
}

export function whyHereLines(i: WhyHereInput): WhyHereLine[] {
  const lines: WhyHereLine[] = []

  if (i.viaName) {
    lines.push({
      key: 'arrival',
      icon: 'via',
      title: `Chegou por ${i.viaName}`,
      body: `${i.followsVia ? `Você segue ${i.viaName}. ` : ''}${i.viaName} deu drift${i.viaAgo ? ` há ${i.viaAgo}` : ''}.`,
    })
  } else if (i.followsAuthor) {
    lines.push({
      key: 'arrival',
      icon: 'via',
      title: `Você segue ${i.authorFirst}`,
      body: 'Posts de quem você segue chegam direto para você.',
    })
  } else {
    lines.push({
      key: 'arrival',
      icon: 'via',
      title: 'Chegou pela ordem pública',
      body: 'Ninguém trouxe este post para você: ele está na ordem que vale para todo mundo.',
    })
  }

  if (i.lensStrength > 0) {
    const pct = Math.round(i.lensStrength * 100)
    const n = i.followsDrifted
    lines.push({
      key: 'lens',
      icon: 'lente',
      title: `Sua lente: ${pct}%`,
      body:
        n > 0
          ? `${n === 1 ? '1 pessoa que você segue deu' : `${n} pessoas que você segue deram`} drift. Isso sobe o post só no seu feed.`
          : 'Ninguém que você segue deu drift aqui, então a lente não mexeu neste post.',
    })
  } else {
    lines.push({
      key: 'lens',
      icon: 'lente',
      title: 'Sua lente está desligada',
      body: 'A ordem que você vê é a pública.',
    })
  }

  lines.push({
    key: 'order',
    icon: 'ordem',
    title: 'Ordem pública',
    body: 'Drift, conversa e idade decidem a ordem, igual para todo mundo. A lente só mexe no seu feed.',
  })
  return lines
}
