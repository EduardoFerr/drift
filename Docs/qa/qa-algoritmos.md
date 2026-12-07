# QA — Algoritmos (score DERIVA, moderação, aba Contágio)

> Sessão "Algoritmos" do teste exploratório de 2026-12-07. Tudo foi
> verificado com **prova** (o caso esperado acontece) e **contraprova**
> (o caso oposto não acontece, ou falha do jeito certo). Nenhum código de
> produção foi alterado.

## Resumo

| | |
|---|---|
| Testes novos | **59**, todos verdes: `tests/qa-algoritmos-deriva.test.ts` (31), `tests/qa-algoritmos-ranking-props.test.ts` (12), `tests/qa-algoritmos-contagio.test.ts` (16) |
| Suíte existente da área | 214 testes verdes antes de começar (`algorithm-invariants`, `contagion`, `scoring`, `weight`, `moderation`, `score-decay-parity`) |
| App real (porta 5182, `?dev-seed=1`) | motor puro recalculado no navegador = SQLite do app em **501/501 posts**, também com as listas embaralhadas |
| Bugs de produção | **nenhum** encontrado |
| Observações de desenho | 6 (seção "Observações"), 2 divergências doc × código |

Para rodar:

```bash
npx vitest run tests/qa-algoritmos-deriva.test.ts tests/qa-algoritmos-ranking-props.test.ts tests/qa-algoritmos-contagio.test.ts
```

### Método

- **Pipeline real**: evento Nostr → `onNostrEvent` → SQLite real
  (`node:sqlite` + `schema.sql`) → `ranking.ts` → SQL do feed
  (`getGlobalFeed` / `getContagionFeed`). Mesmo harness de
  `tests/algorithm-invariants.test.ts`.
- **Assinatura real** em `qa-algoritmos-deriva`: os eventos são assinados
  com Schnorr de verdade (`nostr-tools` `finalizeEvent`, chaves derivadas
  por sha256 do nome) e o mock de `verifyEventAsync` chama a mesma função
  do `verify.worker.ts` (`verifyEvent` de `nostr-tools/pure`), na thread do
  teste. Os outros testes do repositório mockam a verificação como `true`.
- **Propriedades** com PRNG de semente fixa (reprodutível): redes
  aleatórias, permutações, entregas duplicadas.
- **App**: `DRIFT_DEV_HTTP=1 npx vite --port 5182 --strictPort`, aberto em
  `http://localhost:5182/?dev-seed=1` no navegador do app; leitura do
  SQLite por `window.__driftDb` e import dos módulos puros pelo Vite
  (`/src/lib/ranking.ts`, `/src/lib/contagion.ts`). Os follows usados na
  aba Contágio foram postos **só no estado em memória** (nenhum evento
  publicado).
  Nota: em HTTPS (padrão) o navegador do app recusa o certificado
  autoassinado do Vite; o modo HTTP é o mesmo que o Playwright usa.

---

## (a) Determinismo do score DERIVA

| # | Afirmação | Prova | Contraprova | Resultado | Evidência |
|---|---|---|---|---|---|
| a1 | Mesmo conjunto de eventos → mesmo score, peso e ordem do feed em clientes diferentes | Cliente 1 recebe a rede (10 pessoas, 90 votos/comentários/denúncias) em ordem; cliente 2 recebe invertida, embaralhada, **cada evento 3×**, âncoras OTS no meio e recálculos intermediários aleatórios → snapshot de `posts`/`users` e ordem de `getGlobalFeed` idênticos | Um cliente sem **um** DRIFT de quem tem peso → snapshot diferente (a comparação é sensível) | ✅ | `qa-algoritmos-deriva` "dois clientes…" / "CONTRAPROVA: se um cliente NÃO recebeu…" |
| a2 | `computeRanking` é função pura da entrada, independente de ordem | 60 redes aleatórias × 8 permutações de **todas** as listas + DRIFT/SINK/comentários duplicados → 480 saídas bit-idênticas (pesos, scores, moderação, base ativa) e mesma ordem `FEED_ORDER` | Tirar 1 voto de quem pode votar muda o `scoreBase` daquele post (verificado em > 10 redes) | ✅ | `qa-algoritmos-ranking-props` QA-R (a) |
| a3 | Pesos só mudam na virada do dia UTC (convergência intradiária) | Mesmo dia, 00:01 × 23:00 → pesos idênticos; no app, mesmo resultado | Dia seguinte: peso sobe exatamente 1/7 (1 dia de âncora); o score decaído muda com a hora | ✅ | `deriva` "duas leituras no mesmo dia UTC…"; `ranking-props` "dentro do mesmo dia UTC…" |
| a4 | Empate total (score e `created_at`) tem ordem fixa | 8 posts empatados → ordem por `id` ASC, igual com chegada invertida | — | ✅ | `deriva` QA-A (e) "empate total…" |
| a5 | **No app**, o score materializado é o do motor | Motor puro recalculado no navegador sobre o SQLite do app: 0 diferenças de `score_base`, contagens e moderação em 501 posts (1.020 DRIFTs, 200 SINKs, 21 denúncias); com todas as listas embaralhadas: 0 diferenças de score e de peso (58 identidades) | — | ✅ | porta 5182, `window.__driftDb` + `import('/src/lib/ranking.ts')` |
| a6 | **No app**, o "deriva" do topo é o score decaído da leitura | Cabeçalho mostrou `2.397`; `score_now` do post do topo (59ae1f6e, 54 h, ↑29) = 2,3960 um minuto depois (decay); `posts.score` = 2,3965 | — | ✅ | captura da aba Global |

## (b) DRIFT sobe, SINK desce; duplicados, forjados e chaves inválidas não mexem

| # | Afirmação | Prova | Contraprova | Resultado | Evidência |
|---|---|---|---|---|---|
| b1 | DRIFT soma o peso; SINK subtrai 0,3 × peso | Veterano peso 40: DRIFT → `score_base` +40; SINK → −12; ordem do feed sobe > neutro > desce; número do feed = `calculateScore` | — | ✅ | `deriva` "DRIFT de quem tem peso 40…" |
| b2 | Como **propriedade**: acrescentar 1 DRIFT de quem pode votar sempre sobe o post; 1 SINK sempre desce | 80 redes aleatórias, sem exceção (inclusive com o efeito do orçamento de endosso nos outros pesos) | DRIFT/SINK de chave com 1,4 semana de âncora: nenhum score muda (40 redes) | ✅ | `ranking-props` QA-R (b) |
| b3 | SINK não pune o autor (§23) e brigada de SINK não vira moderação | 30 veteranos enterrando: peso do autor igual; `score_base` −360; `score` > −999; post continua no feed | — | ✅ | `deriva` "SINK não pune o AUTOR…" |
| b4 | Duplicados contam uma vez | Mesmo evento DRIFT entregue 5× → +40, 1 pessoa; mesma pessoa com 6 DRIFTs distintos → +40 | Duas pessoas → +80 | ✅ | `deriva` "MESMO evento…" / "VÁRIOS DRIFTs distintos…" |
| b5 | Auto-DRIFT não conta | DRIFT do autor no próprio post → 0 | — | ✅ | `deriva` "DRIFT do próprio autor…" |
| b6 | Eventos forjados são rejeitados (Schnorr real) | Rejeitados, score inalterado, nada gravado: pubkey trocada para a do veterano; tag `e` adulterada depois de assinar; assinatura de outro evento com id recalculado; post com conteúdo alterado | O mesmo evento **legítimo** é aceito (+40) e o verificador não rejeitou nada — o bloqueio é da assinatura, não do harness | ✅ | `deriva` "eventos forjados…" |
| b7 | Chave inválida não quebra o pipeline | pubkey não-hex, curta, `f…f` (fora da curva) e sig lixo → rejeitados; tag `e` malformada cai no schema check **antes** da criptografia (verificador nem é chamado) | — | ✅ | `deriva` "chave inválida…" / "tag `e` malformada…" |
| b8 | Chave válida sem peso vota 0 | 200 chaves sem âncora → ↑200 na UI, `score_base` 0; backdating de 1 ano → peso 0 | Fronteira `VOTE_MIN_WEIGHT`: âncora de 27 dias (peso 3,86) vale 0; 29 dias (4,14) vale o peso | ✅ | `deriva` "chave válida mas sem peso…" |

## (c) Comentários NIP-22 no score

| # | Afirmação (Docs/algoritmos.md §1) | Prova | Contraprova | Resultado | Evidência |
|---|---|---|---|---|---|
| c1 | `commentWeight` = Σ peso dos comentaristas distintos, teto 30 | 1 comentarista peso ≈ 20 → +20; 2 → 30 (teto) | — | ✅ | `deriva` QA-A (c) |
| c2 | Distintos por autor | 5 comentários da mesma pessoa → conta 1 | — | ✅ | idem |
| c3 | Resposta aninhada (k=1111) conta para o post raiz | 2 comentaristas (1 top-level + 1 resposta) → 30 | — | ✅ | idem |
| c4 | Autor, chave sem âncora e chave abaixo do mínimo não contam | — | Os três juntos → 0 | ✅ | idem |
| c5 | Comentário forjado não pega carona | — | Top-level com `e` ≠ `E` → descartado (nada gravado); raiz com `K` ≠ 9078 → ignorado | ✅ | idem |
| c6 | "Comentários moderados fora" | — | **Não testável**: nada grava `comments.score = −999` (moderação de comentário não existe) — já registrado em `known-limitations.md` §5k | ⚠️ conhecido | — |

## (d) Aba Contágio

| # | Afirmação (§9, manifesto §24) | Prova | Contraprova | Resultado | Evidência |
|---|---|---|---|---|---|
| d1 | O conjunto da aba depende só das entradas de quem lê | Dois leitores no **mesmo banco**: "eu" (já impulsionou a Ana → 0,8) vê o post que a Ana trouxe; "outro" (só segue a Ana → 0,5) não vê. O Global é idêntico para os dois | Denúncia local com "chegou por", "não trazer mais" e follows gravados por **outro** leitor não mudam a aba de "eu"; a mesma escolha feita por "eu" muda | ✅ (ver obs. O5) | `contagio` "dois leitores…" / "escolhas de OUTRO leitor…" |
| d2 | Peso global não entra no contágio | Contato **sem âncora** (peso 0 no global) traz post | Veterano peso 40 que o leitor não segue não traz | ✅ | `contagio` "o peso global…" |
| d3 | Contas só seguidas nunca passam o limiar | 10.000 seguidas (0,5) → score 5, não entra; no pipeline, 300 seguidas + 1.000 não seguidas → não entra. **No app**: seguindo os 58 usuários do seed (todos 0,5), 0 posts entram por contágio, score máximo 5 | 1 contato com vínculo conquistado (0,8) faz o mesmo post entrar, com "↪ chegou por" correto (no app: score 8 e 13, via = o contato) | ✅ | `contagio` "fazenda…"; porta 5182 |
| d4 | Fazenda que o leitor não segue pesa 0 | 10.000 não seguidas dando DRIFT, SINK e denúncia → isca não entra; post honesto entra, vacina 0, quarentena 0 | — | ✅ | `contagio` "NÃO segue pesa 0" |
| d5 | Cortados ("não trazer mais") pesam como fracos | 50 contatos **fortes** cortados: vacina e quarentena = 5 (teto), post direto continua; DRIFT deles não traz nem vira "quem trouxe" | Sem o corte, os mesmos 50 dão vacina 400 e escondem o post | ✅ | `contagio` "50 contatos FORTES…" |
| d6 | Isca de conta seguida: entra direto (documentado), uma denúncia corta | Depois de 1 denúncia do leitor, o próximo post da isca não entra e o DRIFT dela não traz nem aparece na pílula | SINK do leitor na isca **não** corta (§23): o próximo post continua entrando | ✅ | `contagio` "isca direta…" |
| d7 | Moderação global vence a aba (§26) | 7 veteranos denunciam → post some da aba Contágio. No app: nenhum dos 3 posts moderados aparece na aba | Sem as denúncias o post aparece | ✅ | `contagio` "moderação global vence…" |
| d8 | Determinismo da aba | Dois bancos com chegada invertida → mesma aba e mesmo "quem trouxe"; ações duplicadas+embaralhadas → mesmos veredictos. No app: 0 diferenças embaralhando | Trocar o follow do leitor muda | ✅ | `contagio`; porta 5182 |
| d9 | Sem follows, aba vazia com convite | No app: "Você ainda não segue ninguém…" | — | ✅ | porta 5182 |

## (e) Bordas, volume e Sybil

| # | Afirmação | Prova | Contraprova | Resultado | Evidência |
|---|---|---|---|---|---|
| e1 | Timestamps no futuro | Votos com +10 min entram e contam | DRIFT, SINK, comentário e denúncia com +16 min são descartados (nada gravado) | ✅ (ver O3) | `deriva` "votos do futuro…" |
| e2 | Retrodatar não ajuda | Post de 1 ano atrás com o mesmo apoio fica abaixo do post de agora | — | ✅ | `deriva` "post retrodatado…" |
| e3 | Empate DRIFT × SINK no mesmo segundo | SINK vence nas duas ordens de chegada (−12) | — | ✅ | `deriva` "mesmo segundo…" |
| e4 | Volume — ranking | 3.000 pessoas / 6.000 posts / 40.000 ações: **~230 ms**, determinístico sob permutação, pesos finitos em [0,100], Σ pesos ≤ 2 × Σ antiguidade | — | ✅ | `ranking-props` QA-R (e) volume |
| e5 | Volume — contágio | 5.000 contatos / 2.000 posts / 60.000 ações: **~76 ms** | — | ✅ | `contagio` volume |
| e6 | Fazenda de votos | 10.000 chaves sem âncora + 2.000 ancoradas há 1 semana → `scoreBase` 0, autor peso 0 | — | ✅ | `ranking-props` Sybil |
| e7 | Concentrador (A18) | 4.700 chaves de 1 dia endossando 5 posts → concentrador fica só com a própria antiguidade (< 0,2) | 10 veteranos endossando → > 30 | ✅ | idem |
| e8 | Brigada de denúncia jovem | 10 chaves com peso ≥ 20 (endossadas) mas 5 semanas de âncora → não modera | As mesmas com 9 semanas → moderam | ✅ | idem |
| e9 | Anel (contração) | 500 chaves de 3 semanas espalhando-se em círculo → Σ pesos ≤ 2 × antiguidade, peso máximo < 7 | — | ✅ | idem |
| e10 | Sybil do BACKLOG "fazenda empurra as ações dos contatos para fora da janela do sync" | **Fora do alcance do motor** (é limite de assinatura do `sync.ts`); continua aberto no BACKLOG | — | — | BACKLOG, "Assinatura própria para as ações dos contatos" |

---

## Observações (comportamento real que merece decisão; não são bugs de cálculo)

- **O1 — SINK + comentário da mesma pessoa SOBE o post.** A fórmula soma
  `−0,3w` do SINK e `+w` do comentário: quem enterra e comenta "isto é
  ruim" dá **+0,7w** (com peso 20: +14). Coerente com a fórmula do doc,
  mas contraria a leitura "SINK desce". Teste:
  `deriva` "OBSERVAÇÃO (doc × intuição)…".
- **O2 — DRIFT + comentário da mesma pessoa conta 2w.** O doc soma
  `spreadWeight` e `commentWeight` sem dizer que a mesma pessoa pode estar
  nos dois. Teste: `deriva` "quem dá DRIFT e comenta…".
- **O3 — DRIFT adiantado vence o SINK honesto por até 15 min.** Um DRIFT
  com `created_at` = agora + 15 min (dentro de `MAX_FUTURE_SKEW_SECONDS`)
  é a "ação mais recente" até o relógio alcançá-lo; um SINK feito agora
  pela mesma pessoa perde (o caso real é relógio adiantado do próprio
  usuário). Teste: `deriva` "DRIFT do futuro aceito…".
- **O4 — Deduplicação de denúncia depende do SQLite.** `computeRanking`
  puro soma cada linha de `reports`; 4 cópias da denúncia de UM veterano
  moderariam um post. Em produção o `UNIQUE(post_id, reporter_pub)` +
  upsert impedem. Fica como invariante a travar caso o motor passe a ser
  alimentado por outra fonte. Teste: `ranking-props` "OBSERVAÇÃO: o motor
  puro NÃO deduplica…".
- **O5 — `blocked` é do aparelho, não da identidade.** A tabela não tem
  `viewer_pub`; um bloqueio feito numa identidade tira a pessoa da aba
  Contágio de outra identidade no mesmo aparelho. Já
  `contagion_no_bring` e `contagion_bad_experiences` são por identidade.
  Teste: `contagio` "OBSERVAÇÃO: a tabela `blocked`…".
- **O6 — armadilha de teste (não de produção).** `finalizeEvent` do
  nostr-tools marca o objeto com um símbolo de "já verificado" que
  `verifyEvent` usa como cache; `{...evento, campo: adulterado}` copia o
  símbolo e o forjado passa. Em produção o evento chega por JSON
  (relay/postMessage) e o símbolo não existe. Os testes daqui fazem
  `JSON.parse(JSON.stringify(...))` para imitar o fio; quem escrever teste
  de forjamento com eventos de `finalizeEvent` precisa fazer o mesmo.

## Divergências entre doc e código

- **D1 — BACKLOG desatualizado.** O item fechado "Deixar de seguir quem
  trouxe, em 1 toque…" (BACKLOG.md, seção Contágio local) diz que o gesto
  "corta só os DRIFTs de X (os posts de X, o SINK e a denúncia
  continuam)". O código (`contagion.ts`, `add(..., cut(...))`), o
  `Docs/algoritmos.md` §9 e o manifesto §24 dizem o contrário: SINK e
  denúncia do cortado passam ao balde fraco. O código está certo (d5);
  o texto do BACKLOG é da primeira versão.
- **D2 — "comentários moderados fora".** `Docs/algoritmos.md` §1 e o
  comentário de `ranking.ts` falam em excluir comentários moderados, mas
  nada modera comentário hoje (já em `known-limitations.md` §5k — só
  falta o §1 do doc dizer isso).
- Menor: a fórmula do manifesto §24 não menciona os mínimos para votar
  (peso ≥ 4 e ≥ 2 semanas de âncora); o §23/algoritmos §1 menciona.

## Arquivos criados por esta sessão

- `tests/qa-algoritmos-deriva.test.ts`
- `tests/qa-algoritmos-ranking-props.test.ts`
- `tests/qa-algoritmos-contagio.test.ts`
- `Docs/qa/qa-algoritmos.md` (este)
