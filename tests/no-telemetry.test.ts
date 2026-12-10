/**
 * No-telemetry / no-fingerprinting conformance test.
 *
 * Origem: revisão adversarial 2026-05-02.
 * Claims testadas: PRIVACY.md ("sem telemetria"/"sem fingerprinting"),
 * manifesto §25 (sem scan automático), invariante #7.
 *
 * **Premissa:** PRIVACY.md afirma "Sem telemetria. Sem analytics. Sem
 * reports automáticos de erro. (`grep` no repositório confirma)" e "Sem
 * fingerprinting de usuário entre sessões além do que o navegador expõe
 * naturalmente". Estas são claims **públicas** — Marshall (legal-2026-05-02
 * Cenário F) trata como evidência defensiva LGPD/ANPD se forem
 * **continuamente verificáveis**. Este test transforma a prosa em prova
 * executável.
 *
 * Falha do teste = regressão da claim pública = potencial liability
 * jurídica (defesa "tratamento não acontece" enfraquece). Tratar como
 * P0 em CI.
 *
 * **Escopo:** scan estático de `src/**\/*.{ts,tsx}` (Node fs disponível
 * em vitest — testes existentes já mockam db; aqui não mockamos nada,
 * só lemos source).
 *
 * **Falsos positivos esperados:** strings em comentários explicando
 * O QUE NÃO FAZER. Mitigamos com regex que pula linhas que começam
 * com `*` (JSDoc) ou `//` quando a string é precedida de palavra de
 * negação. Whitelist explícita pra arquivos onde menção é deliberada
 * (este arquivo, docs).
 *
 * **TODO humano antes do merge:**
 * - Validar deny-list de domínios analytics — adicionar mais se conhecer.
 * - Decidir se `it.todo` virajobs falhantes (recomendado após refactor de
 *   `upload.ts` pra UserPrefs).
 */

import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const SRC_ROOT = join(__dirname, '..', 'src')
const ROOT = join(__dirname, '..')

/** Recursive walk yielding all .ts/.tsx files under `dir`. */
function walkSource(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const st = statSync(full)
    if (st.isDirectory()) {
      out.push(...walkSource(full))
    } else if (/\.(ts|tsx)$/.test(entry)) {
      out.push(full)
    }
  }
  return out
}

interface Match {
  file: string
  line: number
  text: string
  pattern: string
}

/**
 * Scan all source files for any pattern. Returns matches with file/line.
 * Skips lines that look like comments-of-prohibition (line starts with
 * `*` or `//` AND mentions a negation word) — best-effort but generous.
 */
function scanSource(patterns: { name: string; re: RegExp }[]): Match[] {
  const files = walkSource(SRC_ROOT)
  const hits: Match[] = []
  for (const file of files) {
    const content = readFileSync(file, 'utf8')
    const lines = content.split('\n')
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      const trimmed = line.trim()
      // Skip pure comment lines that are documenting prohibition.
      const isComment = trimmed.startsWith('*') || trimmed.startsWith('//')
      const negates = /\b(NÃO|NAO|NOT|sem|without|never|jamais|proibid|forbidden|deny|skip)\b/i.test(line)
      if (isComment && negates) continue
      for (const { name, re } of patterns) {
        if (re.test(line)) {
          hits.push({
            file: relative(ROOT, file),
            line: i + 1,
            text: trimmed.slice(0, 200),
            pattern: name,
          })
        }
      }
    }
  }
  return hits
}

describe('PRIVACY.md claim: "Sem telemetria. Sem analytics. Sem reports automáticos de erro."', () => {
  it('código fonte não importa SDKs de telemetria/analytics conhecidos', () => {
    // Deny-list de imports de SDKs analytics. Lista cresce — humano
    // adicione conforme conhecer (Datadog RUM, LogRocket, FullStory etc.).
    const patterns = [
      { name: 'sentry', re: /from\s+['"]@sentry\/[^'"]+['"]/ },
      { name: 'mixpanel', re: /from\s+['"]mixpanel(-browser)?['"]/ },
      { name: 'amplitude', re: /from\s+['"]@?amplitude(\/[^'"]+)?['"]/ },
      { name: 'plausible', re: /from\s+['"]plausible-tracker['"]/ },
      { name: 'posthog', re: /from\s+['"]posthog-js['"]/ },
      { name: 'datadog-rum', re: /from\s+['"]@datadog\/[^'"]+['"]/ },
      { name: 'logrocket', re: /from\s+['"]logrocket['"]/ },
      { name: 'hotjar', re: /from\s+['"]@?hotjar(\/[^'"]+)?['"]/ },
      { name: 'fullstory', re: /from\s+['"]@?fullstory(\/[^'"]+)?['"]/ },
      { name: 'segment', re: /from\s+['"]@?segment\/[^'"]+['"]/ },
    ]
    const hits = scanSource(patterns)
    expect(hits, `Telemetry/analytics SDK detected:\n${formatHits(hits)}`).toEqual([])
  })

  it('código fonte não chama URLs analytics conhecidos via string literal', () => {
    // URLs analytics que aparecem em código fonte — pegamos antes do
    // fetch ser construído.
    const patterns = [
      { name: 'google-analytics', re: /google-analytics\.com|googletagmanager\.com|gtag\(/i },
      { name: 'mixpanel', re: /api\.mixpanel\.com/i },
      { name: 'segment', re: /api\.segment\.(com|io)/i },
      { name: 'sentry-ingest', re: /\.ingest\.sentry\.io|sentry\.io\/api/i },
      { name: 'plausible', re: /plausible\.io\/api\/event/i },
      { name: 'amplitude', re: /api\.amplitude\.com/i },
      { name: 'cloudflare-analytics', re: /static\.cloudflareinsights\.com/i },
      { name: 'vercel-analytics', re: /vitals\.vercel-(insights|analytics)\.com/i },
    ]
    const hits = scanSource(patterns)
    expect(hits, `Analytics endpoint detected:\n${formatHits(hits)}`).toEqual([])
  })

  it('navigator.sendBeacon não é chamado (vetor clássico de telemetria silenciosa)', () => {
    const patterns = [
      { name: 'sendBeacon', re: /\bnavigator\.sendBeacon\b|\bsendBeacon\s*\(/ },
    ]
    const hits = scanSource(patterns)
    expect(hits, `sendBeacon usage:\n${formatHits(hits)}`).toEqual([])
  })
})

describe('PRIVACY.md claim: "Sem fingerprinting de usuário entre sessões"', () => {
  it('código fonte não usa APIs de fingerprinting clássicas', () => {
    // APIs reconhecidamente usadas pra fingerprinting (EFF Panopticlick
    // / FingerprintJS catalogo). Whitelist explícita: nenhuma desta
    // lista deve aparecer no Drift cliente oficial.
    const patterns = [
      // `\.toDataURL` cru pega QRCode.toDataURL (lib npm legítima usada pra
      // export visual de nsec — não é fingerprinting, é UX). Restringir
      // a `canvas`/`ctx` (nomes convencionais de HTMLCanvasElement) reduz
      // false-positive sem deixar passar fingerprint real.
      { name: 'canvas-fingerprint', re: /\b(?:canvas|ctx|context)\.toDataURL\s*\(/ },
      { name: 'audio-fingerprint', re: /new\s+(Offline)?AudioContext\b/ },
      { name: 'webgl-vendor', re: /UNMASKED_VENDOR_WEBGL|UNMASKED_RENDERER_WEBGL/ },
      { name: 'ua-high-entropy', re: /getHighEntropyValues/ },
      { name: 'battery-api', re: /\bnavigator\.getBattery\b/ },
      { name: 'installed-apps', re: /getInstalledRelatedApps/ },
      { name: 'media-devices-enum', re: /enumerateDevices/ },
      { name: 'fingerprintjs', re: /from\s+['"]@?fingerprintjs(\/[^'"]+)?['"]/ },
    ]
    const hits = scanSource(patterns)
    expect(hits, `Fingerprinting API detected:\n${formatHits(hits)}`).toEqual([])
  })
})

describe('invariante #8: "nsec NUNCA sai do dispositivo"', () => {
  it('JSON.stringify não é aplicado próximo a variáveis nomeadas como nsec/secretKey/privKey em transport', () => {
    // Heurística estática: JSON.stringify nas mesmas 5 linhas de um
    // identificador `nsec`/`secretKey`/`privKey`/`privateKey` em código
    // de transport. False-positives possíveis — decisão humana se
    // expandir whitelist.
    //
    // Limitamos a transport/sync/probe/rebroadcast — onde dados saem
    // do device. Em identity.ts/crypto.ts é legítimo serializar como
    // parte de export consciente.
    const transportFiles = [
      'src/lib/sync.ts',
      'src/lib/probe.ts',
      'src/lib/rebroadcast.ts',
    ]
    const danger = /\b(nsec|secretKey|privKey|privateKey)\b/
    const stringify = /JSON\.stringify\b/
    const hits: Match[] = []
    for (const rel of transportFiles) {
      const full = join(ROOT, rel)
      let content: string
      try {
        content = readFileSync(full, 'utf8')
      } catch {
        // Arquivo pode não existir em todas as fases — tudo bem,
        // skip silently. Falha apenas se existir e contiver match.
        continue
      }
      const lines = content.split('\n')
      for (let i = 0; i < lines.length; i++) {
        if (!danger.test(lines[i])) continue
        // Janela de ±5 linhas
        const lo = Math.max(0, i - 5)
        const hi = Math.min(lines.length - 1, i + 5)
        for (let j = lo; j <= hi; j++) {
          if (stringify.test(lines[j])) {
            hits.push({
              file: rel,
              line: i + 1,
              text: lines[i].trim().slice(0, 200),
              pattern: `nsec-near-stringify (line ${j + 1} stringifies)`,
            })
            break
          }
        }
      }
    }
    expect(hits, `nsec serialization risk:\n${formatHits(hits)}`).toEqual([])
  })

  // TODO Barney: smoke-test dinâmico em Playwright.
  // Monkey-patch WebSocket.prototype.send + window.fetch durante
  // bootstrap+post flow; assert nenhum payload contém os 32 bytes
  // do nsec gerado. Exige Playwright em CI — fora de escopo deste PR.
  it.todo('smoke-test dinâmico: nsec não aparece em nenhum WebSocket.send/fetch payload')
})

describe('Marshall finding: sovereignty endpoints customizáveis via UserPrefs', () => {
  // Shipped 2026-05-17 (Marshall NEEDS-FIX A+B+C): upload.ts e SpreadMap
  // agora leem UserPrefs.upload_endpoint / map_tile_url_template como
  // override. Default constante preserva comportamento histórico.
  it('upload.ts lê de UserPrefs.upload_endpoint via getUploadEndpoint()', () => {
    const src = readFileSync('src/lib/upload.ts', 'utf8')
    // Endpoint default preservado como constante
    expect(src).toMatch(/NOSTR_BUILD_ENDPOINT_DEFAULT/)
    // Função reader que combina pref + default
    expect(src).toMatch(/getUploadEndpoint/)
    expect(src).toMatch(/getPrefs\(\)\.upload_endpoint/)
    // fetchWithProgress usa getUploadEndpoint(), NÃO a constante direta
    expect(src).toMatch(/fetchWithProgress\(getUploadEndpoint\(\)/)
  })

  // v3.1 rodada 3: o mapa de fundo (MapLibre + deck.gl) voltou à tela Mapa.
  // O único pedido de tile a servidor de mapa sai de lá — URLs só em
  // src/lib/map-tiles.ts (OpenFreeMap ou o servidor próprio da pessoa), MapLibre
  // e deck.gl só nos arquivos do chunk preguiçoso do mapa. Com "Sem mapa
  // externo", nada é pedido (CityMap, SVG local).
  it('tile de mapa só é pedido pelo mapa de fundo (arquivos conhecidos)', () => {
    const TILE_URLS = new Set(['src/lib/map-tiles.ts'])
    const MAP_LIBS = new Set([
      'src/components/Map/SpreadMap.tsx',
      'src/components/Map/useMapDeps.ts',
      'src/components/Map/spreadMapLayers.ts',
    ])
    const files = [
      ...readdirSyncRec('src').filter((f) => /\.(ts|tsx)$/.test(f)),
    ]
    for (const f of files) {
      const src = readFileSync(f, 'utf8')
      const rel = f.replace(/\\/g, '/')
      if (!TILE_URLS.has(rel)) expect(src, f).not.toMatch(/basemaps\.cartocdn\.com|tile\.openstreetmap\.org|tiles\.openfreemap\.org/)
      if (!MAP_LIBS.has(rel)) expect(src, f).not.toMatch(/['"]maplibre-gl['"/]|['"]@deck\.gl\//)
    }
  })

  it('tiles: servidor próprio só https com {z}{x}{y}; sem ele, OpenFreeMap', () => {
    const src = readFileSync('src/lib/map-tiles.ts', 'utf8')
    expect(src).toMatch(/startsWith\('https:\/\/'\)/)
    expect(src).toMatch(/\{z\}[\s\S]*\{x\}[\s\S]*\{y\}/)
  })

  it('moderation.ts getReportThreshold aceita override (UserPrefs.report_threshold_override)', () => {
    const src = readFileSync('src/lib/moderation.ts', 'utf8')
    // Signature aceita override opcional
    expect(src).toMatch(/getReportThreshold\([^)]*override\?\s*:\s*number/)
    // A recomputação global (events.ts) lê a pref e a entrega ao motor
    // puro (ranking.ts), que a repassa a getReportThreshold. Desde a
    // auditoria 2026-11-03 a moderação é derivada lá, não em moderation.ts.
    const events = readFileSync('src/lib/events.ts', 'utf8')
    expect(events).toMatch(/getPrefs\(\)/)
    expect(events).toMatch(/thresholdOverride:\s*prefs\.report_threshold_override\b/)
    const ranking = readFileSync('src/lib/ranking.ts', 'utf8')
    expect(ranking).toMatch(/getReportThreshold\(activeUsers,\s*reason,\s*opts\?\.thresholdOverride\)/)
  })

  it.todo('Quando IPFS gateway entrar (Fase 6+), endpoint vem de UserPrefs (não hardcoded)')
})

function formatHits(hits: Match[]): string {
  if (hits.length === 0) return '(none)'
  return hits
    .map((h) => `  ${h.file}:${h.line} [${h.pattern}] ${h.text}`)
    .join('\n')
}

function readdirSyncRec(dir: string): string[] {
  const out: string[] = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = `${dir}/${e.name}`
    if (e.isDirectory()) out.push(...readdirSyncRec(full))
    else out.push(full)
  }
  return out
}
