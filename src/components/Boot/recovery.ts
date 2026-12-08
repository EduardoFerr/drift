/**
 * Saídas de recuperação da abertura (antes dentro de `BootView` em
 * App.tsx). Comportamento preservado:
 *
 * - `reloadPage`: só recarrega. Não apaga nada.
 * - `forceUpdateAndReload`: desregistra service workers e limpa Cache
 *   Storage antes de recarregar (resolve deploy novo com HTML velho em
 *   cache). Não toca em banco, chave nem ajustes.
 * - `wipeLocalAndReload`: apaga OPFS + IndexedDB + localStorage e então
 *   força a atualização. Apaga também a chave deste aparelho. Só deve ser
 *   chamado depois de confirmação explícita na tela.
 */

export function reloadPage(): void {
  window.location.reload()
}

export async function forceUpdateAndReload(): Promise<void> {
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations()
      await Promise.all(regs.map((r) => r.unregister().catch(() => false)))
    }
  } catch {
    /* best-effort */
  }
  try {
    if ('caches' in window) {
      const keys = await caches.keys()
      await Promise.all(keys.map((k) => caches.delete(k).catch(() => false)))
    }
  } catch {
    /* best-effort */
  }
  const url = new URL(window.location.href)
  url.searchParams.set('_drift_force_reload', String(Date.now()))
  window.location.replace(url.toString())
}

export async function wipeLocalAndReload(): Promise<void> {
  try {
    const root = await navigator.storage?.getDirectory?.()
    if (root) {
      for await (const [name] of (
        root as unknown as { entries: () => AsyncIterable<[string, FileSystemHandle]> }
      ).entries()) {
        try {
          await root.removeEntry(name, { recursive: true })
        } catch {
          /* ignora falha de uma entrada */
        }
      }
    }
  } catch {
    /* OPFS best-effort */
  }
  try {
    const dbs = await indexedDB.databases?.()
    for (const d of dbs ?? []) if (d.name) indexedDB.deleteDatabase(d.name)
  } catch {
    /* IDB best-effort */
  }
  try {
    localStorage.clear()
  } catch {
    /* best-effort */
  }
  // Sem limpar SW + caches o SW serve o index.html velho → loop.
  await forceUpdateAndReload()
}
