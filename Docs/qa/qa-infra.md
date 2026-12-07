# QA — Infraestrutura e descentralização (sessão QA-Infra)

Data: 2026-12-07 · Base: `6dc3051` (main) · Porta: 5184 · nostr-tools 2.23.3

Escopo: transporte (`src/lib/transport/`), sync (`src/lib/sync.ts`), saúde e
eclipse de relays (`relays.ts`, `relay-health.ts`), offline-first, IPFS/Helia e
WebRTC (mocks), app sem a Vercel, reprodutibilidade do build. Não corrigi
código de produção.

## Como rodar (tudo local, sem rede pública)

```bash
npx vitest run tests/qa-infra-transport.test.ts tests/qa-infra-eclipse.test.ts
```

```bash
npx playwright test -c e2e/qa-infra.config.ts
```

```bash
QA_INFRA_STATIC=1 QA_INFRA_DIST=<pasta-do-build>/dist npx playwright test -c e2e/qa-infra.config.ts qa-infra-static
```

```bash
QA_INFRA_MATCH='p2p-helia\.spec\.ts$' npx playwright test -c e2e/qa-infra.config.ts
```

Arquivos novos (todos de teste):

| Arquivo | O que é |
|---|---|
| `e2e/qa-infra-relay.ts` | Relay Nostr em memória com modos `honest`, `reject`, `silent`, `liar`, `forger`, `down`. Roda como servidor WebSocket real (Node, pacote `ws`) ou ligado a `page.routeWebSocket` (browser). Implementa REQ/EOSE, OK e live push. |
| `e2e/qa-infra-helpers.ts` | Rede falsa para o app: intercepta todo `wss://` (os 3 seeds) e todo HTTP(S) externo (NIP-11 falso para os relays; o resto é abortado e registrado). Inclui `cut()` e `restore()` para simular queda. |
| `e2e/qa-infra.config.ts` | Config Playwright própria, porta 5184. Dev (vite HTTP) ou build estático. `QA_INFRA_MATCH` reaproveita a config para specs existentes. |
| `e2e/qa-infra-static-server.mjs` | Servidor estático sem dependências que aplica os headers do `vercel.json` (COOP/COEP/CSP/Cache-Control) e faz fallback SPA. |
| `e2e/qa-infra-relays.spec.ts` | App real (sem dev-seed) contra relays falsos: 6 cenários. |
| `e2e/qa-infra-static.spec.ts` | Build servido localmente: 3 cenários. |
| `e2e/qa-infra-p2p.spec.ts` | Diagnóstico da falha de `p2p-helia.spec.ts`: 2 cenários. |
| `tests/qa-infra-transport.test.ts` | `wssTransport` de produção + `SimplePool` real contra relays locais por TCP. Fica em `tests/` porque o vitest só inclui `tests/**`. |
| `tests/qa-infra-eclipse.test.ts` | `activeRelays/activeReadRelays/activeWriteRelays` reais + `relay-health`. |

Resultado final: vitest com 16 passando e 2 `it.fails` (o comportamento
correto, que hoje falha). Playwright em dev: 8/8. Playwright no build
estático: 2 passando e 1 `test.fail()` esperado.

Convenção: **PROVA** = funciona no caso esperado. **CONTRAPROVA** = não
acontece, ou falha corretamente, no caso oposto. **BUG CONFIRMADO** = o
teste afirma o comportamento errado de hoje. **ESPERADO (falha hoje)** =
`it.fails` ou `test.fail()` com o comportamento correto; quando alguém
corrigir, esse teste vira vermelho e é só remover a marca.

## Resumo dos achados

| ID | Severidade | Achado | Evidência |
|---|---|---|---|
| INF-1 | **Alta** | `wss.ts` publish sempre conta ok (**confirma o item do BACKLOG**). Relay que rejeita, relay mudo e relay fora do ar contam como `ok`, `recordRelayOk` roda para todos e a rejeição vira `unhandledRejection`. | `tests/qa-infra-transport.test.ts` |
| INF-2 | **Alta** | O próprio post não é gravado localmente: depende do eco do relay. Se todos os relays rejeitam, o compose fecha como sucesso, sem aviso, e o post some. | `qa-infra-relays` CONTRAPROVA |
| INF-3 | **Alta** | Não há outbox. Um post criado sem rede é perdido e não é reenviado quando a rede volta. | `qa-infra-relays` OFFLINE |
| INF-4 | **Alta** | O PWA não abre offline: o precache não inclui `vendor-*.js`, `nostr-extras-*.js` nem `sqlite3-*.wasm`. | `qa-infra-static` (test.fail) |
| INF-5 | Média | Depois de uma queda de conexão a sync ao vivo não volta: o pool não tem `enableReconnect` e não há listener de `online`. Só o reload recupera, pelo cursor. | `qa-infra-relays` RECONCILIAÇÃO |
| INF-6 | Média | Um relay morto nunca é rebaixado pelo publish (efeito do INF-1). Só o `health()` o detecta. | vitest relay-health |
| INF-7 | Média | Eclipse por operador: 2 relays do mesmo operador desligam a mistura de seeds. Não há checagem de diversidade. `pickAntiEclipseRelay()` é citado em `relays.ts`, mas não existe. | `tests/qa-infra-eclipse.test.ts` |
| INF-8 | Média | Relay mentiroso (OK true sem guardar) passa sem ser detectado: não há verificação read-after-write. O probe anti-eclipse roda a cada 30 min e só depois do boot. | vitest RISCO |
| INF-9 | Baixa | O mock `mock-helia.ts` `addBlob()` não abre o BroadcastChannel, o que quebra `p2p-helia.spec.ts` §16. A falha é do mock, não do conceito. | `qa-infra-p2p.spec.ts` |
| INF-10 | Info | O app depende de terceiros fora dos relays: `mempool.space` e `blockstream.info` (OTS, altura do bloco), além do pré-probe HTTPS dos relays. | `qa-infra-static` evidência |
| OK | — | Leitura multi-relay com dedup; assinatura inválida e id adulterado descartados; redundância de publish; app 100% funcional sem a Vercel; build bit a bit reproduzível. | ver abaixo |

---

## 1. Publicação em múltiplos relays

**Cenário.** `wssTransport.publish` com relays locais reais (TCP) em vários
modos.

**PROVA.** Com 2 relays honestos, `ok=2` e os dois guardam o evento. No app
real, com os 3 seeds honestos, os 3 recebem o EVENT pela UI e o post volta
pelo eco. ✅

**CONTRAPROVA (o caso oposto deveria falhar).** Relay que rejeita
(`OK false`), relay mudo, porta morta e 1 honesto:

```
publish result = {"ok":4,"failed":0,"perRelay":[…4× ok:true]} em 3ms
unhandledRejection = [ 'blocked: qa-infra reject', … ]
```

O publish resolve em 3 ms, antes de qualquer OK chegar. `recordRelayOk` roda
4 vezes (inclusive para o relay morto) e `recordRelayError` nenhuma.
**BUG CONFIRMADO** (BACKLOG: "Publish nos relays sempre conta ok").

**Causa.** `pool.publish([url], ev)` devolve `Promise<string>[]`. O
`Promise.allSettled` recebe um array de arrays, e cada item é "fulfilled" na
hora. `rebroadcast.ts:79` (`await pool.publish([relayUrl], event); sent++`)
tem o mesmo mecanismo: `sent` sobe sempre e `failed` nunca (confirmado por
leitura).

**Atenção para o conserto.** Só achatar o array não basta: no nostr-tools
2.23.3, falha de conexão volta como **string resolvida**
(`"connection failure: …"`), não como rejeição. A contraprova no vitest
mostra o tratamento correto:
`Promise.allSettled(pool.publish(urls, ev))` + checar o prefixo, o que dá
`[true, false, false]` para honesto, rejeitador e morto.

**Redundância (PROVA).** Com 1 relay rejeitando, 1 caído e 1 honesto, o post
é publicado e aparece. ✅

**Risco de censura/indisponibilidade.** Alto. O usuário não tem como saber
que nenhum relay aceitou o post. O `relay-health` nunca rebaixa um relay que
censura escritas ou está fora do ar (INF-6). Um operador que bloqueia
silenciosamente um autor continua marcado como "ok" para sempre.

## 2. Publicação rejeitada por todos (INF-2)

**Cenário.** App real; os 3 relays respondem `OK false`.

**PROVA de que o app tentou.** Os 3 relays recebem o EVENT.

**CONTRAPROVA (deveria avisar).** O compose fecha como se tivesse dado
certo, não aparece "Falha ao publicar" e o post nunca entra no feed. Ele não
é gravado no SQLite local (`protocol.ts:createPost` só publica; a UI diz
"ele vai dar a volta pelos relays e voltar"). Isso bate com o QA-F1 da
sessão QA.

**Risco.** Alto. Uma censura coordenada (ou uma política de relay) faz o
conteúdo sumir até do próprio autor, sem nenhum sinal.

## 3. Offline-first e reconciliação (INF-3, INF-5, INF-4)

**Post criado offline (INF-3).** Derrubo todas as conexões e publico pela
UI. O compose fecha sem erro. A rede volta e espero 20 s: **0 EVENT** chega
aos relays e o post não existe em lugar nenhum. Não há outbox nem fila de
reenvio. ❌

**Leitura depois de queda (INF-5).** Derrubo e restauro a rede. Um evento
novo é publicado nos relays durante 25 s: nenhuma REQ nova chega
(`reqsAntes = reqsDepois`) e o evento não aparece.
**CONTRAPROVA (reload).** Depois de recarregar, `startSync` usa o cursor
salvo e o evento aparece. ✅ A reconciliação **de leitura** funciona, mas só
com reload ou `restartSync` manual. Causa: `new SimplePool()` sem
`enableReconnect` e nenhum handler de `online` ou `visibilitychange`.

**App shell offline (INF-4), no build estático com Service Worker.** Visito
online, espero o SW ficar ativo, recarrego, ponho offline e recarrego de
novo: **tela preta**. O SW entrega `index.html`, mas
`vendor-react-*.js`, `vendor-nostr-*.js`, `vendor-motion-*.js`,
`nostr-extras-*.js` e as fontes falham com `ERR_INTERNET_DISCONNECTED`. No
`dist/sw.js` o precache só tem `index-*.js/css`, os workers e os ícones. O
glob `*.{wasm,…}` só pega a raiz, mas o wasm fica em
`assets/sqlite3-*.wasm`. Isso acontece mesmo com o `Cache-Control:
immutable` do `vercel.json` replicado no servidor.
**CONTRAPROVA.** Sem SW, o reload offline dá `net::ERR_INTERNET_DISCONNECTED`
(esperado). Isso confirma que é o SW que deveria segurar o app e não segura.

**Risco.** Alto. Em bloqueio de rede (o cenário que o manifesto mais quer
cobrir), o PWA instalado não abre. Tudo o que foi escrito durante a queda se
perde.

## 4. Assinatura inválida e relay que mente

**PROVA/CONTRAPROVA (vitest e app real).** Um relay "forjador" serve 1 evento
válido, 1 com assinatura de outro evento e 1 com o content adulterado (id
não bate). Só o válido chega ao `onevent`. No app, o contador fica em
exatamente **2 ev** (os 2 válidos de 2 relays) e nada forjado aparece. ✅
Quem descarta é o `verifyEvent` do `SimplePool`, antes do app. O
`onNostrEvent` verifica de novo no worker (defesa em profundidade).

**Relay mentiroso (INF-8).** Responde `OK true` e não guarda. O publish
conta ok, e `querySync` no mesmo relay devolve `[]`. Não existe verificação
read-after-write. O `probe.ts` (anti-eclipse) é a única defesa: roda a cada
30 min, começa só 30 min depois do boot e pega 5 eventos por amostra.

## 5. Eclipse e diversidade (INF-7)

- **PROVA anti-eclipse §20.** Um usuário com 1 relay só recebe os 3 seeds
  misturados. ✅
- **PROVA.** 3 falhas seguidas rebaixam o relay. **CONTRAPROVA:** 2 falhas
  não rebaixam; com todos rebaixados sobra 1, então o app nunca fica isolado. ✅
- **RISCO.** 2 relays do **mesmo operador** (`a.op.example`,
  `b.op.example`) já bastam para tirar os seeds, e todo o tráfego passa por
  um único operador. Não há noção de operador ou jurisdição no código. O
  cabeçalho de `relays.ts` cita `pickAntiEclipseRelay()`, que **não
  existe** (doc desatualizado).
- Os seeds são 3 relays clearnet e nenhum tem `.onion`. Em `onion-only`, a
  lista fica vazia até o usuário adicionar algum.

**Risco.** Médio. Um atacante que convence o usuário a trocar os relays (ou
um país que opera dois relays "recomendados") controla a visão da rede.

## 6. IPFS/Helia e WebRTC (`e2e/p2p-helia.spec.ts`)

Rodado na 5184: **3/4**. P2P Dave→Erin sem relay ✅, CID determinístico ✅,
`pinnedCount` ✅. Falha determinística em "Grace pina → Alice offline →
Heidi via malha".

**Diagnóstico (INF-9).** Em `src/lib/dev-seed/mock-helia.ts`, `addBlob()`
grava no Map local e **não chama `ensureChannel()`**. A página da Alice
nunca escuta o BroadcastChannel, e o `request` da Grace expira (1 s).
- **PROVA:** com o fluxo original, a falha é em Alice→Grace
  (`timeout na malha`).
- **CONTRAPROVA:** se a Alice abrir o canal (`pinBlob` anuncia), o cenário
  §16 inteiro passa: Heidi busca da Grace com a Alice fechada, e Erin busca
  da Heidi com a Grace fechada.

**Limite.** Tudo isso é **mock** (BroadcastChannel). Helia/libp2p real e
`RTCPeerConnection` real não têm E2E. Os riscos reais de WebRTC (vazamento
de IP via ICE, Sybil e eclipse em signaling, `Docs/webrtc-threats.md`)
continuam cobertos só no papel.

## 7. App sem a Vercel

**Cenário.** Build de produção (`npm run build`, `git archive HEAD`) servido
por `e2e/qa-infra-static-server.mjs` (Node puro, headers do
`vercel.json`).

**PROVA.** `crossOriginIsolated === true` e o SQLite OPFS sobe. Leitura via
relay, publish pela UI e eco do próprio post funcionam. Nenhum pedido a
domínio da Vercel ou do deploy oficial. ✅

**Dependências de terceiros observadas (INF-10).** Além dos relays (WSS +
pré-probe HTTPS/NIP-11), o app chama `mempool.space/api/blocks/tip/height`
e `blockstream.info/api/blocks/tip/height` (verificação OTS). O app
funciona sem eles (todos foram bloqueados no teste), mas eles veem o IP do
usuário. **Nota de honestidade:** as primeiras rodadas deste QA, antes do
bloqueio HTTP no helper, deixaram passar esses GETs e os pré-probes para os
relays públicos reais. Nenhum EVENT saiu, porque todo `wss://` já estava
interceptado.

## 8. Reprodutibilidade do build

Quatro builds de `git archive HEAD` em pastas separadas, com o mesmo
`node_modules` e a mesma máquina:

| Build | Condição | Arquivos em `dist/` | Diferença vs A |
|---|---|---|---|
| A | `SOURCE_DATE_EPOCH=1735689600 TZ=UTC LC_ALL=C` | 107 | — |
| B | igual a A | 107 | **0** (hash da lista `401a9808…20d6` idêntico) |
| C | sem `SOURCE_DATE_EPOCH`, `TZ=America/Sao_Paulo` | 107 | **0** |
| D | igual a A, com **1 caractere** alterado em `src/lib/guidance.tsx` | 107 | **42** arquivos (cascata de hashes) |

**PROVA:** o build da PWA é determinístico. **CONTRAPROVA:** uma mudança
mínima no source aparece no hash. ✅

**Não coberto:** reprodutibilidade entre máquinas e SOs diferentes e o
caminho Docker (`Dockerfile.reproducible`, que também compila Tauri/Rust e é
pesado). Com o mesmo `package-lock.json` a expectativa é boa, mas não está
provado.

## 9. Riscos de censura e indisponibilidade, por prioridade

1. **Silêncio sobre falha de escrita** (INF-1, INF-2, INF-3): o canal mais
   barato de censura, porque o usuário acha que publicou.
2. **App que não abre offline** (INF-4): exatamente o cenário de bloqueio
   que o manifesto promete aguentar.
3. **Sync que morre depois de oscilação** (INF-5): em rede móvel ruim, o
   feed congela até o reload.
4. **Eclipse por operador / relay mentiroso** (INF-7, INF-8): defesa
   limitada ao probe de 30 min.
5. **P2P/IPFS reais sem teste** (§6): a redundância fora dos relays existe
   só em mock.

## 10. Sugestões (para quem for corrigir; não implementadas)

- `wss.ts`: `Promise.allSettled(pool.publish(writeRelays, event))`, tratar
  `"connection failure"` como falha e só chamar `recordRelayOk` com OK
  real. Fazer o mesmo em `rebroadcast.ts`. Os testes `it.fails` deste QA
  viram o critério de aceite.
- Gravar o próprio post localmente na criação (via `onNostrEvent`, que já é
  idempotente) e manter uma outbox com reenvio quando a rede voltar. Avisar
  quando `ok === 0`.
- `new SimplePool({ enableReconnect: true })` e/ou `restartSync()` no evento
  `online`.
- `globPatterns`: incluir `assets/vendor-*.js`, `assets/nostr-extras-*.js`
  e `assets/*.wasm`. Reativar `qa-infra-static` sem o `test.fail()`.
- Diversidade: agrupar relays por domínio registrável/operador e forçar ao
  menos 1 seed de outro operador. Corrigir o doc de `relays.ts`.
- `mock-helia.ts`: `addBlob()` deve chamar `ensureChannel()` (ou
  `announce`).
