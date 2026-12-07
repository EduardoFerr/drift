# Relatório consolidado — QA rodada 1 (2026-12-07)

Base: `6dc3051` (main). Quatro frentes em paralelo, cada uma com **prova**
(funciona no caso esperado) e **contraprova** (não acontece, ou falha do
jeito certo, no caso oposto). Nenhum código de produção foi alterado.

| Frente | Relatório detalhado | Testes novos |
|---|---|---|
| QA funcional | [qa-funcional.md](qa-funcional.md) | `e2e/qa-funcional-*.spec.ts` (10) |
| Algoritmos | [qa-algoritmos.md](qa-algoritmos.md) | `tests/qa-algoritmos-*.test.ts` (59) |
| Redes sociais | [qa-redes-sociais.md](qa-redes-sociais.md) | `e2e/qa-social-*.spec.ts` (9, 5 falham em `expect.soft` de propósito: cada falha é um achado) |
| Infra descentralizada | [qa-infra.md](qa-infra.md) | `tests/qa-infra-*.test.ts` (18) + `e2e/qa-infra-*.spec.ts` (11) |

Verificação na consolidação: os 5 arquivos vitest novos rodam com
75 passando e 2 `it.fails` esperados (bugs documentados); `git diff` em
arquivos rastreados vazio.

## Linha de base da suíte existente

| Comando | Resultado |
|---|---|
| `npm run test` | 2369 ok / 49 skip / 4 todo (64 s) |
| `npm run test:a11y` | 111/111 |
| `npm run lint` | **falha de config** (TS6310); `tsc -p tsconfig.json --noEmit` passa limpo |
| `npm run test:e2e` | 41 ok, 3 falhas, 1 skip — `boot-interactivity` ×2 (dev-seed full > 45 s) e `p2p-helia` §16 (bug no **mock**, INF-9) |

Nota de ambiente: o Playwright do projeto pede o Chromium headless 1223
(`npx playwright install chromium`). `test-results/` e `playwright-report/`
não estão no `.gitignore`.

## O que passou (prova + contraprova)

- **Score DERIVA determinístico**: 2 clientes, eventos embaralhados e
  repetidos → mesmo score e mesma ordem; motor puro = SQLite do app em
  501/501 posts. Faltar 1 DRIFT muda o resultado.
- **Assinatura**: eventos forjados (pubkey trocada, tag adulterada, sig
  reaproveitada, conteúdo alterado, timestamp > +15 min) são descartados no
  motor, no app e vindos de relay.
- **Sybil**: 200 contas espalhando spam → score 0; 300 contas novas
  denunciando → nada; fazenda de 12 mil chaves → peso 0.
- **Contágio (§24)**: só as escolhas de quem lê; abas de leitores diferentes
  divergem, Global igual; cortados viram fracos; isca cortada por denúncia.
- **Funcional**: post com subposts chega ao outro usuário; DRIFT duplicado
  conta 1; SINK com last-write-wins; denúncia 1 por pessoa; nsec inválida
  recusada; offline com app aberto; axe 0 violações no feed.
- **Infra**: leitura multi-relay com dedup; redundância de publish (1
  honesto basta); app 100% funcional servido localmente sem a Vercel;
  build reproduzível bit a bit.

## Bugs, por prioridade

| # | Gravidade | Achado | Frentes que reproduziram | Onde |
|---|---|---|---|---|
| 1 | **Alta** | Publicar quando nenhum relay aceita: modal fecha como sucesso, post e texto perdidos. O próprio post só é gravado quando "volta" do relay. | QA (F1) + Infra (INF-2) | `protocol.ts:createPost`, `App.tsx:~1035` |
| 2 | **Alta** | `wss.ts` publish sempre conta "ok" (confirma o BACKLOG). Relay que rejeita, mudo ou fora do ar contam ok; `relay-health` nunca rebaixa relay que censura escrita. Mesmo mecanismo em `rebroadcast.ts:79`. Atenção: falha de conexão volta como *string resolvida* no nostr-tools 2.23.3. | Infra (INF-1, INF-6) | `transport/wss.ts:60-61` |
| 3 | **Alta** | Sem outbox: post criado offline nunca é reenviado. | Infra (INF-3) | `protocol.ts` / transporte |
| 4 | **Alta** | PWA não abre offline (tela preta): precache não inclui `vendor-*.js`, `nostr-extras-*.js`, `assets/sqlite3-*.wasm`. | Infra (INF-4) | config Workbox |
| 5 | **Alta** | Bloquear/silenciar sem efeito imediato; depois vira card borrado "conteúdo marcado" e 1 toque revela o post do bloqueado. | Redes sociais (RS-05/06) | `applyContentFilters` não reage ao store de moderação; feed não filtra autor |
| 6 | **Alta** | Sem OPFS o banco fica em memória → identidade nova a cada reload, sem aviso na UI. | QA (F2) | `db.worker.ts:241-257` |
| 7 | **Alta** (desenho) | 4 contas de 40 semanas sem engajamento escondem qualquer post como "illegal", e cada post moderado tira ~15 de peso do autor, sem aviso nem recurso. | Redes sociais (RS-03b/04/10) | moderação + peso |
| 8 | Média | Sync ao vivo não volta após queda (sem `enableReconnect`, sem listener `online`); só reload recupera. | Infra (INF-5) | `sync.ts` |
| 9 | Média | Eclipse por operador sem checagem de diversidade; `pickAntiEclipseRelay()` citado mas inexistente. Relay que mente (OK sem guardar) não é detectado. | Infra (INF-7/8) | `relays.ts` |
| 10 | Média | Contador ↑ mostra 200 no spam da fazenda (conta pessoas, não peso). | Redes sociais (RS-02) | card |
| 11 | Média | Denúncia recomenda identidade descartável, que vale 0, sem avisar; faltam motivos `nsfw-unmarked`/`other` (§26/§27). | Redes sociais (RS-08) | fluxo de denúncia |
| 12 | Média | "Por que vi isto" só existe no Contágio; Global/Em alta não explicam. | Redes sociais (RS-09) | UI |
| 13 | Média | `npm run lint` quebrado (TS6310). | QA (F3) | tsconfig |
| 14 | Baixa | Dev-seed falha em silêncio com vite frio (504); mock-helia `addBlob()` sem canal; subpost sem `type` vira "(sem conteúdo)"; limites de comentário 250/256/1000; 2 landmarks `banner` no compose. | QA, Infra | ver relatórios |

## Decisões de desenho para o Eduardo (não são bugs de cálculo)

- **O1** SINK + comentário da mesma pessoa **sobe** o post (+0,7w).
- **O2** DRIFT + comentário da mesma pessoa conta 2w.
- **O3** DRIFT com relógio adiantado (+15 min) vence um SINK honesto por até 15 min.
- **O4** Dedup de denúncia depende do `UNIQUE` do SQLite; o motor puro não deduplica.
- **O5** Tabela `blocked` é por aparelho, não por identidade.
- **Bug 7** acima: limiar de moderação por insiders e punição de peso do autor.

## Divergências doc × código

- BACKLOG (item fechado "não trazer mais") contradiz código/manifesto sobre SINK/denúncia do cortado — o código está certo.
- `Docs/algoritmos.md` §1 fala de "comentários moderados", que não existem.
- Guia promete NIP-09 (kind 5); o app não emite nem processa.
- `install-censored-country.md` diz haver binários Tauri; `known-limitations.md` §7 diz que não há.
- Texto do onboarding ainda diz "mesma ordem em qualquer cliente".
- App depende de `mempool.space` e `blockstream.info` (OTS), não documentado como dependência de terceiros.

## Não verificado

- Helia/libp2p e WebRTC **reais** (só há mocks e E2E com mock).
- Upload e exibição de imagens.
- NIP-06 e passkey opt-in.
- Tauri e Android (TWA).
