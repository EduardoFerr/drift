# QA funcional — prova e contraprova (2026-12-07)

Sessão QA. Escopo: exercitar o Drift de ponta a ponta como usuário, com 2+
usuários, registrando para cada funcionalidade a **prova** (funciona no caso
esperado) e a **contraprova** (não acontece / falha do jeito certo no caso
oposto). Nenhum código de produção foi alterado.

- Versão: `0.6.0-alpha.4`, Node 26.13.1, npm 11.20.0, Playwright 1.60.0 (Chromium headless 1223), macOS.
- Dev server QA: `DRIFT_DEV_HTTP=1 npx vite --port 5181 --strictPort`.
- Specs novos (rodar: `npx playwright test -c e2e/qa-funcional.playwright.config.ts`, ~26 s, 9/9 dentro do esperado):
  - `e2e/qa-funcional-multiusuario.spec.ts` — Alice ↔ Bob em contextos isolados (7 testes)
  - `e2e/qa-funcional-publicacao.spec.ts` — publicar sem relay (1 teste, `test.fail` documentando o bug QA-F1)
  - `e2e/qa-funcional-a11y-offline.spec.ts` — axe-core no app real + offline (2 testes)
  - `e2e/qa-funcional.playwright.config.ts` — mesma config do projeto, porta 5181, só `qa-funcional-*`

**Como o "relay" é simulado.** Sob `?dev-seed` o publish é hermético (no-op,
nada vaza para relays públicos). Os testes usam a camada real do app para
assinar (`protocol.ts` → `signDriftEvent`, com a identidade ativa de cada
usuário) e entregam o evento ao outro aparelho pela porta real de ingestão
(`events.ts:onNostrEvent`: kind → relógio → schema → assinatura no worker →
persist). O transporte WSS/WebRTC em si não é coberto aqui (é da sessão Infra).

---

## 1. Linha de base

| Comando | Resultado | Tempo | Observação |
|---|---|---|---|
| `npm ci` | OK | 1m30s | npm 11 **bloqueou install scripts** de `fsevents` e `node-datachannel` (política `install-scripts`). Não afeta o app web. |
| `npm run lint` (`tsc -b --noEmit`) | **FALHA** | 5 s | `TS6310: Referenced project tsconfig.node.json may not disable emit`. É configuração, não código: `tsc -p tsconfig.json --noEmit` passa limpo. O script de lint está quebrado com TS 5.9. |
| `npm run lint:check` (eslint) | OK | 5 s | `e2e/` fica fora da config do ESLint (arquivos ignorados). |
| `npm run test` | OK — 158 arquivos, 2369 testes (49 skip, 4 todo) | 64 s | |
| `npm run test:a11y` | OK — 111/111 | 2,6 s | |
| `npm run test:e2e` (1ª vez) | **39 falhas em ~1–3 ms** | 44 s | Ambiente: faltava o Chromium headless **1223** que o Playwright 1.60 pede (a máquina só tinha o 1255). Corrigido com `npx playwright install chromium` (22 s). |
| `npm run test:e2e` (specs pré-existentes, com browser) | 41 ok, **3 falhas**, 1 skip | 4,6 min | Ver abaixo. |

Falhas da E2E de base:

1. `boot-interactivity.spec.ts` 1+2 e 3+4 — `locator.waitFor: Timeout 45000ms`. O teste boota com dev-seed **full** (~2730 eventos); o próprio fixture (`e2e/fixtures/users.ts`) registra que full leva minutos e por isso usa `lite`. Teste desatualizado/lento, não uma regressão provada.
2. `p2p-helia.spec.ts` "Grace pina → Alice offline → Heidi retrieves via malha" — `[mock-helia] blob bafkreiasx4l… timeout na malha`. Repassar à sessão Infra.
3. Skip: `smoke-multi-user` 4 (`test.fixme`, propagação ao vivo — esperado).

Atenção: `npm run test:e2e` usa `testDir: ./e2e` e agora também roda os specs
`qa-*` das sessões (Infra, Redes Sociais, este). Para a base acima filtrei só
os 8 arquivos pré-existentes.

---

## 2. Matriz prova / contraprova

Legenda do resultado: ✅ ok · ❌ bug · ⚠️ ressalva/divergência de doc · ➖ não coberto.

| # | Funcionalidade | Passos | Prova | Contraprova | Resultado | Evidência |
|---|---|---|---|---|---|---|
| 1 | Identidade por usuário | Alice e Bob bootam em contextos isolados (`?dev-seed=lite&as=<nome>`) | Cada um assina com a própria chave (pubkeys hex-64 distintas; evento da Alice tem `pubkey` da Alice) | `setIdentityFromNsec` com `npub1…`, bech32 corrompido e string vazia → lança "Chave inválida" e a identidade do Bob **não muda** | ✅ | multiusuario #1 |
| 2 | Identidade persiste entre recargas | Navegador embutido (Electron) sem dev-seed, recarregar 2× | — | Esperado: mesma npub após reload | ❌ **QA-F2** | Storage caiu para **memória** (OPFS falhou: `Error initializing OPFS asyncer`; no worker não há `localStorage` → sem fallback kvvfs). npub `fa37…9e42` virou `0466…de86` após um reload. Nenhum aviso na UI pronta — só no painel de status ("memória (não persiste)") e na tela de boot. |
| 3 | Onboarding | Contexto novo → diálogo "onboarding do drift" → próximo… → começar | Fecha e grava `user_prefs.onboarding_done = 1` | Contexto novo sempre mostra (todos os specs dependem disso) | ✅ (em OPFS) / ⚠️ | Em storage memória reaparece a cada reload (consequência de QA-F2). |
| 4 | Publicar post com subposts | Alice cria post com 2 subposts; entrega a Bob | Bob tem o post: autoria = Alice, 2 subposts | (a) conteúdo adulterado com a assinatura original; (b) `pubkey` trocada pela do Bob; (c) assinado, `created_at` +1 dia; (d) assinado, sem `drift-version` → **nenhum** persiste e o post original segue intacto; (e) reentregar o mesmo post não duplica | ✅ | multiusuario #2 |
| 5 | Compor pela UI — limites | Abrir ➕, tentar publicar vazio, colar 267 caracteres | Contador "250 / 250", texto truncado em 250 (`DRIFT_LIMITS.TEXT_MAX_CHARS`) | Botão `publicar ↑` desabilitado com o campo vazio | ✅ | navegador (Carol). Identidade com peso baixo só vê "1/1" subpost — coerente com a tabela de pesos do guia. |
| 6 | Publicar quando nenhum relay aceita | Boot real (sem dev-seed) com **todos** os websockets externos fechados (`routeWebSocket`, nada sai da máquina) → compor → publicar | Esperado: aviso de falha ou texto preservado no compose | — | ❌ **QA-F1** | 8 relays tentados, 0 aceitaram; o modal **fecha como sucesso**, nenhum aviso, post não está no SQLite local, texto perdido. Causa: `App.tsx` chama `createPost` e fecha o modal; `createPost` ignora o `PublishResult` (`ok: 0`) e o cliente só persiste quando o evento "volta" pelo subscribe. Mesmo efeito no dev-seed (publish no-op): o post do próprio autor nunca aparece. spec `qa-funcional-publicacao` (`test.fail`). |
| 7 | Navegação ← → nos subposts | Post com 3 subposts; teclas `l`/`→` e `h`/`←` | 1/3 → 2/3 → 3/3; barra de progresso acompanha | Nenhum evento gerado (spreads+buries+reports+comments: 137 → 137) | ✅ / ⚠️ | navegador (Carol). Do último, `→` volta ao **1/3** (circular, `(i+1) % total` em `PostViewer.tsx:455`) — o guia não menciona o "dar a volta". |
| 8 | DRIFT (↑) | Bob espalha o post da Alice; entrega aos dois | 1 linha em `spreads` nos dois aparelhos; score 0 → 4,7306 | Reentregar o mesmo DRIFT + um **2º DRIFT novo** do Bob → continua 1 linha e score idêntico (4,7306) | ✅ | multiusuario #3 |
| 9 | Auto-DRIFT do autor | Carol (autora) + 7 outros espalham o post da Carol | 8 linhas em `spreads`, contador `↑ 7` | O DRIFT da própria autora não entra no contador | ✅ | navegador |
| 10 | SINK (↓) e "última ação vale" | Bob: SINK **mais velho** que o DRIFT chega atrasado; depois SINK novo | SINK novo vira a ação líquida; score cai; evento sem tag `p` (não notifica autor) | SINK atrasado (created_at anterior) **não** vence o DRIFT mais novo (`selectLatestActionByUser` → `spread`); peso (`users.weight`) da Alice não muda com o SINK | ✅ | multiusuario #4 |
| 11 | Comentários (NIP-22) | Bob comenta no post da Alice; entrega à Alice | Alice tem o comentário (texto e `post_id` corretos) | Texto adulterado com a assinatura original → não entra; o cliente recusa comentário de 5000 chars | ✅ / ⚠️ | multiusuario #5. Limites divergentes: `protocol.ts` COMMENT_MAX_CHARS = **256** (comentário no código diz "uniformizado com TEXT_MAX_CHARS", que é **250**); a ingestão (`events.ts`) aceita até **1000**; o doc do input diz "≤ 1000". |
| 12 | Denúncia | Bob denuncia (spam) o post da Alice | 1 linha em `reports` | 2ª denúncia do Bob (outro motivo) + reentrega → continua 1 linha, peso igual; identidade recém-criada denuncia → registrada com **peso 0** (guia: "0 pt abaixo de peso 20") | ✅ | multiusuario #6. Aviso pré-envio e quarentena pela UI já cobertos por `contagion-tab` #8 e `score-fidelity` #4 (passaram na base). |
| 13 | "Apagar" post (NIP-09) | Bob e depois Alice (autora) enviam kind 5 para o post | — | Pedido de terceiro não apaga | ✅ / ⚠️ | multiusuario #7. O pedido **da autora** também é ignorado: o app não emite nem processa kind 5 (`KIND_DISPATCH` sem 5), mas o guia (FAQ "Posso apagar…") diz "você pode publicar um evento NIP-09". Divergência de doc. |
| 14 | Abas Global / Seguindo / Em alta / Contágio | Trocar as 4 abas (Alice, Bob, Carol) | `aria-selected` acompanha, app não quebra | Aba Contágio vazia para quem não segue ninguém, com explicação | ✅ | base: `smoke-multi-user` #3, `contagion-tab` #1–#13 (todos ok) |
| 15 | Offline (app já aberto) | Bob boota, `context.setOffline(true)`, troca as 4 abas | Abas funcionam, feed local tem posts, DERIVA visível | Nenhum `pageerror` por estar offline | ✅ | a11y-offline #2 |
| 16 | PWA — recarregar offline | Mesmo teste: `reload()` offline | Manifesto `/manifest.webmanifest` presente; 1 service worker registrado | Recarregar offline em **dev** → `net::ERR_FAILED` | ⚠️ / ➖ | Em dev o SW não serve o app offline. Offline real precisa de `npm run build` + `vite preview` — **não testado** aqui (pasta compartilhada; sugiro a sessão Infra). |
| 17 | Acessibilidade básica | axe-core (todas as regras) no feed e no compose | Feed: **0 violações**. Compose: 0 críticas/sérias | Esc fecha o compose | ✅ / ⚠️ | a11y-offline #1. Compose: 2 moderadas — `landmark-no-duplicate-banner` e `landmark-unique` (`.pt-4`: dois `banner` quando o compose está aberto). |
| 18 | Teclado no feed | `k`/`↑` DRIFT, `j`/`↓` SINK, `h`/`l` subposts | Funcionam (item 7; `contagion-tab` #4 usa `j`) | Teclas não disparam dentro de `input`/`textarea` (código `SwipeHandler.tsx:536`) | ✅ | navegador + base |
| 19 | Subpost sem campo `type` (cliente de terceiros) | Post assinado com subposts `{text, layout}` sem `type` | Aceito pela validação | — | ⚠️ QA-F5 | Renderiza "(sem conteúdo)" apesar de ter texto (`SubpostCarousel.tsx:118`). Robustez para outros clientes Nostr. |
| 20 | Dev-seed no 1º boot com vite frio | Abrir `?dev-seed=lite&as=carol` logo após subir o vite | — | — | ⚠️ QA-F4 (só dev) | `504 Outdated Optimize Dep` → `[bootstrap] dev-seed falhou` → o app segue em boot **normal** com identidade gerada, sem aviso na UI (só console). Recarregar resolve. Pode gerar falsos negativos em E2E com servidor recém-subido. |

---

## 3. Achados (ordem de gravidade)

| Id | Gravidade | Resumo | Onde |
|---|---|---|---|
| QA-F1 | **Alta** | Publicar com 0 relays aceitando: modal fecha como sucesso, sem aviso, post e texto perdidos. | `src/lib/protocol.ts:createPost` (ignora `PublishResult`), `src/App.tsx:~1035` |
| QA-F2 | **Alta** (ambientes sem OPFS) | Storage em memória → identidade nova a cada reload, sem aviso visível. Quem posta nesse modo perde a chave. Não consta em `Docs/known-limitations.md`. | `src/lib/db.worker.ts:241–257` (no worker não há `localStorage`, logo o fallback kvvfs nunca roda) |
| QA-F3 | Média | `npm run lint` quebrado (TS6310) — CI/dev não tipa pelo script oficial. | `tsconfig.json` / `tsconfig.node.json` / script `lint` |
| QA-F4 | Baixa (dev) | Dev-seed falha em silêncio no 1º boot com vite frio (504). | `src/lib/bootstrap.ts:~299` |
| QA-F5 | Baixa | Subpost sem `type` aceito mas exibido como "(sem conteúdo)". | `SubpostCarousel.tsx:118` |
| QA-F6 | Baixa (doc) | Guia promete NIP-09; app não emite/processa kind 5. | `Docs/guia-do-usuario.md:576` |
| QA-F7 | Baixa | Limites de comentário divergentes (250/256/1000). | `protocol.ts:209`, `events.ts:452` |
| QA-F8 | Baixa (a11y) | Dois landmarks `banner` com o compose aberto. | compose overlay |
| QA-F9 | Info | E2E de base: `boot-interactivity` (dev-seed full > 45 s) e `p2p-helia` (timeout na malha mock). | `e2e/` |

## 4. Não coberto / limites desta rodada

- Transporte real (WSS/WebRTC) e propagação ao vivo entre aparelhos: simulado pela porta de ingestão (ver topo).
- PWA offline com build de produção (item 16).
- Fluxos com imagem (upload nostr.build, lightbox, hash NIP-94) — dependem de rede externa.
- Mapa (deck.gl) — coberto pelos specs `network-map` / `propagation-model` da base.
- `test-results/` e `playwright-report/` não estão no `.gitignore` — não commitar.
