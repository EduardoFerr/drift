/**
 * Bundle chunks structure — snapshot da composição de chunks.
 *
 * Complementa `tests/bundle-chunks-conformance.test.ts` (ratchet por
 * tamanho) e `tests/cwv-conformance.test.ts` (entry size + total).
 * Este guard defende a ESTRUTURA do bundle, não o tamanho: se alguém
 * quebrar `manualChunks` em `vite.config.ts` (remover regex de
 * vendor-nostr, deixar helia eager, mergear vendor-identity de volta
 * em vendor-nostr, etc.), o split desfeito é silenciosamente refletido
 * só num aumento de tamanho — que os ratchets capturam tarde demais
 * (depois que vendor-X gordo já invalidou o cache do user).
 *
 * Filosofia:
 *   - Cada `it` defende uma propriedade arquitetural do split:
 *       * lazy chunks NÃO devem aparecer em `<link rel="modulepreload">`
 *         (senão o browser baixa eager e o ganho é zero)
 *       * eager chunks DEVEM aparecer em modulepreload (vendor split
 *         só justifica cache stability se preload está lá)
 *       * chunks-chave (vendor-identity, helia-deps, nostr-extras,
 *         MapScreen) DEVEM existir — se sumiram, alguém mergeou de
 *         volta sem atualizar este teste
 *       * Não devem surgir vendor-* novos não-listados (catches accidental
 *         split por novo regex em manualChunks)
 *
 *   - Match por prefixo + hash, conservador: chunks rotacionam hash a
 *     cada build (vendor-motion-DOsOIYRC.js → vendor-motion-XXXXXX.js).
 *
 *   - Skip behavior: se `dist/` ausente, skip com warning (consistente
 *     com cwv-conformance + bundle-chunks-conformance).
 *
 * Como rodar:
 *   npm run build && npm run test -- bundle-chunks-structure
 */

import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(__dirname, '..')
const DIST = join(ROOT, 'dist')
const DIST_ASSETS = join(DIST, 'assets')
const DIST_INDEX = join(DIST, 'index.html')

/**
 * Chunks que DEVEM ser eager (modulepreload presente em index.html).
 * Critical path do TTI — sem preload, browser descobre tarde via parser
 * do entry chunk e o waterfall fica em serie.
 */
const EAGER_PRELOAD_EXPECTED: ReadonlyArray<string> = [
  'vendor-react',
  'vendor-nostr',
  'vendor-motion',
  'nostr-extras',
]

/**
 * Chunks que NÃO podem ser eager (preload os promove a critical path,
 * derrotando o split). Estes são os chunks que `vite.config.ts`
 * `modulePreload.resolveDependencies` filtra explicitamente.
 *
 * MapScreen + ThreadView são lazy via React.lazy em src/App.tsx (não
 * filtrados em config porque Vite não os pulla pro preload graph), mas
 * defendemos mesmo assim — se alguém fizer eager import acidental, o
 * preload aparece.
 *
 * 2026-12-09: maplibre-gl, spreadMapLayers, SpreadMap e tesselator
 * saíram da lista — o mapa da v3.1 era SVG local (MapScreen).
 * 2026-12-10 (rodada 3): o mapa de fundo (MapLibre + deck.gl) voltou à
 * tela Mapa, atrás de import() — maplibre-gl, spreadMapLayers (deck.gl)
 * e SpreadMap voltam à lista.
 */
const LAZY_NOT_PRELOADED: ReadonlyArray<string> = [
  'vendor-identity',
  'helia-deps',
  'rebroadcast',
  'MapScreen',
  'SpreadMap',
  'spreadMapLayers',
  'maplibre-gl',
  'ThreadView',
  'IdentityPanel',
  'IdentitySwitcher',
]

/**
 * Chunks que DEVEM existir em dist/assets/. Lista positiva: se algum
 * sumiu, ou manualChunks foi quebrado, ou refactor moveu o conteúdo
 * sem atualizar este teste. Em qualquer caso, force a consciência.
 *
 * vendor-react + vendor-nostr + vendor-motion já cobertos via
 * EAGER_PRELOAD_EXPECTED. Aqui ficam os lazy críticos.
 */
const REQUIRED_CHUNKS: ReadonlyArray<{ prefix: string; reason: string }> = [
  { prefix: 'vendor-react', reason: 'React core eager (cache stability)' },
  { prefix: 'vendor-nostr', reason: 'Nostr core eager (signing)' },
  { prefix: 'vendor-motion', reason: 'Framer Motion eager (PostCard mount)' },
  { prefix: 'vendor-identity', reason: 'V9.21 split — qrcode + bip39/bip32 lazy' },
  { prefix: 'nostr-extras', reason: 'V9.34c split — nip44/nip98 + ciphers lazy' },
  { prefix: 'helia-deps', reason: 'Track B (NIP-94 pin) super-lazy' },
  { prefix: 'MapScreen', reason: 'Mapa v3.1 lazy via React.lazy em App.tsx' },
  { prefix: 'SpreadMap', reason: 'Mapa de fundo (MapLibre + deck.gl) lazy via React.lazy no MapScreen' },
  { prefix: 'spreadMapLayers', reason: 'deck.gl (ArcLayer/ScatterplotLayer/MapboxOverlay) via import() em useMapDeps' },
  { prefix: 'maplibre-gl', reason: 'MapLibre GL via import() em useMapDeps' },
]

/**
 * Lista FECHADA de prefixos vendor-*. Se um vendor-XXXX novo aparecer
 * sem entry aqui, é provavelmente split acidental por regex novo em
 * manualChunks — quebrando a estabilidade de cache.
 */
const KNOWN_VENDOR_PREFIXES: ReadonlySet<string> = new Set([
  'vendor-react',
  'vendor-nostr',
  'vendor-motion',
  'vendor-identity',
])

interface Inspection {
  hasDist: boolean
  indexHtml: string
  assetFiles: string[]
  preloadedAssets: Set<string>
  /** Conteúdo do entry chunk (script type=module do index.html). */
  entrySource: string
}

function inspect(): Inspection {
  if (!existsSync(DIST) || !existsSync(DIST_INDEX) || !existsSync(DIST_ASSETS)) {
    return { hasDist: false, indexHtml: '', assetFiles: [], preloadedAssets: new Set(), entrySource: '' }
  }
  const indexHtml = readFileSync(DIST_INDEX, 'utf8')
  const assetFiles = readdirSync(DIST_ASSETS).filter((f) => f.endsWith('.js'))

  // Extrai todos os modulepreload de /assets/*.js
  const preloadedAssets = new Set<string>()
  const re = /<link\s+rel="modulepreload"[^>]*\bhref="\/assets\/([^"]+\.js)"/g
  let m: RegExpExecArray | null
  while ((m = re.exec(indexHtml)) !== null) {
    preloadedAssets.add(m[1])
  }

  const entryMatch = indexHtml.match(
    /<script\s+type="module"[^>]*\bsrc="\/assets\/(index-[A-Za-z0-9_-]+\.js)"/,
  )
  const entrySource = entryMatch ? readFileSync(join(DIST_ASSETS, entryMatch[1]), 'utf8') : ''

  return { hasDist: true, indexHtml, assetFiles, preloadedAssets, entrySource }
}

const inspection = inspect()

/**
 * Casa `<prefix>-<hash>.js` em uma lista de nomes. Retorna o nome
 * completo ou `null` se nenhum match.
 *
 * Hash Vite: alfanumérico + `_-`. Não casa `.` (evita `workbox-window.prod.es5-XXXX.js`
 * fora do prefixo desejado — quem quer aquele chunk especifica
 * `workbox-window.prod.es5` como prefix).
 */
function findChunk(files: ReadonlyArray<string>, prefix: string): string | null {
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`^${escaped}-[A-Za-z0-9_-]+\\.js$`)
  return files.find((f) => re.test(f)) ?? null
}

/**
 * Retorna `true` se algum arquivo em `preloaded` casar o prefixo.
 */
function isPrefixPreloaded(preloaded: ReadonlySet<string>, prefix: string): boolean {
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`^${escaped}-[A-Za-z0-9_-]+\\.js$`)
  for (const f of preloaded) if (re.test(f)) return true
  return false
}

describe('Bundle chunks structure — composition guard', () => {
  describe('preflight', () => {
    it('dist/ existe (rode `npm run build` antes)', () => {
      if (!inspection.hasDist) {
        // eslint-disable-next-line no-console
        console.warn(
          '[bundle-chunks-structure] dist/ ausente — skipping structure checks. ' +
            'Rode `npm run build` antes.',
        )
      }
      expect(true).toBe(true)
    })
  })

  describe('eager preload (modulepreload em index.html)', () => {
    /**
     * Defende: entry chunk traz consigo via <link rel="modulepreload">
     * os vendors críticos (react, nostr, motion). Sem isso, vendor
     * split degrada TTI em vez de melhorar cache stability — descoberta
     * vira serie em vez de parallel.
     */
    it.skipIf(!inspection.hasDist)(
      'entry chunk has expected eager preload partners (vendor-react, vendor-nostr, vendor-motion, nostr-extras)',
      () => {
        for (const prefix of EAGER_PRELOAD_EXPECTED) {
          const preloaded = isPrefixPreloaded(inspection.preloadedAssets, prefix)
          expect(
            preloaded,
            `Esperava <link rel="modulepreload" href="/assets/${prefix}-*.js"> em dist/index.html. ` +
              `Se removido intencionalmente do split eager, atualize EAGER_PRELOAD_EXPECTED + ` +
              `REQUIRED_CHUNKS em tests/bundle-chunks-structure.test.ts.`,
          ).toBe(true)
        }
      },
    )
  })

  describe('lazy chunks (NÃO podem estar em modulepreload)', () => {
    /**
     * Defende: chunks lazy do `modulePreload.resolveDependencies`
     * filter em vite.config.ts continuam fora do preload graph. Bug
     * documentado em CWV-2 §3.1: Vite default emite preload pra todo
     * chunk alcançável no graph estático, inclusive descoberto via
     * dynamic import — derruba LCP em 2s+ (Helia/libp2p 313 KB eager).
     *
     * MapScreen + ThreadView são lazy via React.lazy em src/; estão
     * aqui pra defender que ninguém fez import direto acidental que os
     * promova ao preload graph.
     */
    it.skipIf(!inspection.hasDist)(
      'lazy chunks are NOT in modulepreload (vendor-identity, helia-deps, rebroadcast, MapScreen, ThreadView, IdentityPanel, IdentitySwitcher)',
      () => {
        for (const prefix of LAZY_NOT_PRELOADED) {
          const preloaded = isPrefixPreloaded(inspection.preloadedAssets, prefix)
          expect(
            preloaded,
            `Chunk lazy "${prefix}-*.js" apareceu em <link rel="modulepreload"> de dist/index.html — ` +
              `quebra do filtro em vite.config.ts modulePreload.resolveDependencies, OU ` +
              `algum import eager novo o puxou pro preload graph. Investigar antes de mergear.`,
          ).toBe(false)
        }
      },
    )
  })

  describe('required chunks exist', () => {
    /**
     * Defende: todos os chunks da arquitetura conhecida ainda são
     * emitidos. Se algum sumiu, ou o regex de manualChunks foi
     * removido/quebrado, ou refactor moveu o conteúdo pra outro split
     * sem atualizar a lista — em qualquer caso, force consciência.
     */
    it.skipIf(!inspection.hasDist)(
      'core lazy + eager chunks exist (vendor-identity, helia-deps, nostr-extras, MapScreen, vendor-*)',
      () => {
        const missing: string[] = []
        for (const { prefix, reason } of REQUIRED_CHUNKS) {
          const match = findChunk(inspection.assetFiles, prefix)
          if (!match) missing.push(`${prefix}-*.js (${reason})`)
        }
        expect(
          missing,
          `Chunks esperados ausentes em dist/assets/:\n  - ${missing.join('\n  - ')}\n` +
            `Verificar vite.config.ts manualChunks ou atualizar REQUIRED_CHUNKS em ` +
            `tests/bundle-chunks-structure.test.ts.`,
        ).toEqual([])
      },
    )

    /**
     * MapScreen especificamente: o Mapa da v3.1 (SVG local) é seção
     * secundária e carrega via React.lazy. Três condições juntas provam
     * que continua lazy: (1) existe como chunk próprio, (2) não está em
     * modulepreload, (3) o entry só o alcança por `import("./MapScreen-…")`
     * dinâmico — nunca por `from "./MapScreen-…"` estático. Se o mapa
     * voltar ao entry, o chunk some (1) ou vira import estático (3).
     */
    it.skipIf(!inspection.hasDist)(
      'MapScreen chunk exists and is lazy (dynamic import only, no modulepreload)',
      () => {
        const match = findChunk(inspection.assetFiles, 'MapScreen')
        expect(match, 'MapScreen-*.js deve existir em dist/assets/').not.toBeNull()
        const preloaded = isPrefixPreloaded(inspection.preloadedAssets, 'MapScreen')
        expect(
          preloaded,
          'MapScreen NÃO pode estar em modulepreload — o Mapa é lazy por design. ' +
            'Se preload reapareceu, algum import eager o puxou.',
        ).toBe(false)
        const name = match!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        expect(inspection.entrySource, 'entry deve importar MapScreen dinamicamente').toMatch(
          new RegExp(`import\\(\\s*["']\\./${name}["']\\s*\\)`),
        )
        expect(inspection.entrySource, 'entry NÃO pode importar MapScreen estaticamente').not.toMatch(
          new RegExp(`from\\s*["']\\./${name}["']`),
        )
      },
    )
  })

  describe('mapa de fundo (MapLibre + deck.gl) só atrás de import()', () => {
    /**
     * Rodada 3 v3.1: o mapa de fundo voltou à tela Mapa. ~1.8 MB de
     * MapLibre + deck.gl só podem baixar quando o Mapa abre com o mapa de
     * fundo ligado. Defende: (1) o entry não referencia esses chunks; (2) o
     * MapScreen só alcança o SpreadMap por import() dinâmico; (3) o SpreadMap
     * só alcança maplibre-gl/spreadMapLayers por import() dinâmico.
     */
    const read = (prefix: string): string => {
      const f = findChunk(inspection.assetFiles, prefix)
      return f ? readFileSync(join(DIST_ASSETS, f), 'utf8') : ''
    }
    it.skipIf(!inspection.hasDist)('entry não referencia maplibre-gl, spreadMapLayers nem SpreadMap', () => {
      expect(inspection.entrySource).not.toMatch(/maplibre-gl-[A-Za-z0-9_-]+\.js|spreadMapLayers-[A-Za-z0-9_-]+\.js|SpreadMap-[A-Za-z0-9_-]+\.js/)
    })
    it.skipIf(!inspection.hasDist)('MapScreen → SpreadMap só por import() dinâmico', () => {
      const ms = read('MapScreen')
      const sm = findChunk(inspection.assetFiles, 'SpreadMap')!
      const name = sm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      expect(ms).toMatch(new RegExp(`import\\(\\s*["']\\./${name}["']\\s*\\)`))
      expect(ms).not.toMatch(new RegExp(`from\\s*["']\\./${name}["']`))
      expect(ms).not.toMatch(/from\s*["']\.\/(?:maplibre-gl|spreadMapLayers)-/)
    })
    it.skipIf(!inspection.hasDist)('SpreadMap → maplibre-gl/spreadMapLayers só por import() dinâmico', () => {
      const sm = read('SpreadMap')
      expect(sm).toMatch(/import\(\s*["']\.\/maplibre-gl-[A-Za-z0-9_-]+\.js["']\s*\)/)
      expect(sm).toMatch(/import\(\s*["']\.\/spreadMapLayers-[A-Za-z0-9_-]+\.js["']\s*\)/)
      expect(sm).not.toMatch(/from\s*["']\.\/(?:maplibre-gl|spreadMapLayers)-/)
    })
  })

  describe('no unexpected vendor-* chunks (catches accidental split)', () => {
    /**
     * Defende: ninguém adicionou `if (...) return 'vendor-foo'` novo em
     * manualChunks sem atualizar este teste. Vendor split novo divide
     * cache: cada vendor-* a mais é uma entrada extra no HTTP cache do
     * user, e o ganho de stability só vale a pena pra deps grandes +
     * estáveis (react, nostr-tools). Vendor-* especulativo regride
     * mais do que ajuda.
     */
    it.skipIf(!inspection.hasDist)(
      'no unexpected vendor-* chunks beyond KNOWN_VENDOR_PREFIXES',
      () => {
        const vendorFiles = inspection.assetFiles.filter((f) => f.startsWith('vendor-'))
        const unexpected: string[] = []
        for (const file of vendorFiles) {
          // Extrai prefixo: vendor-react-u7NqBe2v.js → vendor-react
          const m = file.match(/^(vendor-[A-Za-z0-9]+)-[A-Za-z0-9_-]+\.js$/)
          if (!m) continue // nome fora do padrão — ignora (sub-chunks raros)
          const prefix = m[1]
          if (!KNOWN_VENDOR_PREFIXES.has(prefix)) {
            unexpected.push(file)
          }
        }
        expect(
          unexpected,
          `Vendor-* chunks inesperados em dist/assets/:\n  - ${unexpected.join('\n  - ')}\n` +
            `Algum manualChunks novo em vite.config.ts? Se intencional, adicione o prefixo a ` +
            `KNOWN_VENDOR_PREFIXES em tests/bundle-chunks-structure.test.ts com justificativa ` +
            `(why é estável + grande o suficiente pra justificar cache slot dedicado).`,
        ).toEqual([])
      },
    )
  })
})
