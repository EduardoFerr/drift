/**
 * Lente (v3.1 · tela 16a) — controle da Trust Lens.
 *
 * Duas estratégias em segmentado: "Quem você segue" (PPR Trust, com
 * força 0..100% e pontos em 0/50/100) e "Mais recentes" (cronológica,
 * sem força). O título descreve o efeito ("Levemente prioriza quem você
 * segue · 30%"), não um adjetivo.
 *
 * Manifesto §24 (carve-out view-layer): a força afeta APENAS `s_local`
 * no view-boundary do feed. NUNCA persiste em `posts.score`, NUNCA sai
 * em evento. Força 0 = ordem pública bit-exata (applyLensToPost).
 *
 * Persistência: `lens_strength` (REAL 0..1) em `user_prefs`, local.
 */

import { useEffect, useState } from 'react'
import { setLensStrength, useLensStore } from '../../lib/trust-lens'
import { db } from '../../lib/db'
import { usePrefsStore, setPref } from '../../lib/prefs'
import {
  listLenses,
  setActiveLens,
  useLensRegistryStore,
} from '../../lib/lens/registry'
import { FullPageCard } from '../UI/FullPageCard'
import { Collapse } from '../UI/Collapse'
import { Btn, Callout, Card, FOCUS, Segmented, Switch } from './v31-ui'
import { LENS_STOPS, lensHelper, lensLabel } from './lens-labels'

interface CardProps {
  onClose: () => void
}

const SNAP_STOPS = LENS_STOPS
const SNAP_THRESHOLD = 0.06 // ±6% de ímã em torno dos pontos

const STOP_LABELS: Record<(typeof LENS_STOPS)[number], string> = {
  0: 'ordem pública',
  0.5: 'meio a meio',
  1: 'quase só sua rede',
}

/** Nome curto de cada estratégia no segmentado. */
const LENS_SHORT: Record<string, string> = {
  'ppr-trust': 'Quem você segue',
  chronological: 'Mais recentes',
}

/** Grava a força em user_prefs (local). */
function persistStrength(next: number): void {
  void db.run(
    `INSERT INTO user_prefs (key, value) VALUES ('lens_strength', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [String(next)],
  )
}

export function SuaLenteCard({ onClose }: CardProps) {
  const strength = useLensStore((s) => s.strength)
  const [local, setLocal] = useState<number>(strength)
  // Registro reativo: activeId muda → re-render (Cronológica não tem força).
  const activeId = useLensRegistryStore((s) => s.activeId)
  // `version`: re-render quando lentes chegam ao registro.
  useLensRegistryStore((s) => s.version)
  const lenses = listLenses()
  const showStrengthControls = activeId === 'ppr-trust'

  // Sincroniza com a store se mudar de fora (ex.: boot).
  useEffect(() => {
    setLocal(strength)
  }, [strength])

  function commitStrength(raw: number) {
    let next = Math.max(0, Math.min(1, raw))
    for (const stop of SNAP_STOPS) {
      if (Math.abs(next - stop) <= SNAP_THRESHOLD) {
        next = stop
        break
      }
    }
    setLocal(next)
    setLensStrength(next)
    persistStrength(next)
  }

  /** "Voltar para a ordem pública": lente de quem você segue em 0%. */
  function backToPublicOrder() {
    setActiveLens('ppr-trust')
    commitStrength(0)
    onClose()
  }

  const pct = Math.round(local * 100)
  const isActive = local > 0

  return (
    <FullPageCard onClose={onClose} title="Lente" ariaLabel="Lente — ordem do feed só neste aparelho">
      <div className="flex min-h-full flex-col px-4 pb-6 font-sans">
        <p className="text-[14px] leading-[1.5] text-drift-body">
          A lente muda a ordem só no seu aparelho. Ninguém mais vê, e a ordem pública continua a mesma.
        </p>

        <div className="mt-3.5">
          <Segmented
            ariaLabel="estratégia da lente"
            value={activeId}
            onChange={(id) => setActiveLens(id)}
            items={lenses.map((l) => ({ value: l.id, label: LENS_SHORT[l.id] ?? l.name }))}
          />
        </div>

        {/* Lentes que usam força: título do efeito, controle com pontos
            em 0/50/100 e a explicação. Cronológica não tem força. */}
        {showStrengthControls ? (
          <Card className="mt-4 p-4">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-[16px] font-semibold leading-snug text-drift-text" data-testid="lens-label">
                {lensLabel(local)}
              </span>
              <b className="shrink-0 font-mono text-[16px] font-semibold text-drift-text">{pct}%</b>
            </div>

            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={pct}
              onChange={(e) => commitStrength(Number(e.target.value) / 100)}
              aria-label="força da lente"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct}
              aria-valuetext={`${lensLabel(local)}, ${pct}%`}
              className={`mt-2 h-11 w-full cursor-pointer appearance-none rounded-full bg-transparent ${FOCUS} [&::-moz-range-thumb]:h-[26px] [&::-moz-range-thumb]:w-[26px] [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-drift-text [&::-moz-range-thumb]:bg-drift-surface [&::-webkit-slider-runnable-track]:h-1 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-thumb]:-mt-[11px] [&::-webkit-slider-thumb]:h-[26px] [&::-webkit-slider-thumb]:w-[26px] [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-drift-text [&::-webkit-slider-thumb]:bg-drift-surface`}
              style={{
                background: `linear-gradient(to right, var(--drift-text) 0%, var(--drift-text) ${pct}%, var(--drift-surf2, var(--drift-surface-2)) ${pct}%, var(--drift-surf2, var(--drift-surface-2)) 100%) center / 100% 4px no-repeat`,
              }}
            />

            {/* Pontos 0/50/100: tocar leva ao ponto. */}
            <div className="-mx-1 flex justify-between">
              {SNAP_STOPS.map((stop) => {
                const at = Math.abs(local - stop) < SNAP_THRESHOLD
                return (
                  <button
                    key={stop}
                    type="button"
                    onClick={() => commitStrength(stop)}
                    aria-pressed={at}
                    aria-label={`${STOP_LABELS[stop]}, ${stop * 100}%`}
                    className={`min-h-11 rounded-lg px-1 text-[13px] font-medium ${FOCUS} ${
                      at ? 'text-drift-text' : 'text-drift-muted'
                    }`}
                  >
                    {STOP_LABELS[stop]}
                  </button>
                )
              })}
            </div>

            <p className="mt-2 text-[14px] leading-[1.5] text-drift-body">{lensHelper(local)}</p>
          </Card>
        ) : (
          <Card className="mt-4 p-4">
            <p className="text-[14px] leading-[1.5] text-drift-body">
              {lenses.find((l) => l.id === activeId)?.description ?? ''}
            </p>
          </Card>
        )}

        {showStrengthControls && (
          <Callout className="mt-3">Quanto mais alto, menos vozes novas chegam até você.</Callout>
        )}

        {/* Ajustes finos da lente de quem você segue. Ficam SEMPRE no DOM
            (desabilitados com a lente em 0): sem salto de layout ao mexer
            na força (CLS). LOCK_VIA_TEST: sua-lente-cls-conformance. */}
        {showStrengthControls && (
          <div className="mt-4">
            <ReorderIndicatorToggle disabled={!isActive} />
            <PprDecayToggle disabled={!isActive} />
            <MapColorsToggle disabled={!isActive} />
          </div>
        )}

        <ComoFuncionaCollapse />

        <div className="flex-1" />
        <div className="mt-6 space-y-2.5">
          <Btn className="w-full" onClick={onClose}>
            Ver o feed com esta lente
          </Btn>
          <Btn kind="ghost" className="w-full" onClick={backToPublicOrder} testId="lens-public-order">
            Voltar para a ordem pública
          </Btn>
        </div>
      </div>
    </FullPageCard>
  )
}

/**
 * Sub-toggle "mostrar quando a lente reordenou" — PR-5 (2026-05-20).
 *
 * Default OFF. Quando ON, o LensInspector chip muda de estilo (filled
 * + glyph ↕) pra marcar explicitamente posts afetados pelo reorder.
 * Útil pra user power validar comportamento da lente; novice user
 * prefere o chip discreto default.
 *
 * `disabled` (Lily CLS fix 2026-05-28): renderizado SEMPRE no DOM; quando
 * a lente está off (strength 0) fica desabilitado + dimmed. Espaço
 * reservado constante = zero layout shift ao mover o slider.
 */
function ReorderIndicatorToggle({ disabled }: { disabled: boolean }) {
  const enabled = usePrefsStore((s) => s.lens_show_reorder_indicator)
  return (
    <ToggleRow
      disabled={disabled}
      title="Marcar o que a lente mudou"
      description={
        'Os posts que a lente subiu ganham uma marca.'
      }
      checked={enabled}
      ariaLabel="mostrar indicador quando a lente reordenou posts"
      onChange={(checked) => {
        void setPref('lens_show_reorder_indicator', checked)
      }}
    />
  )
}

/**
 * Sub-toggle "decay temporal nos follows antigos" — GAP-1 (2026-05-20).
 *
 * Default OFF (preserva math canônico bit-exact). Quando ON, edges
 * antigos pesam menos no walk PPR — útil pra user com grafo de follows
 * antigo + comportamento atual divergente. Half-life fixa em 30 dias.
 *
 * Aplicado APENAS no walk-time — `lens_edges.influence` no SQLite
 * permanece bit-exact (writer não muda).
 *
 * `disabled` (Lily CLS fix 2026-05-28): ver ReorderIndicatorToggle.
 */
function PprDecayToggle({ disabled }: { disabled: boolean }) {
  const enabled = usePrefsStore((s) => s.lens_ppr_decay_enabled)
  return (
    <ToggleRow
      disabled={disabled}
      title="Esquecer quem sumiu"
      description="Quem você segue e está sem atividade há 30 dias pesa menos."
      checked={enabled}
      ariaLabel="aplicar decay temporal a follows antigos"
      onChange={(checked) => {
        void setPref('lens_ppr_decay_enabled', checked)
      }}
    />
  )
}

/**
 * Sub-toggle "mostrar confiança no mapa" — Trust Lens D 2026-05-21.
 *
 * Default OFF (Satoshi audit anterior: cor por trust list vaza info
 * adversarial pra observer casual com acesso ao device). Quando ON,
 * nós do SpreadMap (modo global/network) ganham cor por tier discreto
 * de PPR score: blue (low) → yellow (mid) → orange (high). Spreader
 * sem edge → cor default (preserva privacy quem não está na rede).
 *
 * Manifesto §24 view-layer + §28 zero novo dado vazado.
 *
 * `disabled` (Lily CLS fix 2026-05-28): ver ReorderIndicatorToggle.
 */
function MapColorsToggle({ disabled }: { disabled: boolean }) {
  const enabled = usePrefsStore((s) => s.lens_show_in_map)
  return (
    <ToggleRow
      disabled={disabled}
      title="Mostrar a lente no mapa"
      description="Os pontos do mapa ganham tom pela sua rede. Só você vê."
      checked={enabled}
      ariaLabel="colorir pins do mapa por confiança local"
      onChange={(checked) => {
        void setPref('lens_show_in_map', checked)
      }}
    />
  )
}

/**
 * ToggleRow — linha de sub-toggle opt-in da lente (Lily CLS fix 2026-05-28).
 *
 * Extraído dos 3 sub-toggles (reorder/decay/mapa) pra centralizar o
 * handling de `disabled`: quando a lente está off (strength 0) a linha
 * fica dimmed, o checkbox `disabled` (não-clicável), e um hint discreto
 * "ative a lente pra usar" aparece no lugar onde antes não havia nada —
 * mantendo a altura aproximadamente constante e evitando layout shift.
 *
 * O `opacity`/`color` transita suavemente, mas respeita
 * prefers-reduced-motion (motion-reduce:transition-none).
 */
function ToggleRow({
  disabled,
  title,
  description,
  checked,
  ariaLabel,
  onChange,
}: {
  disabled: boolean
  title: string
  description: string
  checked: boolean
  ariaLabel: string
  onChange: (checked: boolean) => void
}) {
  return (
    <div
      className={`flex min-h-16 items-center justify-between gap-3 border-t border-drift-line py-2 transition-opacity duration-200 motion-reduce:transition-none ${
        disabled ? 'opacity-50' : 'opacity-100'
      }`}
    >
      <div className="min-w-0 space-y-0.5">
        <span className="block font-sans text-[15px] font-medium text-drift-text">{title}</span>
        <span className="block font-sans text-[12px] leading-snug text-drift-muted">
          {disabled ? 'Suba a força da lente para usar.' : description}
        </span>
      </div>
      <Switch checked={checked} disabled={disabled} label={ariaLabel} onChange={onChange} />
    </div>
  )
}

/**
 * Sub-card colapsável "como funciona" — info densa (PageRank, NIP-02,
 * manifesto §24) escondida atrás de disclosure. User power que quer
 * entender expande; novice ignora.
 */
function ComoFuncionaCollapse() {
  // Phase 6 (2026-05-20): expansão default vem da flag user pref —
  // menu_detail_show_how_it_works. Quando true, abre automaticamente.
  const defaultOpen = usePrefsStore((s) => s.menu_detail_show_how_it_works)
  const showAlgorithm = usePrefsStore((s) => s.menu_detail_show_algorithm)
  const showManifesto = usePrefsStore((s) => s.menu_detail_show_manifesto)
  const [open, setOpen] = useState(defaultOpen)
  // Reage a mudança da pref pós-mount (user toggle no Menu Detalhado).
  useEffect(() => {
    setOpen(defaultOpen)
  }, [defaultOpen])
  return (
    <div className="mt-2 border-t border-drift-line pt-1">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex min-h-11 w-full items-center justify-between gap-2 font-sans text-[13px] font-semibold text-drift-text focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text"
      >
        <span>Como funciona</span>
        <span aria-hidden="true">{open ? '−' : '+'}</span>
      </button>
      {/* Collapse (grid-rows + opacity) — expand/collapse suave em vez de
          pop instantâneo. Respeita prefers-reduced-motion. pt-3 fica DENTRO
          do Collapse pra não reservar espaço quando colapsado. */}
      <Collapse open={open}>
        <div className="space-y-2 pb-1 pt-2 font-sans text-[13px] leading-[1.5] text-drift-body">
          <p>
            <b className="font-semibold text-drift-text">Grafo:</b> usa quem
            você acompanha + posts que você deu drift.
          </p>
          {/* Parágrafo de algoritmo gateado por menu_detail_show_algorithm
              (Phase 6). Default off — só entusiastas precisam do nome. */}
          {showAlgorithm && (
            <p>
              <b className="font-semibold text-drift-text">Cálculo:</b>{' '}
              influência local de cada autor sobre o seu feed (algoritmo
              Personalized PageRank).
            </p>
          )}
          <p>
            <b className="font-semibold text-drift-text">Local:</b> tudo no
            seu dispositivo. Não vaza, não é compartilhada, não fica em
            cache na nuvem.
          </p>
          {/* Manifesto §24 gateado por menu_detail_show_manifesto
              (Phase 6). Default off — jargão normativo. */}
          {showManifesto && (
            <p className="pt-1 text-drift-muted">
              Manifesto §24 — visualização local, não ranking canônico.
              Você pode desligar a qualquer momento e o feed volta ao normal.
            </p>
          )}
        </div>
      </Collapse>
    </div>
  )
}
