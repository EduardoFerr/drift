/**
 * OnboardingOverlay — primeiros passos v3.1 (de-para F87, design 11a–d).
 * Aparece UMA vez. Persiste `user_prefs.onboarding_done` ao concluir
 * ("Entrar no drift"), ao pular ("Pular", em todas as telas) ou ao ir
 * fazer o backup / importar a chave.
 *
 * Telas, na ordem (UX v3.1, item 9: as escolhas de privacidade vêm ANTES
 * da chave, porque os botões da chave saem do fluxo — antes, quem ia
 * fazer o backup nunca via a escolha de local):
 *   welcome  → 11a boas-vindas (sempre escura, como no design)
 *   swipes   → 11b gesto: arrastar só navega; Drift e Sink são botões
 *   location → 11d local: desligado / país / cidade
 *   stamp    → registro da data da conta no Bitcoin (item 6: a escolha
 *              fica visível e explicada; o padrão continua ligado)
 *   identity → 11c chave (só sem backup); é a última e conclui
 * As telas e a ordem vêm de `lib/guidance.tsx:ONBOARDING_RULES` (filtradas
 * por capabilities — quem já tem backup não vê a da chave). A regra 'manifest-rules' não tem tela no
 * v3.1: é registrada como dispensada junto com as outras ao concluir.
 *
 * Tela cheia, foco preso. Não fecha com Esc nem com toque no fundo (a
 * camada é empurrada com `dismiss: []`); só "Pular" ou concluir.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { setPref, usePrefsStore } from '../../lib/prefs'
import { ONBOARDING_RULES, filterApplicableRules } from '../../lib/guidance'
import { dismissRules, useCapabilitiesStore } from '../../lib/capabilities'
import type { LocationGranularity } from '../../types/drift'
import { DriftSymbol, Icon, Wordmark } from '../Brand/Brand'
import { BTN } from '../Boot/buttons'
import { Switch } from '../Settings/v31-ui'
import { useFocusTrap } from '../UI/useFocusTrap'

export interface OnboardingOverlayProps {
  onClose: () => void
  /** Abre o painel da chave na aba pedida ('backup' ou 'import'). */
  onOpenIdentity: (tab?: 'backup' | 'import') => void
}

/** Regras do guidance que têm tela no v3.1 (a ordem vem das regras). */
export const ONBOARDING_SCREEN_IDS = ['welcome', 'swipes', 'location', 'stamp', 'identity'] as const

const LOCATION_OPTIONS: { value: LocationGranularity; label: string }[] = [
  { value: 'off', label: 'Desligado' },
  { value: 'country', label: 'País' },
  { value: 'city', label: 'Cidade' },
]

const TITLE = 'tracking-head font-display text-[30px] font-semibold leading-[1.08] text-drift-text'
const LEAD = 'mt-3 text-[15px] leading-normal text-drift-body'

export function OnboardingOverlay({ onClose, onOpenIdentity }: OnboardingOverlayProps) {
  const [step, setStep] = useState(0)
  const rootRef = useRef<HTMLDivElement | null>(null)
  useFocusTrap(rootRef)

  // Capabilities filtram as regras (quem já fez backup pula 'identity').
  // Snapshot estável no mount: mudar no meio faria telas sumirem.
  const caps = useCapabilitiesStore((s) => s.caps)
  const consideredRules = useMemo(
    () => filterApplicableRules(ONBOARDING_RULES, caps),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )
  const applicableRules = useMemo(
    () => consideredRules.filter((r) => (ONBOARDING_SCREEN_IDS as readonly string[]).includes(r.id)),
    [consideredRules],
  )

  const currentRule = applicableRules[step]
  const isLast = step === applicableRules.length - 1
  const granularity = usePrefsStore((s) => s.location_granularity)
  const stampOn = usePrefsStore((s) => s.ots_stamping_enabled !== false)

  function persistDone() {
    // Store primeiro (síncrono) → persistência fire-and-forget. Esperar
    // o worker travava o fechamento com OPFS ocupado no boot.
    usePrefsStore.setState({ onboarding_done: true })
    setPref('onboarding_done', true).catch((err) => {
      console.warn('[OnboardingOverlay] setPref onboarding_done falhou:', err)
    })
    // Regras mostradas viram dispensadas: hints contextuais podem
    // reaparecer depois só para o que não foi visto.
    dismissRules(consideredRules.map((r) => r.id)).catch((err) => {
      console.warn('[OnboardingOverlay] dismissRules falhou:', err)
    })
  }

  function finish() {
    persistDone()
    onClose()
  }

  function next() {
    if (isLast) finish()
    else setStep((s) => s + 1)
  }

  function goToIdentity(tab: 'backup' | 'import') {
    // A chave é a última tela: quem sai por aqui já fez todas as escolhas.
    persistDone()
    onOpenIdentity(tab)
  }

  function chooseStamp(v: boolean) {
    usePrefsStore.setState({ ots_stamping_enabled: v })
    setPref('ots_stamping_enabled', v).catch((err) => {
      console.warn('[OnboardingOverlay] setPref ots_stamping_enabled falhou:', err)
    })
  }

  function chooseLocation(v: LocationGranularity) {
    usePrefsStore.setState({ location_granularity: v })
    setPref('location_granularity', v).catch((err) => {
      console.warn('[OnboardingOverlay] setPref location_granularity falhou:', err)
    })
  }

  // Todas as regras filtradas: conclui sem tela vazia.
  useEffect(() => {
    if (applicableRules.length === 0) finish()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  if (applicableRules.length === 0 || !currentRule) return null

  const dark = currentRule.id === 'welcome'
  let body: ReactNode
  let footer: ReactNode

  switch (currentRule.id) {
    case 'welcome':
      body = (
        <div className="-mt-10 flex flex-1 flex-col items-center justify-center px-7 text-center">
          <DriftSymbol size={180} />
          <div className="mt-[22px] text-drift-text">
            <Wordmark size={44} />
          </div>
          <h2 id="drift-onb-title" tabIndex={-1} data-autofocus className={`outline-none ${TITLE} mt-6`}>
            Ideia boa pega.
          </h2>
          <p className={LEAD}>Aqui um post só anda quando alguém passa adiante. Ninguém escolhe por você.</p>
        </div>
      )
      footer = (
        <button type="button" className={`${BTN.ink} w-full`} onClick={next}>
          Começar
        </button>
      )
      break
    case 'swipes':
      body = (
        <div className="flex-1 px-[22px] pt-5">
          <h2 id="drift-onb-title" tabIndex={-1} data-autofocus className={`outline-none ${TITLE}`}>
            Arrastar só navega.
          </h2>
          <p className={LEAD}>Para cima, o próximo. Para baixo, o anterior. Para os lados, as partes do post.</p>
          <ul className="mt-[22px] flex flex-col gap-3.5">
            <li className="flex items-center gap-3.5">
              <span className="flex h-[50px] w-[50px] flex-none items-center justify-center rounded-full bg-drift-red text-drift-on-red">
                <Icon name="drift" size={26} />
              </span>
              <div>
                <p className="text-[16px] font-semibold text-drift-text">Drift</p>
                <p className="text-[14px] leading-[1.4] text-drift-body">passa o post adiante, para quem confia em você.</p>
              </div>
            </li>
            <li className="flex items-center gap-3.5">
              <span className="flex h-[50px] w-[50px] flex-none items-center justify-center rounded-full border-[1.5px] border-drift-line bg-drift-surface text-drift-text">
                <Icon name="sink" size={24} />
              </span>
              <div>
                <p className="text-[16px] font-semibold text-drift-text">Sink</p>
                <p className="text-[14px] leading-[1.4] text-drift-body">
                  diminui o alcance. Não pune quem publicou e ninguém é avisado.
                </p>
              </div>
            </li>
          </ul>
          <p className="mt-[18px] text-[13px] leading-[1.45] text-drift-muted">
            Errou? Você tem <span className="font-mono">5</span> segundos para desfazer antes de o drift sair.
          </p>
        </div>
      )
      footer = (
        <button type="button" className={`${BTN.ink} w-full`} onClick={next}>
          Continuar
        </button>
      )
      break
    case 'identity':
      body = (
        <div className="flex-1 px-[22px] pt-5">
          <h2 id="drift-onb-title" tabIndex={-1} data-autofocus className={`outline-none ${TITLE}`}>
            Sua chave é sua conta.
          </h2>
          <p className={LEAD}>
            Ela foi criada neste aparelho. Sem e-mail, sem senha. Se perder, ninguém recupera. Guarde um backup: arquivo
            criptografado ou passkey.
          </p>
          <button
            type="button"
            onClick={() => goToIdentity('import')}
            className="mt-5 flex min-h-11 w-full items-center gap-3 rounded-2xl border border-drift-line p-4 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text"
          >
            <span className="text-drift-text">
              <Icon name="perfil" size={28} />
            </span>
            <span>
              <span className="block text-[15px] font-semibold text-drift-text">Já tenho uma chave</span>
              <span className="block text-[13px] leading-[1.4] text-drift-muted">Importar nsec</span>
            </span>
          </button>
        </div>
      )
      footer = (
        <>
          <button type="button" className={`${BTN.ghost} mb-1 w-full`} onClick={next}>
            Depois, em Ajustes
          </button>
          <button type="button" className={`${BTN.ink} w-full`} onClick={() => goToIdentity('backup')}>
            Fazer backup agora
          </button>
        </>
      )
      break
    case 'location':
      body = (
        <div className="flex-1 px-[22px] pt-5">
          <h2 id="drift-onb-title" tabIndex={-1} data-autofocus className={`outline-none ${TITLE}`}>
            Local fica desligado.
          </h2>
          <p className={LEAD}>
            Você escolhe a cada post se diz de onde veio. Aqui fica o padrão: desligado, país ou cidade. O ponto exato
            só se escolhe no próprio post.
          </p>
          <div
            role="radiogroup"
            aria-labelledby="drift-onb-title"
            className="mt-5 overflow-hidden rounded-2xl border border-drift-line bg-drift-surface"
          >
            {LOCATION_OPTIONS.map((o, i) => {
              const on = granularity === o.value
              return (
                <button
                  key={o.value}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => chooseLocation(o.value)}
                  className={`flex min-h-[54px] w-full items-center gap-3.5 px-4 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-drift-text ${
                    i ? 'border-t border-drift-line' : ''
                  }`}
                >
                  <span
                    aria-hidden
                    className={`h-[22px] w-[22px] flex-none rounded-full border-drift-text ${on ? 'border-[7px]' : 'border-2'}`}
                  />
                  <span className="text-[15px] font-semibold text-drift-text">{o.label}</span>
                </button>
              )
            })}
          </div>
        </div>
      )
      footer = (
        <button type="button" className={`${BTN.ink} w-full`} onClick={next}>
          {isLast ? 'Entrar no drift' : 'Continuar'}
        </button>
      )
      break
    case 'stamp':
      body = (
        <div className="flex-1 px-[22px] pt-5">
          <h2 id="drift-onb-title" tabIndex={-1} data-autofocus className={`outline-none ${TITLE}`}>
            Registrar a data da sua conta.
          </h2>
          <p className={LEAD}>
            O app registra no Bitcoin o dia em que sua conta nasceu. Isso prova há quanto tempo ela existe. Sem o
            registro, sua antiguidade fica zero e seus Drifts não entram no “espalharam”.
          </p>
          <div className="mt-5 flex min-h-16 items-center gap-3.5 rounded-2xl border border-drift-line bg-drift-surface px-4 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-semibold text-drift-text">
                Registrar a data no Bitcoin
              </p>
              <p className="mt-0.5 text-[13px] leading-[1.4] text-drift-muted">{stampOn ? 'Ligado' : 'Desligado'}</p>
            </div>
            <Switch checked={stampOn} onChange={chooseStamp} label="Registrar a data no Bitcoin" />
          </div>
          <p className="mt-[18px] text-[13px] leading-[1.45] text-drift-muted">
            Ligado, o app manda um resumo do seu post mais antigo a serviços públicos de registro de data. Eles veem
            seu IP e, depois que o registro sai, podem ligá-lo à sua chave. Dá para mudar em Ajustes › Privacidade.
          </p>
        </div>
      )
      footer = (
        <button type="button" className={`${BTN.ink} w-full`} onClick={next}>
          {isLast ? 'Entrar no drift' : 'Continuar'}
        </button>
      )
      break
    default:
      body = null
      footer = null
  }

  // Última tela sempre conclui com "Entrar no drift", seja qual for.
  if (isLast && currentRule.id !== 'location' && currentRule.id !== 'stamp' && currentRule.id !== 'identity') {
    footer = (
      <button type="button" className={`${BTN.ink} w-full`} onClick={next}>
        Entrar no drift
      </button>
    )
  }

  return (
    // design-system: ok — tela cheia de primeira execução (11a–d), sem
    // cabeçalho "voltar": FullPageCard não cabe; foco preso aqui mesmo.
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="drift-onb-title"
      data-theme={dark ? 'escuro' : undefined}
      data-step={currentRule.id}
      className="fixed inset-0 z-[60] flex flex-col bg-drift-bg font-sans text-drift-text"
    >
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col pt-[max(env(safe-area-inset-top),16px)]">
        <div className="flex gap-1 px-4 pt-2.5" aria-hidden>
          {applicableRules.map((r, i) => (
            <span key={r.id} className={`h-[3px] flex-1 rounded-sm ${i <= step ? 'bg-drift-text' : 'bg-drift-line'}`} />
          ))}
        </div>
        <p className="sr-only">
          Passo {step + 1} de {applicableRules.length}
        </p>
        {/* relative z-10: o conteúdo de baixo sobe com -mt-10 e cobria o "Pular". */}
        <div className="relative z-10 flex min-h-11 items-center justify-end px-2 pt-1.5">
          <button
            type="button"
            onClick={finish}
            className="min-h-11 rounded-lg px-2 text-[14px] font-semibold text-drift-muted hover:text-drift-text focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text"
          >
            Pular
          </button>
        </div>
        {body}
        <div className="px-4 pb-[max(env(safe-area-inset-bottom),34px)] pt-4">{footer}</div>
      </div>
    </div>
  )
}
