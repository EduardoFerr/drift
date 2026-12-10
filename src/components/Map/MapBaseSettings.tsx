/**
 * Ajustes › Mapa › "Mapa de fundo": "Sem mapa externo" e "Seu servidor de
 * tiles". Mostrado no MapViewCard (SettingsCards), mas vive no chunk do
 * MapScreen (reexportado de lá), junto do código que decide o mapa.
 */

import { useEffect, useState } from 'react'
import { setPref, usePrefsStore } from '../../lib/prefs'
import { setMapExternalOff, useMapExternalOff } from '../../lib/map-base-pref'
import { isValidTileUrl, tileUrlProblem, tileUrlProblemText } from '../../lib/map-tiles'
import { Btn, FOCUS, Group, Note, ToggleRow } from '../Settings/v31-ui'

export function MapBaseSettings() {
  const { externalOff } = useMapExternalOff()
  const template = usePrefsStore((s) => s.map_tile_url_template)
  return (
    <>
      <Group title="Mapa de fundo">
        <ToggleRow
          label="Sem mapa externo"
          sub="Usa o desenho local do aparelho. Nenhuma imagem de mapa é pedida a outro servidor."
          checked={externalOff}
          onChange={(v) => void setMapExternalOff(v)}
        />
        {!externalOff && <TileServerField value={isValidTileUrl(template) ? template.trim() : ''} />}
      </Group>
      <Note>
        {externalOff
          ? 'O mapa mostra lugares e caminhos sobre uma grade, sem ruas nem fronteiras.'
          : 'Por padrão, as imagens do mapa vêm do OpenFreeMap, com dados do OpenStreetMap. Esse servidor vê o seu endereço de internet quando o mapa carrega.'}
      </Note>
    </>
  )
}

/** Campo "Seu servidor de tiles": só https com {z}, {x} e {y}. */
function TileServerField({ value }: { value: string }) {
  const [local, setLocal] = useState(value)
  const [touched, setTouched] = useState(false)
  useEffect(() => { setLocal(value); setTouched(false) }, [value])
  const problem = local.trim() ? tileUrlProblem(local) : null
  const dirty = local.trim() !== value
  const save = () => {
    setTouched(true)
    if (problem) return
    void setPref('map_tile_url_template', local.trim())
  }
  const showProblem = touched && !!problem
  return (
    <div className="space-y-2 px-4 py-3.5">
      <label htmlFor="map-tile-url" className="block font-sans text-[15px] font-medium text-drift-text">
        Seu servidor de tiles
      </label>
      <input
        id="map-tile-url"
        type="url"
        inputMode="url"
        value={local}
        onChange={(e) => { setLocal(e.target.value); setTouched(false) }}
        onKeyDown={(e) => { if (e.key === 'Enter') save() }}
        placeholder="https://tiles.exemplo.org/{z}/{x}/{y}.png"
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        aria-invalid={showProblem}
        aria-describedby="map-tile-url-hint"
        className={`min-h-12 w-full rounded-xl bg-drift-surface px-3.5 font-sans text-[15px] text-drift-text ring-[1.5px] ring-inset placeholder:text-drift-muted ${showProblem ? 'ring-drift-warning' : 'ring-drift-line'} ${FOCUS}`}
      />
      <p
        id="map-tile-url-hint"
        data-testid="map-tile-url-hint"
        className={`font-sans text-[12px] leading-snug ${showProblem ? 'text-drift-warning' : 'text-drift-muted'}`}
        aria-live="polite"
      >
        {showProblem
          ? tileUrlProblemText(problem!)
          : value
            ? 'Em uso. Limpe para voltar ao padrão.'
            : 'Opcional. Endereço https com {z}, {x} e {y}.'}
      </p>
      <div className="flex gap-2">
        <Btn kind="ink" className="flex-1" onClick={save} disabled={!dirty} ariaLabel="Salvar servidor de tiles">
          Salvar
        </Btn>
        <Btn
          kind="line"
          className="flex-1 disabled:opacity-50"
          onClick={() => { setLocal(''); setTouched(false); void setPref('map_tile_url_template', '') }}
          disabled={value === ''}
          ariaLabel="Limpar servidor de tiles"
        >
          Limpar
        </Btn>
      </div>
    </div>
  )
}
