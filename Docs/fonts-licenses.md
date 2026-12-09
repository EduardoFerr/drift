# Fontes — Atribuição e Licenças

Drift bundle localmente as fontes da identidade visual v0.7. Zero
requests pra `fonts.googleapis.com` ou `fonts.gstatic.com` em runtime
— LOCK_VIA_TEST em `tests/manifesto-conformance.test.ts` falha CI se
URL externa de fontes reaparecer.

## Inter (texto e interface) — v3.1

- **Designer:** Rasmus Andersson
- **Source:** <https://github.com/rsms/inter>
- **Pacote npm:** `@fontsource-variable/inter` (variable, wght)
- **License:** SIL Open Font License 1.1 — `node_modules/@fontsource-variable/inter/LICENSE`
- **Uso no Drift:** font-family `sans` em `tailwind.config.js`. Corpo, rótulos e botões.

## Inter Tight (títulos) — v3.1

- **Designer:** Rasmus Andersson
- **Source:** <https://github.com/rsms/inter>
- **Pacote npm:** `@fontsource-variable/inter-tight` (variable, wght)
- **License:** SIL Open Font License 1.1 — `node_modules/@fontsource-variable/inter-tight/LICENSE`
- **Uso no Drift:** font-family `display`. Títulos de tela, com a utility `tracking-head`.

## IBM Plex Mono (números) — v3.1

- **Designer:** Mike Abbink, Bold Monday (IBM)
- **Source:** <https://github.com/IBM/plex>
- **Pacote npm:** `@fontsource/ibm-plex-mono` (400/500/600)
- **License:** SIL Open Font License 1.1 — `node_modules/@fontsource/ibm-plex-mono/LICENSE`
- **Uso no Drift:** font-family `mono`. Só números: alcance, horas, contadores.

Até a v3.0 o app usava Syne (display) e DM Mono (corpo), ambas OFL 1.1; saíram no redesign v3.1.

## SIL OFL — compatibilidade com MIT

SIL Open Font License 1.1 permite redistribuição em produtos comerciais
e open-source desde que:

1. Atribuição do designer/foundry seja preservada (este doc cumpre).
2. Fontes não sejam vendidas isoladamente (Drift não vende fontes).
3. Modificações da fonte original (re-naming, derivative works) seguem
   regras específicas. Drift não modifica os arquivos woff2; consome
   via @fontsource sem alteração.

Compatível com MIT do código Drift (`LICENSE`) — fontes ficam sob OFL,
código sob MIT, sem conflito.

## Empacotamento

Vite empacota os woff2 do `node_modules/@fontsource*` em `dist/assets/`
durante build. Workbox precache (configurado em `vite.config.ts`)
inclui `assets/index-*.css` que carrega as fontes via `@font-face`
gerado pelo @fontsource. Resultado:

- **Build:** ~30-50KB delta no precache (variable font Syne ~30KB +
  DM Mono 4 weights × ~10-15KB cada).
- **Runtime:** zero requests externos. Browser resolve fontes via
  cache do PWA / disco local.
- **FOUT:** `font-display: swap` (default @fontsource) — fallback
  mono/sans-serif renderiza durante load.

## Verificação

Após `npm run build`:

```bash
# 1. Bundle inclui woff2
ls dist/assets/*.woff2 | head

# 2. Sem URL Google Fonts no CSS bundled
grep -r "fonts.googleapis.com\|fonts.gstatic.com" dist/ && echo "FAIL" || echo "✓"

# 3. Test guard
npx vitest run tests/manifesto-conformance.test.ts -t "Fontes self-hosted"
```

## Histórico

- **2026-05-05** (V2): Syne + DM Mono adicionadas via @fontsource.
  Substituem fallback monospace genérico anterior. Drift agora tem
  identidade tipográfica própria (display + mono mix raro em apps
  sociais — diferenciação do mainstream X/Bluesky/Threads).
