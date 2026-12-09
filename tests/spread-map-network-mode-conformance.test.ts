// SpreadMap network mode — LOCK_VIA_TEST conformance.
//
// Source: Satoshi+Ted maps audit 2026-05-21. Modo `network` adicionado
// pra fechar gap semântico (user pensava que "global" era "minha rede"
// mas é agregação global). Network filtra spreads por follows do user.
//
// Cobre:
//   1. Type `SpreadMapMode` declarado e usado consistentemente
//   2. SQL `network` faz IN (SELECT following_pub FROM follows WHERE follower_pub = ?)
//   3. SQL `network` NÃO toca em lens_edges, posts.score, reports (scope-limited)
//   4. UI ModeToggle tem 3 botões (post + global + network)
//   5. ModeBtn `network` é disabled quando anônimo
//   6. Empty states distintos (anônimo / sem follows / sem GPS na rede)

import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

const HOOK = readFileSync('src/hooks/useSpreadMap.ts', 'utf8')

describe('SpreadMap network mode — type system', () => {
  it('declares SpreadMapMode type with 3 values', () => {
    expect(HOOK).toMatch(
      /export type SpreadMapMode\s*=\s*'post'\s*\|\s*'global'\s*\|\s*'network'/,
    )
  })

})

describe('SpreadMap network mode — SQL scope (Satoshi)', () => {
  it('buildNetworkData query usa IN (SELECT following_pub FROM follows)', () => {
    expect(HOOK).toMatch(
      /spreader_pub\s+IN\s*\(\s*SELECT\s+following_pub\s+FROM\s+follows\s+WHERE\s+follower_pub\s*=\s*\?\s*\)/,
    )
  })

  it('buildNetworkData NÃO faz JOIN com lens_edges (scope-limited)', () => {
    const match = HOOK.match(
      /async function buildNetworkData[\s\S]*?^}/m,
    )
    expect(match, 'buildNetworkData function not found').not.toBeNull()
    const body = match![0]
    expect(body, 'NÃO pode tocar em lens_edges').not.toMatch(/lens_edges/)
    expect(body, 'NÃO pode tocar em posts.score').not.toMatch(/p\.score|posts\.score/)
    expect(body, 'NÃO pode tocar em reports').not.toMatch(/\bFROM\s+reports\b/)
  })

  it('buildNetworkData usa LIMIT 2000 (mesmo cap do global)', () => {
    const match = HOOK.match(
      /async function buildNetworkData[\s\S]*?^}/m,
    )
    expect(match![0]).toMatch(/LIMIT\s+2000/)
  })
})

describe('SpreadMap network mode — hook signature', () => {
  it('useSpreadMap aceita 3 modes', () => {
    expect(HOOK).toMatch(/mode:\s*SpreadMapMode\s*=\s*'post'/)
  })

  it('hook re-fetch on followsVersion change (network reflete state atual)', () => {
    expect(HOOK).toMatch(/followsVersion/)
    expect(HOOK).toMatch(/useFollowsStore.*following\.size/)
  })

  it('hook retorna empty pra mode network sem activeNpub (anônimo)', () => {
    expect(HOOK).toMatch(
      /mode\s*===\s*'network'\s*&&\s*!activeNpub/,
    )
  })
})

describe('SpreadMap WoT colors opt-in (Satoshi+Ted plan D)', () => {

  it('UserPrefs declara lens_show_in_map default false', () => {
    const types = readFileSync('src/types/drift.ts', 'utf8')
    expect(types).toMatch(/lens_show_in_map:\s*boolean/)
    expect(types).toMatch(/lens_show_in_map:\s*false/)
  })

  it('prefs.ts deserialize case lens_show_in_map', () => {
    const prefs = readFileSync('src/lib/prefs.ts', 'utf8')
    expect(prefs).toMatch(/case 'lens_show_in_map'/)
    expect(prefs).toMatch(/target\.lens_show_in_map\s*=\s*value === '1'/)
  })

  it('SuaLenteCard tem MapColorsToggle (3º toggle isActive)', () => {
    const card = readFileSync('src/components/Settings/SuaLenteCard.tsx', 'utf8')
    expect(card).toMatch(/MapColorsToggle/)
    expect(card).toMatch(/setPref\('lens_show_in_map'/)
  })

})

describe('SpreadMap global como rede social geográfica (Satoshi+Ted plan E)', () => {
  it('SpreadMapData declara field `nodes: GlobalNode[]`', () => {
    const types = readFileSync('src/types/drift.ts', 'utf8')
    expect(types).toMatch(/export interface GlobalNode/)
    expect(types).toMatch(/npub:\s*string/)
    expect(types).toMatch(/spreadCount:\s*number/)
    expect(types).toMatch(/nodes:\s*GlobalNode\[\]/)
  })

  it('buildGlobalNodes dedupa por spreader_pub + sort desc por count', () => {
    expect(HOOK).toMatch(/function buildGlobalNodes/)
    expect(HOOK).toMatch(/seen\.set\(npub/)
    expect(HOOK).toMatch(/existing\.spreadCount\s*\+=\s*1/)
    expect(HOOK).toMatch(/sort\(\(a,\s*b\)\s*=>\s*b\.spreadCount\s*-\s*a\.spreadCount\)/)
  })

  it('SELECT global/network inclui spreader_pub na query', () => {
    // VirtualArcRow precisa expor spreader_pub
    expect(HOOK).toMatch(/spreader_pub:\s*string/)
    expect(HOOK).toMatch(/s\.spreader_pub\s+AS\s+spreader_pub/)
  })

  it('buildPostData retorna nodes: [] (dedup não faz sentido em post único)', () => {
    const postMatch = HOOK.match(/async function buildPostData[\s\S]*?(?=\n\/\/)/m)
    expect(postMatch).not.toBeNull()
    expect(postMatch![0]).toMatch(/nodes:\s*\[\]/)
  })

})

describe('SpreadMap K=1 doxx defense (Satoshi devsec C 2026-05-21)', () => {
  it('hook exporta isUserSoloSpreader pure helper', () => {
    expect(HOOK).toMatch(/export function isUserSoloSpreader\b/)
  })

  it('helper retorna false quando activeNpub null (anônimo)', () => {
    // Pattern check: precisa de early return pra !activeNpub
    expect(HOOK).toMatch(/if\s*\(\s*!activeNpub\s*\|\|\s*!data\s*\)\s*return false/)
  })

  it('helper checa totalSpreads === 1 + firstSpread.spreaderPub', () => {
    expect(HOOK).toMatch(/data\.totalSpreads\s*!==\s*1/)
    expect(HOOK).toMatch(/data\.firstSpread\?\.spreaderPub\s*===\s*activeNpub/)
  })

  it('threat-model-maps.md existe + cobre 5 vetores', () => {
    const doc = readFileSync('Docs/threat-model-maps.md', 'utf8')
    expect(doc).toMatch(/K=1.*doxx|K=1-DOXX/i)
    expect(doc).toMatch(/Location disclosure|LD/i)
    expect(doc).toMatch(/Relay correlation|RC/i)
    expect(doc).toMatch(/Follow-graph leak/i)
    expect(doc).toMatch(/Trust coloration/i)
  })
})

// v3.1 leva 5: o MapOverlay (MapLibre) saiu da barra; o Mapa é o MapScreen
// (SVG local). Os invariantes de entrada se mantêm nele.
describe('Mapa da barra (v3.1) — MapScreen', () => {
  const MS = readFileSync('src/components/Map/MapScreen.tsx', 'utf8')
  const APP_SRC = readFileSync('src/App.tsx', 'utf8')
  it('abre em Global por padrão', () => {
    expect(MS).toMatch(/initialMode = 'global'/)
  })
  it('a barra abre o MapScreen (não o MapOverlay)', () => {
    expect(APP_SRC).toMatch(/component: MapScreen/)
    expect(APP_SRC).not.toMatch(/function MapOverlay/)
  })
  it('título "Mapa" sem contador de eventos', () => {
    expect(MS).toMatch(/title="Mapa"/)
    expect(MS).not.toMatch(/eventsReceived/)
  })
})
