/**
 * "Sem mapa externo" — escolha local do Mapa (Ajustes › Mapa).
 *
 * Ligado: o Mapa não pede tile a servidor nenhum e usa o desenho local
 * (CityMap, SVG). Desligado (padrão): mapa de fundo OpenFreeMap ou o servidor
 * próprio de `map_tile_url_template`.
 *
 * Fica na mesma tabela `user_prefs` do SQLite (chave `map_external_off`,
 * '1'/'0'), mas NÃO passa por src/lib/prefs.ts: assim só os chunks do Mapa
 * e dos Ajustes carregam este código e o entry não cresce. `loadPrefs`
 * ignora a chave (cai no `default` do switch). Nunca sai do aparelho (§28).
 *
 * Até a leitura terminar, `loaded` é false: o Mapa espera antes de pedir
 * qualquer tile — quem escolheu "sem mapa externo" não vaza nem um pedido.
 */

import { useEffect, useSyncExternalStore } from 'react'
import { db } from './db'

export const MAP_EXTERNAL_OFF_KEY = 'map_external_off'

// Store mínima (sem zustand: um export a menos do entry para este chunk).
type State = { externalOff: boolean; loaded: boolean }
let state: State = { externalOff: false, loaded: false }
const listeners = new Set<() => void>()

export const mapBasePref = {
  getState: (): State => state,
  setState: (next: Partial<State>): void => {
    state = { ...state, ...next }
    listeners.forEach((l) => l())
  },
  subscribe: (l: () => void): (() => void) => {
    listeners.add(l)
    return () => { listeners.delete(l) }
  },
}

let loading: Promise<void> | null = null

export function loadMapBasePref(): Promise<void> {
  if (mapBasePref.getState().loaded) return Promise.resolve()
  if (loading) return loading
  loading = (async () => {
    let off = false
    try {
      const row = await db.get<{ value: string }>(`SELECT value FROM user_prefs WHERE key = ?`, [MAP_EXTERNAL_OFF_KEY])
      off = row?.value === '1'
    } catch {
      // Sem banco (teste, erro passageiro): fica o padrão.
    }
    mapBasePref.setState({ externalOff: off, loaded: true })
  })().finally(() => { loading = null })
  return loading
}

export async function setMapExternalOff(off: boolean): Promise<void> {
  mapBasePref.setState({ externalOff: off, loaded: true })
  await db.run(
    `INSERT INTO user_prefs (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [MAP_EXTERNAL_OFF_KEY, off ? '1' : '0'],
  )
}

/** Hook: lê a escolha (carrega do banco na primeira vez). */
export function useMapExternalOff(): { externalOff: boolean; loaded: boolean } {
  const s = useSyncExternalStore(mapBasePref.subscribe, mapBasePref.getState)
  useEffect(() => { void loadMapBasePref() }, [])
  return s
}
