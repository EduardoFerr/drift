/**
 * Denunciar (v3.1 · telas 13a motivo → 13b detalhes → 13c enviada).
 *
 * Manifesto §25/§26: o cliente não escaneia nada; a moderação é reativa.
 * A denúncia é um evento público assinado (kind 9081 Drift + kind 1984
 * NIP-56); relays e listas decidem o que fazer. O drift não apaga nada
 * sozinho e não silencia ninguém sem você pedir:
 *  - nenhum motivo vem marcado; Continuar fica desligado até escolher;
 *  - canais oficiais (SaferNet, Disque 100…) só em "Conteúdo ilegal";
 *  - "Silenciar … também" começa desligado; em 13c, Silenciar e
 *    Bloquear são botões, nunca automáticos.
 *
 * Os 6 motivos da tela viram os 3 do protocolo (`ReportReason`):
 * ver `REPORT_CATEGORIES`.
 *
 * 13c aparece quando `onSubmit` termina sem erro e devolve algo
 * diferente de `false` (o PostViewer devolve true no sucesso).
 */

import { useEffect, useState } from 'react'
import type { ReportReason, Post } from '../../types/drift'
import { Icon } from '../Brand/Brand'
import { PeopleNames } from './ContagionViaChip'
import { useFollowsStore } from '../../lib/follows'
import { useUserMetadata } from '../../lib/profiles'
import { block, mute, useModLocalStore } from '../../lib/moderation-local'
import { Btn, Callout, FOCUS, Group, Row, ToggleRow } from '../Settings/v31-ui'
import { HeaderIconButton, V31Page } from '../Settings/v31-page'
import { profileName } from '../Profile/profile-utils'
import { useIdentitiesStore } from '../../lib/identities'
import { calculateUserWeight } from '../../lib/weight'
import { reportMayCount } from '../../lib/ranking'

/**
 * QA RS-08: a denúncia de quem ainda não tem peso vai para os relays,
 * mas não ajuda a esconder o post. Antes a tela não dizia isso (e ainda
 * sugeria uma identidade separada, que vale 0). `null` = ainda lendo.
 */
function useReportMayCount(): boolean | null {
  const me = useIdentitiesStore((s) => s.activeNpub)
  const [may, setMay] = useState<boolean | null>(null)
  useEffect(() => {
    if (!me) return
    let alive = true
    calculateUserWeight(me, Date.now())
      .then((w) => alive && setMay(reportMayCount(w)))
      .catch(() => alive && setMay(null))
    return () => {
      alive = false
    }
  }, [me])
  return me ? may : null
}

export type ReportCategory = 'spam' | 'harassment' | 'violence' | 'nudity' | 'illegal' | 'other'

export interface ReportCategoryOption {
  value: ReportCategory
  label: string
  /** Motivo enviado no evento (o protocolo tem 3). */
  reason: ReportReason
}

/** Ordem e textos da tela 13a. */
export const REPORT_CATEGORIES: readonly ReportCategoryOption[] = [
  { value: 'spam', label: 'Spam ou golpe', reason: 'spam' },
  { value: 'harassment', label: 'Assédio ou ódio', reason: 'harassment' },
  { value: 'violence', label: 'Violência', reason: 'harassment' },
  { value: 'nudity', label: 'Nudez sem aviso', reason: 'spam' },
  { value: 'illegal', label: 'Conteúdo ilegal', reason: 'illegal' },
  { value: 'other', label: 'Outro motivo', reason: 'spam' },
]

/** Só "Conteúdo ilegal" mostra os canais oficiais. */
export function showsOfficialChannels(category: ReportCategory): boolean {
  return category === 'illegal'
}

export interface ReportExtra {
  category: ReportCategory
  /** Texto livre de 13b (opcional). */
  details: string
}

export interface ReportModalProps {
  post: Post
  /** Aba Contágio: quem a pílula "↪ chegou por" mostrava — também perdem
   *  vínculo com esta denúncia (13b diz isso antes do envio). */
  vias?: readonly string[]
  pending: boolean
  /** Envia. `false` = falhou (fica em 13b); qualquer outro retorno = 13c.
   *  Quem abre o modal atualiza o feed ao fechar: daqui não sai
   *  `invalidateFeed`, senão o card some e leva a 13c junto. */
  onSubmit: (reason: ReportReason, extra?: ReportExtra) => Promise<void | boolean> | void | boolean
  onClose: () => void
}

type Step = 'reason' | 'details' | 'sent'

interface Channel {
  name: string
  sub: string
  url: string
}

/** Canais oficiais (só para "Conteúdo ilegal"). */
export const OFFICIAL_CHANNELS: readonly Channel[] = [
  { name: 'SaferNet Brasil', sub: 'denúncia anônima de crimes na internet', url: 'https://new.safernet.org.br/denuncie' },
  { name: 'Disque 100', sub: 'direitos humanos', url: 'tel:100' },
  { name: 'Fora do Brasil', sub: 'INHOPE: canal oficial de cada país', url: 'https://www.inhope.org/EN/articles/find-a-hotline' },
]

export function ReportModal({ post, vias = [], pending, onSubmit, onClose }: ReportModalProps) {
  const [step, setStep] = useState<Step>('reason')
  const [category, setCategory] = useState<ReportCategory | null>(null)
  const [details, setDetails] = useState('')
  const [muteToo, setMuteToo] = useState(false)
  const followsAuthor = useFollowsStore((s) => s.following.has(post.authorPub))
  const meta = useUserMetadata(post.authorPub)
  const name = profileName(meta, post.authorPub)
  const option = REPORT_CATEGORIES.find((c) => c.value === category) ?? null
  const mayCount = useReportMayCount()

  async function handleSend() {
    if (!option || pending) return
    const result = await onSubmit(option.reason, { category: option.value, details: details.trim() })
    if (result === false) return
    // Silenciar junto só se a pessoa ligou o interruptor.
    if (muteToo) await mute(post.authorPub)
    setStep('sent')
  }

  if (step === 'sent') {
    return <SentStep name={name} pub={post.authorPub} onClose={onClose} />
  }

  if (step === 'details' && option) {
    return (
      <V31Page
        ariaLabel={`Denunciar: ${option.label}`}
        left={<HeaderIconButton icon="voltar" label="Voltar" onClick={() => setStep('reason')} />}
        onEscape={onClose}
        testId="report-details"
      >
        <div className="pb-8 font-sans">
          <h2 className="tracking-head px-[18px] pt-1 font-display text-[24px] font-bold text-drift-text">{option.label}</h2>

          {showsOfficialChannels(option.value) ? (
            <>
              <p className="mx-[18px] mt-2 text-[14px] leading-[1.5] text-drift-body">
                Sua denúncia vai para os relays. Crimes também devem ir às autoridades, que podem agir fora da rede.
              </p>
              <Group className="!mt-3" >
                {OFFICIAL_CHANNELS.map((c) => (
                  <a
                    key={c.url}
                    href={c.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="official-channel"
                    className={`flex min-h-14 items-center gap-3.5 px-4 py-2 ${FOCUS}`}
                  >
                    <Icon name="link" size={22} className="text-drift-text" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] font-medium text-drift-text">{c.name}</span>
                      <span className="mt-0.5 block text-[12px] text-drift-muted">{c.sub}</span>
                    </span>
                    <Icon name="seta" size={18} className="text-drift-muted" />
                  </a>
                ))}
              </Group>
            </>
          ) : (
            <p className="mx-[18px] mt-2 text-[14px] leading-[1.5] text-drift-body">
              Sua denúncia vai para os relays. Cada relay decide o que fazer.
            </p>
          )}

          <div className="mx-4 mt-4">
            <label htmlFor="report-details" className="text-[13px] font-semibold text-drift-muted">
              Detalhes (opcional)
            </label>
            <textarea
              id="report-details"
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              maxLength={500}
              rows={3}
              placeholder="O que mais devemos saber?"
              className="mt-1.5 w-full resize-none rounded-xl bg-drift-surface px-3.5 py-3 text-[15px] leading-[1.45] text-drift-text ring-1 ring-inset ring-drift-line placeholder:text-drift-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text"
            />
          </div>

          <Group className="!mt-3">
            <ToggleRow icon="silenciar" label={`Silenciar ${name} também`} checked={muteToo} onChange={setMuteToo} />
          </Group>

          {/* Aba Contágio (§24 emendado: nenhum sinal escondido) — dito ANTES do envio. */}
          <p role="note" data-testid="report-contagion-note" className="mx-[18px] mt-3 text-[12px] leading-[1.5] text-drift-muted">
            {followsAuthor && <>Em Boca a boca, o que vem de {name} passa a chegar menos, sem volta. </>}
            {vias.length > 0 && (
              <>
                {followsAuthor ? 'O mesmo vale para ' : 'Em Boca a boca, o que vem de '}
                <PeopleNames pubs={vias} withKey />, que {vias.length > 1 ? 'trouxeram' : 'trouxe'} este post
                {!followsAuthor && ', passa a chegar menos, sem volta'} (registro só neste aparelho).{' '}
              </>
            )}
            Denúncia é para spam, golpe ou abuso. Para o que só não te agrada, use Sink.
          </p>
          {mayCount === false && (
            <p role="note" data-testid="report-weight-note" className="mx-[18px] mt-3 text-[12px] leading-[1.5] text-drift-muted">
              Sua conta ainda é nova aqui: a denúncia vai para os relays, mas ainda não ajuda a esconder o post. Isso vem
              com tempo na rede e com o apoio de outras pessoas.
            </p>
          )}
          {/* Reporter vai PÚBLICO nos dois eventos (9081 + 1984). Sem sugerir
              identidade separada: ela não tem peso e a denúncia dela vale 0
              (QA RS-08); quem corre risco tem os canais oficiais e o bloqueio. */}
          <Callout className="mx-4 mt-3">
            <span role="note" aria-label="aviso de privacidade de quem denuncia">
              Sua chave pública vai junto: {name} pode ver quem denunciou. Se isso te expõe, silenciar ou bloquear
              resolve só para você, sem aviso a ninguém. A denúncia não pode ser desfeita.
            </span>
          </Callout>

          <div className="mx-4 mt-4">
            <Btn kind="ink" className="w-full" onClick={() => void handleSend()} disabled={pending} testId="report-send">
              {pending ? 'Enviando…' : 'Enviar denúncia'}
            </Btn>
          </div>
        </div>
      </V31Page>
    )
  }

  // 13a — motivo
  return (
    <V31Page
      ariaLabel="Denunciar post"
      title="Denunciar"
      left={<HeaderIconButton icon="fechar" label="Fechar" onClick={onClose} />}
      onEscape={onClose}
      testId="report-reason"
    >
      <div className="pb-8 font-sans">
        <p className="mx-[18px] text-[15px] leading-[1.45] text-drift-text">
          O que há de errado com este post {meta?.displayName || meta?.name ? `de ${name}` : `(${name})`}?
        </p>
        <div
          role="radiogroup"
          aria-label="motivo da denúncia"
          className="mx-3 mt-3 divide-y divide-drift-line overflow-hidden rounded-2xl bg-drift-surface ring-1 ring-inset ring-drift-line"
        >
          {REPORT_CATEGORIES.map((c) => {
            const on = category === c.value
            return (
              <button
                key={c.value}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setCategory(c.value)}
                className={`flex min-h-14 w-full items-center gap-3.5 px-4 text-left ${FOCUS}`}
              >
                <span
                  aria-hidden="true"
                  className={`flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full ring-2 ring-inset ${
                    on ? 'ring-drift-text' : 'ring-drift-line'
                  }`}
                >
                  {on && <span className="h-3 w-3 rounded-full bg-drift-text" />}
                </span>
                <span className="text-[15px] font-medium text-drift-text">{c.label}</span>
              </button>
            )
          })}
        </div>
        <p className="mx-[18px] mt-3 text-[12px] leading-[1.5] text-drift-muted">
          A denúncia é um evento público assinado pela sua chave. Relays e listas que você usa podem agir; o drift não
          apaga nada sozinho.
        </p>
        <div className="mx-4 mt-4">
          <Btn
            kind={category ? 'ink' : 'line'}
            className="w-full"
            disabled={!category}
            onClick={() => category && setStep('details')}
            testId="report-continue"
          >
            Continuar
          </Btn>
        </div>
      </div>
    </V31Page>
  )
}

function SentStep({ name, pub, onClose }: { name: string; pub: string; onClose: () => void }) {
  const muted = useModLocalStore((s) => s.muted.has(pub))
  const blocked = useModLocalStore((s) => s.blocked.has(pub))
  return (
    <V31Page
      ariaLabel="Denúncia enviada"
      left={<HeaderIconButton icon="fechar" label="Fechar" onClick={onClose} />}
      onEscape={onClose}
      testId="report-sent"
    >
      <div className="pb-8 font-sans">
        <div className="px-[18px] pt-2">
          <Icon name="check" size={34} className="text-drift-ok" />
          <h2 className="tracking-head mt-2 font-display text-[26px] font-bold leading-[1.15] text-drift-text">
            Denúncia enviada aos relays.
          </h2>
          <p className="mt-2 text-[14px] leading-[1.5] text-drift-body">
            Cada relay decide o que fazer. O post continua no seu feed até você silenciar ou bloquear.
          </p>
        </div>
        <Group>
          <Row
            icon="silenciar"
            label={muted ? `${name} silenciado` : `Silenciar ${name}`}
            sub="some do seu feed"
            right={muted ? <Icon name="check" size={18} /> : undefined}
            onClick={
              muted
                ? undefined
                : () => {
                    void mute(pub)
                  }
            }
          />
          <Row
            icon="fechar"
            label={blocked ? `${name} bloqueado` : `Bloquear ${name}`}
            sub="nada dessa pessoa aparece para você; ninguém é avisado"
            right={blocked ? <Icon name="check" size={18} /> : undefined}
            onClick={
              blocked
                ? undefined
                : () => {
                    void block(pub)
                  }
            }
          />
        </Group>
        <div className="mx-4 mt-4">
          <Btn kind="ink" className="w-full" onClick={onClose} testId="report-done">
            Voltar ao feed
          </Btn>
        </div>
      </div>
    </V31Page>
  )
}
