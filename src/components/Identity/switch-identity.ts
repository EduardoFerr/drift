/**
 * Trocar a identidade ativa (v3.1 · 10b e 07a). Pede confirmação, ativa
 * e recarrega o app: sync e feed recomeçam limpos com a nova chave.
 * Arquivo próprio para o Perfil usar sem puxar a tela 10b.
 */
import { dialog } from '../../lib/dialog'
import { setActiveIdentity } from '../../lib/identities'

/** Troca a identidade ativa e recarrega (sync e feed recomeçam limpos). */
export async function switchIdentity(
  npub: string,
  label: string,
  deps: {
    confirm?: typeof dialog.confirm
    activate?: (npub: string) => Promise<void>
    reload?: () => void
  } = {},
): Promise<boolean> {
  const ask = deps.confirm ?? dialog.confirm
  const ok = await ask(`Trocar para ${label}? O app recarrega para mostrar o feed desta identidade.`, {
    title: 'Trocar identidade',
    okLabel: 'Trocar',
  })
  if (!ok) return false
  await (deps.activate ?? setActiveIdentity)(npub)
  ;(deps.reload ?? (() => window.location.reload()))()
  return true
}

