/**
 * Tradução do estado do boot para a tela de abertura v3.1 (14a/14b).
 * Puro (sem React, sem DOM) para teste em node.
 *
 * Regra do de-para F01–F04: até 8 s só aparece a abertura (14a); depois
 * disso, ou se o boot falhar, aparece a lista de checks com textos
 * humanos (14b). A lista mono antiga (◌✓◐✗ + nomes técnicos) sai.
 */
import type { BootState } from '../../lib/bootstrap'

/** Depois deste tempo sem terminar, a abertura vira 14b. */
export const BOOT_SLOW_MS = 8_000

export type CheckTone = 'ok' | 'pending' | 'alert'

export interface BootCheck {
  id: 'browser' | 'db' | 'key' | 'net'
  label: string
  value: string
  tone: CheckTone
}

export interface BootReport {
  /** 'splash' = 14a; 'slow' = 14b (demorando ou falhou). */
  view: 'splash' | 'slow'
  title: string
  text: string
  checks: BootCheck[]
  /** Banco e chave prontos: dá para abrir com o que está salvo. */
  canOpenOffline: boolean
  /** Texto do rodapé da 14a. */
  status: string
  /** Mensagem técnica do erro (só quando o boot falhou). */
  errorDetail: string | null
}

const LOCAL_STEPS = new Set(['idle', 'isolation', 'db', 'seed'])

function dbCheck(s: BootState): BootCheck {
  const label = 'Banco local'
  if (s.storage === 'opfs' || s.storage === 'kvvfs') return { id: 'db', label, value: 'ok', tone: 'ok' }
  if (s.storage === 'memory') return { id: 'db', label, value: 'só nesta sessão', tone: 'alert' }
  if (s.step === 'error') return { id: 'db', label, value: 'não abriu', tone: 'alert' }
  if (s.dbSlow) return { id: 'db', label, value: 'ainda organizando', tone: 'alert' }
  if (s.step === 'db' || s.step === 'seed') return { id: 'db', label, value: 'abrindo…', tone: 'pending' }
  return { id: 'db', label, value: 'aguardando', tone: 'pending' }
}

function keyCheck(s: BootState): BootCheck {
  const label = 'Sua chave'
  if (s.identity) return { id: 'key', label, value: 'ok', tone: 'ok' }
  if (s.step === 'error') return { id: 'key', label, value: 'não carregou', tone: 'alert' }
  if (s.step === 'identity') return { id: 'key', label, value: 'carregando…', tone: 'pending' }
  return { id: 'key', label, value: 'aguardando', tone: 'pending' }
}

function netCheck(s: BootState, slow: boolean): BootCheck {
  const label = 'Rede'
  if (s.relays && s.relays.length > 0) {
    const ok = s.relays.filter((r) => r.ok).length
    if (ok === 0) return { id: 'net', label, value: 'nenhum relay respondeu', tone: 'alert' }
    if (ok < s.relays.length) return { id: 'net', label, value: `${ok} de ${s.relays.length} responderam`, tone: 'ok' }
    return { id: 'net', label, value: 'ok', tone: 'ok' }
  }
  if (s.step === 'sync' || s.step === 'relays') {
    return slow
      ? { id: 'net', label, value: 'nenhum relay respondeu', tone: 'alert' }
      : { id: 'net', label, value: 'conectando…', tone: 'pending' }
  }
  return { id: 'net', label, value: 'aguardando', tone: 'pending' }
}

export function describeBoot(s: BootState, slow: boolean): BootReport {
  const failed = s.step === 'error'
  const checks: BootCheck[] = []
  if (s.isolated === false) {
    checks.push({ id: 'browser', label: 'Navegador', value: 'sem isolamento · recarregue', tone: 'alert' })
  }
  checks.push(dbCheck(s), keyCheck(s), netCheck(s, slow))

  const localReady = s.storage !== null && s.identity !== null
  const canOpenOffline = localReady && !failed

  let status = 'Conectando…'
  if (s.seedProgress && s.seedProgress.done < s.seedProgress.total) {
    status = `Preparando dados de teste · ${s.seedProgress.done} de ${s.seedProgress.total}`
  } else if (s.dbProgress) {
    status = s.dbProgress
  } else if (LOCAL_STEPS.has(s.step)) {
    status = 'Abrindo os dados deste aparelho…'
  }

  let title: string
  let text: string
  if (failed) {
    title = 'O drift não abriu.'
    text = 'Tentar de novo não apaga nada. Se continuar, veja as outras opções.'
  } else if (canOpenOffline) {
    title = 'A rede está demorando.'
    text = 'Você pode abrir com o que já está salvo neste aparelho.'
  } else {
    title = 'Está demorando para abrir.'
    text = 'Os dados deste aparelho ainda estão abrindo. Tentar de novo é seguro: nada se perde.'
  }

  return {
    view: failed || slow ? 'slow' : 'splash',
    title,
    text,
    checks,
    canOpenOffline,
    status,
    errorDetail: failed ? s.error : null,
  }
}
