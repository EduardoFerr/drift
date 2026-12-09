/**
 * GuideCard — "Manifesto e guia" e "Como a ordem funciona" (v3.1).
 *
 * Hub que explica o que cada coisa faz no drift: os mapas, as ações (Drift,
 * Sink, denunciar, bloquear, silenciar, fixar), como a ordem funciona, as
 * garantias de privacidade e a responsabilidade de quem cultiva a rede.
 *
 * Origem: user feedback 2026-05-22 — explicar cada algoritmo e função de
 * forma que a pessoa entenda o que pode fazer e o que isso traz de
 * responsabilidade para ela e para a rede.
 *
 * Rodada 2 (v3.1): mesma estrutura em dois níveis, pele nova e linguagem
 * simples. Saíram os nomes técnicos (os antigos rótulos em inglês dos
 * algoritmos), os números de seção do manifesto, emoji e caixa alta com
 * espaçamento largo; viraram frases ("Posts recentes e com mais Drift
 * sobem"). Os `accordionId` continuam (tests/guia-coverage.test.ts) só
 * como identificadores; não aparecem na tela.
 *
 * Navegação: drill-down 2 níveis.
 *   - NÍVEL 1 (hub): as 5 seções como linhas. Toque → nível 2.
 *   - NÍVEL 2 (seção): tópicos que abrem e fecham, um de cada vez, e
 *     "Voltar ao guia". "Cultivar a rede" são 3 verdades lado a lado.
 * `initialSection: 'algos'` abre direto em "Como a ordem funciona"
 * (Ajustes e Perfil). Transição respeita prefers-reduced-motion.
 *
 * Fundamentos no manifesto (Docs/manifesto.md): §17 sem chave mestra, §22
 * sem reputação subjetiva, §24 ordem pública e lente local, §25 sem scanner,
 * §26 moderação reativa, §28 privacidade pelo mínimo. Os números ficam só
 * aqui no comentário.
 */

import { useId, useState } from 'react'
import type { ReactNode } from 'react'
import { m, useReducedMotion } from 'framer-motion'
import { FullPageCard } from '../UI/FullPageCard'
import { Icon, type IconName } from '../Brand/Brand'
import { MOTION } from '../../lib/motion'
import { Callout, FOCUS, Group, Row } from './v31-ui'

interface GuideCardProps {
  onClose: () => void
  /** v3.1: "Como a ordem funciona" (Ajustes, Perfil) abre direto numa seção. */
  initialSection?: GuideSectionId
}

/** IDs das 5 seções do hub. */
export type GuideSectionId = 'maps' | 'acoes' | 'algos' | 'privacy' | 'responsabilidade'
type SectionId = GuideSectionId

const DOCS = 'https://github.com/EduardoFerr/drift/blob/main/'

/** Parágrafo de leitura corrida. */
function P({ children }: { children: ReactNode }) {
  return <p className="font-sans text-[14px] leading-[1.5] text-drift-body">{children}</p>
}

/** Caixa "Sua responsabilidade": o que muda na rede quando você usa isso. */
function Responsibility({ children }: { children: ReactNode }) {
  return (
    <Callout className="mt-2.5">
      <p role="note" aria-label="Sua responsabilidade">
        <b className="block font-semibold text-drift-text">Sua responsabilidade</b>
        {children}
      </p>
    </Callout>
  )
}

/** Aviso de algo que não dá para desfazer. */
function Warning({ children }: { children: ReactNode }) {
  return (
    <p className="mt-2.5 rounded-[14px] px-3.5 py-3 font-sans text-[13px] leading-[1.5] text-drift-warning ring-[1.5px] ring-inset ring-drift-warning">
      {children}
    </p>
  )
}

/** Tópico que abre e fecha (um por vez dentro da seção). */
function Topic({
  accordionId,
  label,
  summary,
  openId,
  onToggle,
  children,
}: {
  accordionId: string
  label: string
  summary: string
  /** Tópico aberto na seção (um por vez). */
  openId: string | null
  onToggle: (id: string) => void
  children?: ReactNode
}) {
  const panelId = `${useId()}-${accordionId}`
  const open = openId === accordionId
  return (
    <div data-accordion-id={accordionId}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => onToggle(accordionId)}
        className={`flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-drift-surf2/60 ${FOCUS} focus-visible:ring-inset`}
      >
        <span className="min-w-0 flex-1">
          <span className="block font-sans text-[15px] font-medium text-drift-text">{label}</span>
          <span className="mt-0.5 block font-sans text-[13px] leading-snug text-drift-muted">{summary}</span>
        </span>
        <Icon
          name="seta"
          size={18}
          className={`shrink-0 text-drift-muted transition-transform motion-reduce:transition-none ${open ? 'rotate-90' : ''}`}
        />
      </button>
      {open && (
        <div id={panelId} className="space-y-2.5 px-4 pb-4">
          {children}
        </div>
      )}
    </div>
  )
}

/** Lista de tópicos com um aberto por vez. */
function useOpenTopic(): [string | null, (id: string) => void] {
  const [open, setOpen] = useState<string | null>(null)
  return [open, (id) => setOpen((cur) => (cur === id ? null : id))]
}

// ─── Conteúdo por seção ────────────────────────────────────────────────

function MapsTopics() {
  const [open, toggle] = useOpenTopic()
  return (
    <>
      <P>
        O Drift tem quatro mapas. Eles parecem iguais, mas mostram coisas diferentes. Nenhum deles descobre sozinho
        onde você está: só aparece o lugar que alguém escolheu mostrar.
      </P>
      <Group className="!mx-0">
        <Topic accordionId="guia-map-post" openId={open} onToggle={toggle} label="Caminho do post" summary="Por onde um post passou">
          <P>
            Mostra a origem, o lugar que quem publicou escolheu mostrar, e os lugares de quem deu Drift. Post sem
            lugar não aparece no mapa.
          </P>
          <Responsibility>
            Se você dá Drift com o local ligado, seu ponto entra no caminho daquele post. Outras pessoas veem o
            lugar, não quem você é. Você decide em cada post; começa desligado.
          </Responsibility>
        </Topic>
        <Topic accordionId="guia-map-global" openId={open} onToggle={toggle} label="Mapa da rede" summary="Onde as pessoas dão Drift no mundo">
          <P>
            Cada ponto é um lugar com gente dando Drift. Serve para ver onde a conversa está mais viva. Usa só o que
            já está no seu aparelho.
          </P>
          <Responsibility>
            Se você publica com local, vira um ponto aqui. É voluntário e começa desligado.
          </Responsibility>
        </Topic>
        <Topic accordionId="guia-map-network" openId={open} onToggle={toggle} label="Mapa de quem você segue" summary="O mesmo mapa, só com a sua rede">
          <P>
            Mostra só as pessoas que você segue, com a sua lente. Fica no seu aparelho e não muda o que outras
            pessoas veem.
          </P>
          <Responsibility>
            A lente é sua janela, não a régua do mundo. Você pode trocar ou desligar quando quiser.
          </Responsibility>
        </Topic>
        <Topic accordionId="guia-map-embedded" openId={open} onToggle={toggle} label="Mapa pequeno no post" summary="O caminho do post, em miniatura">
          <P>
            Aparece no post quando alguém deu Drift com local. Tocar abre o caminho completo. Post sem local fica
            sem mapa.
          </P>
        </Topic>
      </Group>
    </>
  )
}

function AcoesTopics() {
  const [open, toggle] = useOpenTopic()
  return (
    <>
      <P>
        Drift, Sink, denunciar, bloquear, silenciar e fixar têm efeitos diferentes. Uns ficam só no seu aparelho;
        outros vão para a rede e ficam lá. Saber a diferença evita usar a denúncia como um Sink mais forte.
      </P>
      <Group className="!mx-0">
        <Topic accordionId="guia-acao-drift" openId={open} onToggle={toggle} label="Drift" summary="Levar o post para mais gente">
          <P>
            Você toca em Drift e o post ganha alcance. Seu Drift pesa conforme o seu peso na rede; conta muito nova
            ainda não pesa. O gesto é assinado com a sua chave e vai para os relays.
          </P>
          <Responsibility>
            Cada Drift seu leva o post para mais gente, e sua chave pública fica no gesto. Não é só curtir: pense
            antes de levar adiante algo duvidoso.
          </Responsibility>
        </Topic>
        <Topic accordionId="guia-acao-sink" openId={open} onToggle={toggle} label="Sink" summary="Fazer o post descer">
          <P>
            O oposto do Drift: o post desce um pouco na ordem. Não é denúncia e não tira o post da rede. O app não
            mostra quantos Sinks um post recebeu.
          </P>
          <Responsibility>
            Sink é contra a relevância do post, não contra a pessoa. Use à vontade. Na aba Boca a boca, seu Sink
            não tira confiança de ninguém.
          </Responsibility>
        </Topic>
        <Topic accordionId="guia-acao-report" openId={open} onToggle={toggle} label="Denunciar" summary="Para spam, abuso ou algo ilegal">
          <P>
            A denúncia vai para a rede com o motivo. Cada denúncia vale conforme o peso de quem denunciou; quando
            somam o bastante, o post some do feed para todo mundo. Na sua aba Boca a boca, o que vem de quem publicou
            passa a chegar menos.
          </P>
          <Warning>
            Denúncias são públicas e não dá para apagar: quem lê a rede, inclusive quem publicou, vê que foi você.
          </Warning>
          <Responsibility>
            Denúncia não é um Sink mais forte. Para o que só incomoda, use Sink, silenciar ou bloquear. Para crime,
            avise também as autoridades; o Drift não encaminha nada.
          </Responsibility>
        </Topic>
        <Topic accordionId="guia-acao-block" openId={open} onToggle={toggle} label="Bloquear" summary="Esconder tudo de uma pessoa, só para você">
          <P>
            Os posts da pessoa somem do seu feed e dos seus mapas. A lista fica no seu aparelho; a pessoa não é
            avisada e o feed dos outros não muda. Dá para desfazer.
          </P>
          <Responsibility>
            Bloquear é o seu filtro, não um castigo. A pessoa continua publicando e outras pessoas continuam vendo.
          </Responsibility>
        </Topic>
        <Topic accordionId="guia-acao-mute" openId={open} onToggle={toggle} label="Silenciar" summary="Tirar do feed sem cortar de vez">
          <P>
            Mais leve que bloquear: os posts saem do seu feed, mas você ainda abre o perfil da pessoa. Também fica
            só no seu aparelho.
          </P>
          <Responsibility>
            Bom para quem você respeita mas posta muito sobre algo que não te interessa.
          </Responsibility>
        </Topic>
        <Topic accordionId="guia-acao-pin" openId={open} onToggle={toggle} label="Fixar" summary="Guardar um post neste aparelho">
          <P>
            O post fixado nunca é apagado do seu aparelho, mesmo quando fica antigo. É só seu: a rede não fica
            sabendo.
          </P>
          <Responsibility>
            Fixar é o seu arquivo pessoal. Não dá ao post nenhum destaque na rede.
          </Responsibility>
        </Topic>
      </Group>
    </>
  )
}

function AlgosTopics() {
  const [open, toggle] = useOpenTopic()
  return (
    <>
      <P>
        A ordem do feed é pública e igual para todo mundo: o mesmo post fica no mesmo lugar em qualquer aparelho.
        Não precisa entender a conta, só o que cada parte decide.
      </P>
      <Group className="!mx-0">
        <Topic accordionId="guia-algo-score" openId={open} onToggle={toggle} label="O que faz um post subir" summary="Posts recentes e com mais Drift sobem">
          <P>
            Cada Drift empurra o post para cima e cada Sink o puxa um pouco para baixo. Comentários de quem tem peso
            também ajudam. Ninguém paga para subir, e não existe regra escondida.
          </P>
          <Responsibility>
            A ordem é o que as pessoas fazem com seus gestos. Cada Drift e cada Sink seu conta para todo mundo.
          </Responsibility>
        </Topic>
        <Topic accordionId="guia-algo-weight" openId={open} onToggle={toggle} label="O peso de cada pessoa" summary="Quanto o gesto de alguém conta">
          <P>
            Cada pessoa tem um peso de 0 a 100. Ele cresce com o tempo de conta, provado no Bitcoin, e quando
            pessoas com peso dão Drift ou comentam no que ela publica. Conta nova pesa quase nada; por isso criar
            mil contas não adianta.
          </P>
          <P>Peso não diz se a pessoa é boa ou ruim. Diz só que a conta custou tempo ou foi apoiada por outras.</P>
        </Topic>
        <Topic accordionId="guia-algo-threshold" openId={open} onToggle={toggle} label="Quando um post some por denúncias" summary="Denúncias de quem tem peso somam">
          <P>
            Cada denúncia vale conforme o peso de quem denunciou; abaixo de um peso mínimo, não vale nada. Quando
            as denúncias somam o bastante, o post some do feed. Em redes maiores é preciso mais. Três pessoas
            antigas bastam; cinquenta contas recém-criadas não somam nada.
          </P>
          <Responsibility>
            Quem tem peso tem responsabilidade: sua denúncia é pública e conta de verdade.
          </Responsibility>
        </Topic>
        <Topic accordionId="guia-algo-ppr" openId={open} onToggle={toggle} label="Sua lente" summary="Reordena só o seu feed">
          <P>
            Ligada, a lente dá prioridade a quem está mais perto de você na rede de quem você segue. A conta fica
            no seu aparelho, nunca é publicada e não muda o que outras pessoas veem.
          </P>
          <Responsibility>
            Você escolhe quanto de lente usar, ou nenhuma. É uma preferência sua, às claras.
          </Responsibility>
        </Topic>
        <Topic accordionId="guia-algo-decay" openId={open} onToggle={toggle} label="Posts envelhecem" summary="Com as horas, um post desce aos poucos">
          <P>
            Assim sempre tem coisa nova no topo. O post muito comentado de ontem desce sozinho; um post novo com
            alguns Drifts pode passar na frente.
          </P>
        </Topic>
        <Topic accordionId="guia-algo-contagio" openId={open} onToggle={toggle} label="A aba Boca a boca" summary="O que chegou pelas pessoas que você segue">
          <P>
            Um post de outra pessoa chega aqui quando gente que você segue dá Drift nele. Quem você só segue conta
            pouco; quem você já apoiou com Drift conta mais. Posts recentes de quem você segue entram direto.
          </P>
          <P>
            Muitas contas falsas juntas valem o mesmo que uma. O card mostra por quem o post chegou: toque ali para
            não trazer mais nada por essa pessoa. Dá para desfazer em Pessoas e listas.
          </P>
          <Responsibility>
            Se alguém que você segue começar a trazer spam, denuncie o spam ou pare de trazer por essa pessoa.
          </Responsibility>
        </Topic>
        <Topic accordionId="guia-algo-lentes" openId={open} onToggle={toggle} label="Outras lentes" summary="Em breve">
          <P>
            A sua lente é uma das possíveis. Outras virão, como só por data ou por variedade de lugares. Todas
            ficam no seu aparelho e nenhuma muda a ordem pública.
          </P>
        </Topic>
      </Group>
    </>
  )
}

function PrivacyTopics() {
  const [open, toggle] = useOpenTopic()
  return (
    <>
      <P>
        O Drift guarda o mínimo. Há garantias e há limites da rede que vale conhecer para usar com consciência.
      </P>
      <Group className="!mx-0">
        <Topic accordionId="guia-privacy-nsec" openId={open} onToggle={toggle} label="Sua chave não sai do aparelho" summary="Sem conta, sem senha, sem servidor">
          <P>
            A chave que assina seus posts é criada aqui e fica guardada cifrada no navegador. Não existe conta nem
            &quot;esqueci a senha&quot;. A mesma chave funciona em outros apps compatíveis.
          </P>
          <Warning>
            Faça o backup da chave antes de limpar o navegador ou trocar de aparelho. Sem backup, a identidade se
            perde.
          </Warning>
        </Topic>
        <Topic accordionId="guia-privacy-gps" openId={open} onToggle={toggle} label="Local começa desligado" summary="Você escolhe país, cidade ou ponto exato">
          <P>
            O Drift nunca pega a sua localização sem você ligar. Quanto mais detalhe, mais fácil achar você: cidade
            pequena com opinião forte pode identificar alguém mesmo sem nome.
          </P>
        </Topic>
        <Topic accordionId="guia-privacy-reports" openId={open} onToggle={toggle} label="Denúncias são públicas" summary="Um limite da rede, não uma escolha do app">
          <P>
            Tudo o que você publica é assinado com a sua chave, inclusive denúncias. O autor do post pode ver que
            foi você. O app sempre avisa antes de enviar.
          </P>
          <Warning>Uma vez enviada, a denúncia fica nos relays que a receberam. Não dá para apagar.</Warning>
        </Topic>
        <Topic accordionId="guia-privacy-no-scan" openId={open} onToggle={toggle} label="Nada é escaneado" summary="Sem filtro automático escondido">
          <P>
            O app não roda classificador nem lista de bloqueio embutida. O conteúdo é tratado pelo aviso que quem
            publicou marca e pelas denúncias das pessoas. Um filtro automático de terceiros seria uma chave
            mestra disfarçada.
          </P>
        </Topic>
      </Group>
    </>
  )
}

function ResponsabilidadeTopics() {
  return (
    <>
      <P>O Drift é uma rede que você cultiva, não uma plataforma que você consome. Leia as três verdades juntas.</P>
      <div className="mt-3 space-y-2.5">
        <article className="rounded-2xl bg-drift-surface px-4 py-3.5 ring-1 ring-inset ring-drift-line">
          <h3 className="mb-1 font-sans text-[15px] font-semibold text-drift-text">
            1. Cada Drift seu leva adiante. Cada Sink faz descer.
          </h3>
          <P>Você decide o que ganha alcance. Depois de enviado, o gesto está na rede.</P>
        </article>
        <article className="rounded-2xl bg-drift-surface px-4 py-3.5 ring-1 ring-inset ring-drift-line">
          <h3 className="mb-1 font-sans text-[15px] font-semibold text-drift-text">
            2. Ninguém cala ninguém para todo mundo, nem você, nem quem criou o Drift.
          </h3>
          <P>
            Não existe botão de apagar geral nem banimento. Existem a sua lente e as suas listas, as denúncias da
            comunidade e outros apps que podem mostrar o que este esconde.
          </P>
        </article>
        <article className="rounded-2xl bg-drift-surface px-4 py-3.5 ring-1 ring-inset ring-drift-line">
          <h3 className="mb-1 font-sans text-[15px] font-semibold text-drift-text">
            3. Denunciar é um ato público. Não use como um Sink mais forte.
          </h3>
          <P>
            Denúncias ficam na rede para sempre. Usar para discordar gasta um mecanismo feito para spam, abuso e
            crime. Para não ver algo, existem Sink, silenciar e bloquear.
          </P>
        </article>
      </div>
    </>
  )
}

// ─── Metadados das seções (hub nível 1) ────────────────────────────────

interface SectionMeta {
  id: SectionId
  icon: IconName
  title: string
  /** Resumo de 1 linha no hub. */
  blurb: string
  /** Conteúdo do nível 2. */
  render: () => ReactNode
}

const SECTIONS: readonly SectionMeta[] = [
  {
    id: 'algos',
    icon: 'ordem',
    title: 'Como a ordem funciona',
    blurb: 'O que faz um post subir, o peso de cada pessoa, a lente',
    render: () => <AlgosTopics />,
  },
  {
    id: 'acoes',
    icon: 'drift',
    title: 'O que cada gesto faz',
    blurb: 'Drift, Sink, denunciar, bloquear, silenciar, fixar',
    render: () => <AcoesTopics />,
  },
  {
    id: 'maps',
    icon: 'mapa',
    title: 'Os mapas',
    blurb: 'O que cada mapa mostra e o que nunca mostra',
    render: () => <MapsTopics />,
  },
  {
    id: 'privacy',
    icon: 'chave',
    title: 'Privacidade',
    blurb: 'Sua chave, seu local, denúncias públicas, nada escaneado',
    render: () => <PrivacyTopics />,
  },
  {
    id: 'responsabilidade',
    icon: 'caminhos',
    title: 'Cultivar a rede',
    blurb: 'Três verdades sobre a sua responsabilidade',
    render: () => <ResponsabilidadeTopics />,
  },
] as const

// ─── Nível 1: hub (lista de seções) ────────────────────────────────────

function HubLevel({ onOpen }: { onOpen: (id: SectionId) => void }) {
  return (
    <section aria-label="Seções do guia">
      <div className="px-4">
        <P>
          O Drift é uma rede sem dono. Não tem moderador-chefe nem regra secreta: a ordem de todas as abas é
          pública, e a aba Boca a boca usa só as suas escolhas. Escolha um tema para entender o que cada coisa faz.
        </P>
      </div>

      <Group title="Temas">
        {SECTIONS.map((s) => (
          <Row key={s.id} icon={s.icon} label={s.title} sub={s.blurb} onClick={() => onOpen(s.id)} />
        ))}
      </Group>

      <Group title="Para ir mais fundo">
        <DocLink href={`${DOCS}Docs/manifesto.md`} label="Manifesto completo" />
        <DocLink href={`${DOCS}Docs/algoritmos.md`} label="A conta da ordem, em detalhe" />
        <DocLink href={`${DOCS}Docs/guia-do-usuario.md`} label="Guia de uso" />
      </Group>
    </section>
  )
}

function DocLink({ href, label }: { href: string; label: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={`flex min-h-14 w-full items-center gap-3.5 px-4 py-2 font-sans text-[15px] font-medium text-drift-text ${FOCUS} focus-visible:ring-inset`}
    >
      <span className="min-w-0 flex-1">{label}</span>
      <span className="text-[13px] font-medium text-drift-muted">abre fora do app</span>
    </a>
  )
}

// ─── Nível 2: seção (tópicos) ──────────────────────────────────────────

function SectionLevel({ section, onBack }: { section: SectionMeta; onBack: () => void }) {
  return (
    <section aria-labelledby={`guia-${section.id}`} className="px-4">
      <button
        type="button"
        onClick={onBack}
        className={`-ml-1 mb-2 flex min-h-11 items-center gap-1.5 rounded-lg px-1 font-sans text-[14px] font-semibold text-drift-text ${FOCUS}`}
      >
        <Icon name="voltar" size={18} />
        Voltar ao guia
      </button>
      <h2 id={`guia-${section.id}`} className="mb-2 font-display text-[22px] font-bold tracking-head text-drift-text">
        {section.title}
      </h2>
      <div className="space-y-3">{section.render()}</div>
    </section>
  )
}

// ─── Card ───────────────────────────────────────────────────────────────

export function GuideCard({ onClose, initialSection }: GuideCardProps) {
  const [openSection, setOpenSection] = useState<SectionId | null>(initialSection ?? null)
  const reduced = useReducedMotion()

  const active = openSection ? (SECTIONS.find((s) => s.id === openSection) ?? null) : null
  const title = initialSection === 'algos' ? 'Como a ordem funciona' : 'Manifesto e guia'

  // Slide horizontal entre níveis; prefers-reduced-motion → sem deslocamento.
  const enterX = reduced ? 0 : active ? 24 : -24
  const transition = reduced ? { duration: 0 } : MOTION.base

  return (
    <FullPageCard onClose={onClose} title={title} ariaLabel={title}>
      <div className="pb-8 pt-1 font-sans" data-testid="guide-card">
        <m.div
          key={active ? active.id : 'hub'}
          initial={{ opacity: 0, x: enterX }}
          animate={{ opacity: 1, x: 0 }}
          transition={transition}
        >
          {active ? (
            <SectionLevel section={active} onBack={() => setOpenSection(null)} />
          ) : (
            <HubLevel onOpen={setOpenSection} />
          )}
        </m.div>
      </div>
    </FullPageCard>
  )
}
