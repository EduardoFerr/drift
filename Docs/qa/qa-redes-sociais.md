# QA Redes Sociais — produto, comportamento, moderação e abuso

> Sessão "Redes Sociais" do teste exploratório de 2026-12-07.
> App em `http://localhost:5183` (Vite modo HTTP, `?dev-seed=lite`, que é
> **hermético**: nada é publicado nos relays públicos). Nenhum código de
> produção foi alterado.

## Como reproduzir

```bash
DRIFT_DEV_HTTP=1 npx vite --port 5183 --strictPort
```

```bash
QA_SOCIAL_CHROME=~/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell npx playwright test -c e2e/qa-social.config.ts
```

`QA_SOCIAL_CHROME` só é necessário nesta máquina: o Playwright do projeto
espera o Chromium build 1223, que não está baixado aqui. Sem a variável, a
config usa o navegador padrão do Playwright.

Arquivos desta sessão:

| Arquivo | Conteúdo |
|---|---|
| `e2e/qa-social.config.ts` | config própria (porta 5183, só `qa-social-*.spec.ts`, saída em `node_modules/.cache/qa-social`) |
| `e2e/qa-social-helpers.ts` | personas (chaves Nostr geradas no teste), eventos assinados, ingestão pelo pipeline real (`onNostrEvent` com verificação Schnorr), âncora OTS simulada |
| `e2e/qa-social-alcance.spec.ts` | RS-01 a RS-04 |
| `e2e/qa-social-filtros.spec.ts` | RS-05 a RS-07 |
| `e2e/qa-social-transparencia.spec.ts` | RS-09 a RS-11 |

**Como o multiusuário é simulado.** Cada persona é uma chave Nostr. Os
eventos dela (POST 9078, SPREAD 9079, REPORT 9081) são assinados no
processo do teste e entram na página pelo mesmo caminho de um evento vindo
de relay. "Veterano" é uma chave com âncora OpenTimestamps simulada há N
semanas (mesma técnica do dev-seed: linha em `ots_anchors`). Uma chave sem
âncora é uma conta nova, com peso 0: é o que uma fazenda de contas tem de
graça. A contraprova de "não vaza para os outros" usa um segundo
`BrowserContext` (outro aparelho, com storage próprio).

Na rodada original os specs usavam `expect.soft` (e depois `test.fail`)
nos pontos em que o produto **não** cumpria o que promete. Desde
2026-12-10 todos viraram asserts normais: RS-02, RS-03b, RS-04, RS-05,
RS-06 e RS-07 passam, cada um com contraprova.

## Status em 2026-12-10 (rodada de moderação)

Decisões tomadas e implementadas a pedido do PO ("resolva tudo"). Os
antigos `test.fail` de RS-02 e RS-03b viraram testes normais, com
contraprova. Testes unitários das regras novas: `tests/qa-rs-moderacao.test.ts`
e `tests/qa-rs-08-denuncia.test.ts`.

| # | Status | Decisão |
|---|---|---|
| RS-01 | aberto (proposta) | partida a frio: precisa de superfície "recentes"; é mudança de tela |
| RS-02 | ✅ resolvido | o "N espalharam" conta só quem tem DRIFT que vale no score (peso ≥ 4 e 2 semanas de âncora). Card, pílula, miniaturas do perfil, Caminho e Mapa |
| RS-03b | ✅ resolvido | denúncia exige aval independente: endosso de ≥ 2 pessoas que não denunciaram o mesmo post, somando ≥ 4 pontos |
| RS-04 | ✅ mitigado | carência: o 1º post moderado não tira peso; −15 a partir do 2º |
| RS-05 | ✅ já estava resolvido | o autor silenciado sai do feed na hora (`feed.ts` assina a lista local) |
| RS-06 | ✅ já estava resolvido | idem; bloqueado não tem "Mostrar" e o aviso diz "Você bloqueou esta pessoa" |
| RS-07 | ✅ já estava resolvido | spoiler/ads com filtro ficam fechados até abrir (inclusive para leitor de tela) |
| RS-08 | ✅ resolvido | sem conselho de identidade separada; aviso "ainda não conta" para quem não tem peso; "Nudez sem aviso" e "Outro motivo" já existiam |
| RS-09 | ⚠ parcial | "por que está aqui" (folha de ordem) existe no Global; decompor quem espalhou com que peso é mudança de tela |
| RS-10 | ⚠ mitigado | o cartel precisa de aval de fora do cartel (RS-03b); aviso ao autor e recurso pedem tela nova |
| RS-11 | aberto (proposta) | atrito "você já denunciou N posts desta pessoa" pede tela nova; risco baixo |
| RS-12 | ⚠ parcial | texto do onboarding corrigido (ordem igual só no Global); ensinar moderação no onboarding pede tela nova |
| RS-13 | ⚠ parcial | `known-limitations.md` §7 corrigido (a Release tem binários Tauri); guia de país com censura ainda não cita OTS/tiles/upload |

## Resumo (rodada original, 2026-12-07)

| # | Cenário | Persona | Resultado | Risco |
|---|---|---|---|---|
| RS-01 | Post de conta nova entra no feed e sobe com apoio real | usuária nova sem seguidores | ✅ funciona · ⚠ partida a frio | médio |
| RS-02 | Fazenda de 200 contas espalhando spam | sybil | ✅ score 0 · ❌ contador ↑ mostra 200 | médio |
| RS-03 | 300 contas novas denunciam inocente como "ilegal" | denúncia em massa / sybil | ✅ nada acontece | — |
| RS-03b | Brigada de veteranos sem engajamento | insider paciente | ❌ 4 contas de 40 semanas escondem qualquer post | **alto** |
| RS-04 | Post moderado pune o autor | vítima de difamação | ❌ −15,6 de peso por post escondido | **alto** |
| RS-05 | Silenciar pelo menu ⋮ | usuário assediado | ❌ não some na hora; vira card borrado | **alto** |
| RS-06 | Bloquear | usuário assediado | ❌ mesmo problema + 1 toque revela o bloqueado | **alto** |
| RS-07 | Content-warning e filtros | leitor sensível / autor | ✅ NSFW borra · ⚠ "esconder spoilers" só borra | baixo |
| RS-08 | Fluxo de denúncia (UI) | usuário novo | ❌ recomenda conta descartável, que vale 0 | médio |
| RS-09 | "Por que vi isto" | qualquer leitor | ✅ "↪ chegou por" no Contágio · ⚠ nada no Global/Em alta | médio |
| RS-10 | Cartel: as contas de maior peso | criador com audiência | ⚠ 3 contas escondem qualquer post | alto (aceito no manifesto) |
| RS-11 | Uma pessoa denuncia 30 posts da mesma vítima | denunciante compulsivo | ✅ sozinha não esconde nada · ⚠ sem nenhum atrito | baixo |
| RS-12 | Onboarding e gestos | usuário novo | ✅ 5 passos, pulável · ⚠ texto desatualizado, não ensina moderação | baixo |
| RS-13 | País com censura (PWA) | dissidente | ✅ Tor desabilitado no PWA, honesto · ⚠ vazamentos e docs contraditórios | médio |

---

## RS-01 — Alcance justo para usuário novo

- **Persona:** Nina, chave nova, sem âncora, sem seguidores. Leitora: Alice
  (seed lite, 60 posts no global).
- **Prova:** o post da Nina aparece no feed global sem precisar de
  seguidores (posição 20 de 60). Com DRIFT de 3 veteranos (peso ≈ 40 cada),
  o score vai de 0 para 41,2 e o post vai para a posição **0** (topo).
- **Contraprova:** sem apoio, o post fica abaixo de **todos** os posts com
  score > 0, ordenado só por recência entre os de score 0.
- **Resultado:** ✅ a fórmula cumpre o prometido: alcance vem de apoio de
  quem tem peso, não de seguidores.
- **Evidência:** `qa-social-alcance.spec.ts` › RS-01/02, annotations
  `nina-sem-apoio` (`rank 20/60, score 0`) e `nina-com-3-veteranos`
  (`rank 0/60, score 41.23`).
- **Risco para o produto (médio):** **partida a frio**. Numa rede com
  milhares de posts com score > 0, o post de quem chega fica atrás de
  todos eles. Para subir, ele precisa ser visto por alguém com peso ≥ 4 e
  âncora ≥ 2 semanas, que precisa rolar o feed inteiro até ele. Não há
  superfície de descoberta para conteúdo de score 0 (ex.: "novos" ou
  "recentes"). A aba Contágio não resolve: ela só traz o que os contatos já
  driftaram.

## RS-02 — Fazenda de contas não ganha alcance

- **Persona:** spammer com 200 contas novas espalhando o próprio post.
- **Prova:** score do spam continua **0**. Na posição ele fica empatado com
  qualquer post novo sem apoio (posição 19 contra 20 da Nina; o desempate é
  `id`).
- **Contraprova:** 3 veteranos dão a outro post score 41 (RS-01).
- **Resultado:** ✅ para ranking. ❌ para a interface: o card exibe
  **↑ 200**, porque `posts.spreads` conta pessoas, não peso.
- **Evidência:** annotation `spam-apos-200-sybils` (`score 0, spreads
  200`). Falha soft: *"contador ↑ do spam mostra as 200 contas falsas
  (prova social falsa)"*.
- **Risco para o produto (médio):** prova social fabricada. Quem lê vê
  "200 pessoas espalharam" num golpe. É exatamente o sinal que fazendas
  vendem nas outras redes. O ranking resiste, mas o humano que lê o card
  não. Sugestão para o PO: exibir só os apoios com voto válido
  (`canVote`) ou diferenciar "200 · 0 com peso".
- **Status 2026-12-10: ✅ resolvido.** Decisão: o contador exibido conta
  pessoas, mas só as que têm DRIFT que vale no score
  (`ranking.ts:countsAsSupport`, a mesma regra do voto). Não mostramos o
  valor ponderado: seria um número de placar, e a regra de produto é
  "quantas pessoas espalharam". `posts.spreads` passa a ser esse número
  (a folha "por que está aqui" também usa ele) e a pílula do card
  (`loadPostReach`) e as miniaturas do perfil filtram com
  `countedSpreaderSql`. Medido: fazenda de 200 → `spreads 0`, pílula 0;
  3 veteranos → 3. Efeito colateral aceito: o DRIFT de uma conta nova não
  aumenta o contador até ela ter 2 semanas de âncora.
- **Caminho e Mapa (rodada 3):** `loadPostPath` e `loadAreaSpreads`
  (`src/components/Map/loaders.ts`) também filtram com
  `countedSpreaderSql('s')`, inclusive no recorte "Sua rede". Prova em
  `tests/v31-r2-alcance.test.ts` ("r3 · RS-02 também no Caminho e no
  Mapa"): a fazenda fica fora do card, do Caminho e da malha; com peso 40
  as 6 contas passam a contar.

## RS-03 — Denúncia em massa por contas novas não silencia inocente

- **Persona:** troll com 300 contas novas denunciando um post legítimo
  como `illegal`.
- **Prova:** score continua 0 (não vira −999) e o post segue no global
  (posição 20).
- **Contraprova:** ver RS-03b: denúncias de contas com peso real moderam.
- **Resultado:** ✅ (`REPORT_MIN_WEIGHT = 20` + 8 semanas de âncora).
- **Evidência:** annotation `apos-300-denuncias-sybil`.

## RS-03b — Brigada de veteranos sem engajamento esconde qualquer post

- **Persona:** "insider paciente": 6 chaves com âncora de 40 semanas e
  **nenhum** engajamento (ninguém nunca as espalhou).
- **Prova:** denúncias `illegal` uma a uma no mesmo post: escondido
  (score −999) com **4** denúncias (4 × 0,8 = 3,2 ≥ limiar 3).
- **Contraprova:** o post continua no banco (não é apagado, §17) ✅.
- **Resultado:** ❌ falha soft *"menos de 5 veteranos conseguem esconder
  qualquer post como 'ilegal'"* (recebido: 4).
- **Evidência:** annotation `brigada-veteranos` (`pesoVeterano 39.9,
  escondidoCom 4`).
- **Risco para o produto (alto):** a única coisa que a brigada precisa é
  tempo. Pelas mesmas contas, 8 chaves de 20 semanas (0,4 pt cada) também
  bastam. `known-limitations.md` §5h já diz que pré-envelhecer chaves é
  barato e paralelo. Em base pequena (< 6.000 ativos ponderados) o limiar
  para `illegal` é fixo em 3 pt: a categoria mais grave é a mais barata de
  abusar. Combinado com RS-04, vira ferramenta de difamação.
- **Status 2026-12-10: ✅ resolvido.** Decisão: **aval independente**. A
  denúncia só conta (além de peso ≥ 20 e 8 semanas de âncora) se quem
  denuncia recebeu endosso (DRIFT ou comentário de quem pode votar) de
  pelo menos **2 pessoas que não denunciaram o mesmo post**, somando
  **≥ 4 pontos** (≈ 1 DRIFT de alguém com peso 40)
  (`moderation.ts:REPORT_MIN_INDEPENDENT_*`, aplicado em `ranking.ts`).
- **Por que esta regra e não as outras:**
  - *Escalar o limiar com a base* não resolve base pequena, que é
    justamente onde o ataque é barato, e atrasa a moderação legítima.
  - *Só exigir engajamento* não basta: um anel de veteranos se espalha
    entre si e fabrica engajamento (o orçamento conservado limita, não
    impede). Por isso o endosso de quem co-denuncia não conta.
  - *Exigir N reportadores* troca o custo de 4 chaves por 6: continua
    sendo só tempo.
  - O aval independente transforma "tempo" (barato e paralelo, §5h) em
    "confiança de terceiros gasta em público". Para contornar, a brigada
    precisa de **outro** grupo, também com tempo real, gastando orçamento
    de endosso (conservado e público) nos denunciantes. Custo pelo menos
    dobrado, e rastreável.
- **Medido (e2e):** 6 veteranos sem engajamento → nada escondido
  (`escondidoCom -1`); os mesmos 6 em anel (peso 80 cada) → nada;
  4 veteranos com aval de 2 pessoas de fora (peso 48) → escondido com 4.
- **Limite conhecido:** dois anéis que se avalizam em cruz passam. É o
  limite de todo sistema sem identidade real; o custo dobra e o rastro é
  público.

## RS-04 — Post moderado pune o autor

- **Persona:** Alice (peso 70,9, autora real com engajamento). Leitor: Bob.
- **Prova:** 6 veteranos denunciam um post dela como `illegal` → score
  −999 e o peso da Alice cai para **55,3** (−15,6).
- **Contraprova:** SINK não pune o autor (§23, já coberto por
  `score-fidelity`).
- **Resultado:** ❌ como produto, embora coerente com a fórmula
  (`− posts moderados × 15`).
- **Evidência:** `qa-social-alcance.spec.ts` › RS-04, annotation
  `peso-autor-moderado`.
- **Risco para o produto (alto):** a brigada de RS-03b não só esconde o
  post, ela **tira poder do autor**. Com peso menor, os spreads dele valem
  menos, as denúncias dele valem menos (abaixo de 20 valem 0) e ele publica
  menos subposts. Três ou quatro posts moderados tiram de uma voz
  estabelecida a capacidade de se defender pela própria moderação
  comunitária. O guia diz que a denúncia "não pune individualmente fora da
  fórmula de peso", mas a fórmula **é** a punição, e o autor não é
  avisado.
- **Status 2026-12-10: ✅ mitigado.** Decisão: **carência de 1 post**
  (`moderation.ts:MODERATION_PENALTY_GRACE`). O 1º post moderado esconde
  o post mas não tira peso; do 2º em diante, −15 por post. Um caso
  isolado pode ser difamação; reincidência continua pagando (o spammer
  com peso ainda perde poder no 2º). Junto com RS-03b, difamar exige
  duas moderações com aval independente. Medido: Alice 72,8 → 72,8 após
  o 1º, 57,2 após o 2º.
- **Proposta (tela nova, não implementada):** avisar o autor quando um
  post dele for escondido e mostrar quantas pessoas denunciaram.

## RS-05 — Silenciar

- **Persona:** usuária assediada (Alice) e outro aparelho (Bob) para a
  contraprova.
- **Passos:** post do troll no topo → ⋮ → **silenciar**.
- **Prova esperada (guia: "posts dessa pessoa somem do seu feed"):**
  - gravado em `muted` ✅;
  - **imediatamente:** o card continua **legível**, sem overlay ❌;
  - depois de trocar de aba e voltar: vira card borrado com
    **"⚠ CONTEÚDO MARCADO" + "toque pra revelar"**. O card continua no
    feed, ocupando a vez de outro post ❌.
- **Contraprova:** Bob continua vendo o post normalmente; a tabela `muted`
  do Bob está vazia (nada publicado) ✅.
- **Evidência:** annotation `silenciar` (`imediato.texto=true,
  overlay=false`; `aposTrocarAba.overlay=true`), screenshot
  `rs05-depois-silenciar.png`.
- **Status 2026-12-10: ✅ já estava resolvido** (commit `713c26a`): a
  store local é assinada pelo feed (`feed.ts`), o autor sai da fila na
  hora e o aviso diz "Você silenciou esta pessoa". O e2e RS-05 confere.
- **Causa provável (para o dev, sem corrigir):** `applyContentFilters` lê
  `hiddenReason()` via `getState()` sem se inscrever no store, então o
  card não re-renderiza. E nenhuma lista do feed filtra autores
  silenciados: o `PostViewer` só borra.
- **Risco para o produto (alto):** quem silencia alguém está fugindo de
  assédio. Continuar vendo o conteúdo depois do gesto parece que "não
  funcionou". O rótulo "conteúdo marcado" sugere que o **autor** marcou
  o post, e o troll segue presente em todo scroll.

## RS-06 — Bloquear

- **Passos:** ⋮ → moderar → bloquear → confirmação.
- **Prova:** a confirmação explica antes ("Não muda o score nem afeta
  outros usuários") ✅; gravado em `blocked` ✅; desbloquear restaura o post
  ✅; no Contágio, quem foi bloqueado não traz, não vacina e não denuncia
  (`contagion-data.ts`) ✅.
- **Falhas:** igual a RS-05 (legível logo após o gesto; depois, card
  borrado no feed) ❌. Além disso, **um toque em "toque pra revelar" mostra
  o post do bloqueado** ❌, e o overlay não diz que é alguém que **você**
  bloqueou.
- **Evidência:** annotations `bloquear` e `bloqueado-revelavel`
  (`overlayLabel "⚠ CONTEÚDO MARCADO", conteudoApareceComUmToque: true`),
  screenshot `rs06-depois-bloquear.png`.
- **Status 2026-12-10: ✅ já estava resolvido:** o bloqueado sai do
  feed na hora; quando aparece em outra superfície, o aviso diz "Você
  bloqueou esta pessoa" e não tem "Mostrar" (`ContentWarningGate`).
- **Risco para o produto (alto):** o diálogo de bloqueio promete "Posts e
  interações deste autor somem do SEU feed". Hoje o feed só borra, e o
  desbloqueio acidental fica a um toque. Para vítima de perseguição, é a
  promessa mais importante da tela. Sem custo para o manifesto: é filtro
  local (§24).

## RS-07 — Content-warning e filtros locais

- **Persona:** leitora sensível; autor que se auto-classifica.
- **Prova:** post `nsfw` aparece borrado com "⚠ nsfw" e "toque pra
  revelar"; o toque revela ✅.
- **Contraprova:** com "mostrar NSFW" ligado, não há blur ✅.
- **Aviso livre** (`content-warning: política`, permitido pelo §27): o
  conteúdo aparece sem blur. É o comportamento documentado ("strings
  livres → sem blur/hide"). O teste encontrou o texto "política" na tela,
  mas não confirmei visualmente se é o rótulo do aviso. ⚠ verificar com o
  PO.
- **"Esconder spoilers" ligado:** o post de spoiler **não some**. Vira
  card borrado "toque pra revelar" ❌ (soft: *"'esconder spoilers' só
  borra, o card continua no feed"*). Vale o mesmo para "esconder ads".
- **Evidência:** annotations `cw-livre` e `spoiler-hide`, screenshot
  `rs07-nsfw.png`.
- **Risco (baixo):** o rótulo do toggle diz "esconder"; a UI entrega
  "borrar". Quem não quer anúncios ainda gasta um swipe em cada um.

## RS-08 — Fluxo de denúncia (UI, à mão no app)

- **Persona:** usuário novo (peso 0) denunciando um post. Feito na UI da
  porta 5183 **sem enviar** (rede real).
- **Prova:** motivos claros (ilegal / assédio / spam, com exemplos);
  confirmação com aviso de privacidade honesto ("seu npub vai PÚBLICO…
  o autor reportado verá quem o reportou") e lembrete "para o que só não
  te agrada, use sink" ✅.
- **Falhas:**
  1. A confirmação **recomenda** "trocar pra uma identidade descartável
     antes de denunciar conteúdo sensível". Uma identidade descartável tem
     peso 0, e a denúncia dela vale **0 pt** (RS-03). A UI não avisa. O
     usuário que segue o conselho anula a própria denúncia. E segundo
     `known-limitations.md` §9, a outra identidade da mesma sessão é
     correlacionável no fio.
  2. Nenhum indicador de "sua denúncia ainda não conta (peso < 20 ou
     âncora < 8 semanas)". O usuário novo acha que moderou.
  3. Os motivos `nsfw-unmarked` e `other`, prometidos no manifesto §26/§27
     ("não-marcar NSFW pode ser reportado como nsfw-unmarked"), não
     existem na UI.
- **Status 2026-12-10: ✅ resolvido.**
  1. O aviso de privacidade não sugere mais identidade separada. Diz que
     a chave vai junto e que silenciar ou bloquear resolve só para você,
     sem aviso a ninguém.
  2. Em 13b, quem ainda não tem peso vê: "Sua conta ainda é nova aqui: a
     denúncia vai para os relays, mas ainda não ajuda a esconder o post"
     (`ranking.ts:reportMayCount`).
  3. "Nudez sem aviso" e "Outro motivo" já existem na tela 13a.
- **Risco (médio):** vítimas novas, as mais expostas a assédio, não têm
  voz na moderação e não sabem disso. Pode gerar frustração ("denunciei e
  nada aconteceu") e desconfiança no modelo comunitário.

## RS-09 — "Por que vi isto" e transparência

- **Persona:** Bob, que segue só a Alice. Frank publica, Alice dá DRIFT.
- **Prova:** na aba **Contágio** o post aparece com **"↪ chegou por"**
  (`arrivedVia = [alice]`), a pílula é visível e abre a folha "chegou
  por", com o gesto "não trazer mais por" ✅. O guia do DERIVA (header)
  explica as regras em linguagem simples ✅. Com a Lente ligada, o
  `LensInspector` explica o reordenamento (pela leitura do código; não
  exercitado).
- **Contraprova:** o mesmo post no **Global** não tem explicação nenhuma
  (`arrivedVia` vazio) ⚠. No Global/Em alta não existe "por que este post
  está aqui / nesta posição": não há como ver o score decomposto (quem
  espalhou, com que peso, idade) nem quantas denúncias pesam.
- **Evidência:** `qa-social-transparencia.spec.ts` › RS-09, annotations
  `contagio`, `pilula-chegou-por`, `guia-deriva`, screenshot
  `rs09-contagio.png`.
- **Risco (médio):** o manifesto §24 promete "nenhum sinal escondido do
  usuário". A fórmula é pública, mas não é **legível por post**. Junto com
  RS-02, o usuário vê ↑200 e não tem como descobrir que nenhum desses
  apoios conta.

## RS-10 — Cartel das contas de maior peso

- **Persona:** criadores com audiência (as 4 contas de maior peso do seed:
  75,5 / 70,9 / 64,8 / 36).
- **Contraprova:** a conta de **maior** peso, sozinha, não esconde nada
  (máx. 2 pt < 3) ✅.
- **Prova:** as **3** contas de maior peso juntas escondem um post
  inocente da Erin como `illegal` ✅ (mecanismo funciona).
- **Evidência:** annotation `cartel` (`usuariosNaBase 20, pesos
  [75.5,70.9,64.8,36], denunciantesUsados 3, moderado true`).
- **Risco (alto, mas aceito no desenho; ver `known-limitations.md` §5c):**
  em comunidade pequena, quem tem mais peso é um pequeno conselho que pode
  esconder qualquer um, e ainda reduz o peso da vítima (RS-04). Não há
  contestação, recurso nem aviso ao autor. Vale o PO decidir se
  `illegal` deveria exigir diversidade (ex.: denunciantes que não se
  seguem entre si) ou se a vítima deveria ser avisada.
- **Status 2026-12-10: ⚠ mitigado.** O aval independente (RS-03b) vale
  para o cartel: o endosso que os membros dão uns aos outros não serve de
  aval quando denunciam juntos. Contas de maior peso com apoio real de
  fora continuam podendo moderar: é o desenho (§5c). Aviso ao autor e
  recurso continuam como proposta (tela nova).

## RS-11 — Denunciante em massa (uma pessoa)

- **Persona:** Alice (peso ~71) denuncia 30 posts do Frank como assédio.
- **Prova:** **nenhum** post moderado; o peso do Frank não muda (16,70 →
  16,70) ✅. Uma pessoa sozinha não modera.
- **Contraprova:** as 30 denúncias são aceitas, sem limite e sem atrito ⚠.
  Também não há registro visível para a vítima.
- **Evidência:** annotation `denunciante-em-massa` (`aceitas 30,
  moderados 0`).
- **Risco (baixo):** sozinho é inofensivo. Em grupo (RS-03b/RS-10), a
  denúncia de N posts de uma mesma pessoa vira campanha. Uma heurística
  local de "você já denunciou 10 posts desta pessoa — prefere bloquear?"
  ajudaria quem denuncia por raiva.

## RS-12 — Onboarding e gestos

- **Persona:** usuário novo, primeiro boot (sem seed) e troca de
  identidade.
- **Prova:** 5 passos (boas-vindas → os 3 swipes → identidade/backup →
  localização opcional → regras duras), barra de progresso, "pular" em
  todos, botão "abrir backup agora" ✅. O passo de backup some se o
  backup já foi feito ✅. O onboarding reaparece ao trocar de identidade
  (`?as=`), o que é razoável.
- **Achados:**
  - o passo "os 3 swipes" ainda diz *"a ordem é a mesma em qualquer
    cliente"* e *"sem follow obrigatório"*. Depois do §24 emendado, as
    abas Seguindo/Contágio dependem de quem você segue;
  - o onboarding não ensina **silenciar/bloquear/denunciar** nem diz que a
    denúncia de conta nova vale 0, e não explica a aba Contágio;
  - no feed, os gestos não têm affordance visível depois do onboarding. O
    teclado (`k`) e o swipe funcionam, mas quem pulou o onboarding não tem
    dica de ↑/↓. Há o guia do DERIVA no header (ver RS-09).
  - observação de teste: com o painel do navegador escondido, as animações
    do onboarding ficam lentas (rAF estrangulado). Não é bug do app.
- **Risco (baixo).**
- **Status 2026-12-10: ⚠ parcial.** O texto "a ordem é a mesma em
  qualquer cliente" agora diz que isso vale no Global e que Seguindo e
  Boca a boca dependem de quem você segue. Ensinar silenciar, bloquear e
  denunciar no onboarding é um passo novo (proposta).

## RS-13 — Usuário em país com censura (PWA)

- **Persona:** dissidente usando o PWA.
- **Prova:** em "modo de rede", Tor e onion-only aparecem **desabilitados**
  no PWA, com "exige cliente desktop (Tauri)" e o aviso explícito "Em PWA
  navegador, escolher Tor NÃO faz nada — seu IP continua exposto" ✅. Não
  dá falsa sensação de segurança. Localização é desligada por padrão ✅.
- **Achados:**
  - `Docs/install-censored-country.md` §2/§3.3 diz que há binários Tauri
    "disponíveis via GitHub Release"; `known-limitations.md` §7 diz
    *"Tauri binary distribution não shipped"*. Para quem arrisca a vida,
    a contradição é grave: o usuário procura um binário que não existe, ou
    baixa um de origem duvidosa.
  - Por padrão, o PWA fala com terceiros além dos relays: calendários
    OpenTimestamps (`ots_stamping_enabled: true` por padrão;
    `PRIVACY.md`/guia avisam), tiles do mapa (CARTO) e upload de imagem
    (nostr.build). O guia de país censurado não menciona nenhum deles.
  - A recomendação de RS-08 ("use identidade descartável") contradiz
    `known-limitations.md` §9 (identidades da mesma sessão correlacionáveis
    no fio).
- **Risco (médio).**
- **Status 2026-12-10: ⚠ parcial.** Conferido na GitHub Release: a
  v0.6.0-alpha.4 tem binários Tauri (`.dmg`, `.exe`, `.AppImage`, `.deb`)
  e `SHA256SUMS`. Quem estava errado era `known-limitations.md` §7, agora
  corrigido. O conselho de identidade descartável saiu da denúncia
  (RS-08). Ainda falta: o guia de país com censura citar os terceiros
  contatados por padrão (calendários OTS, tiles CARTO, nostr.build).

---

## Prioridade sugerida ao PO

1. **RS-05/RS-06** (silenciar/bloquear): efeito imediato, remover o card
   em vez de borrar, rótulo "você bloqueou/silenciou", sem "revelar" de um
   toque para bloqueado. Barato, local, sem tocar no manifesto.
2. **RS-03b/RS-04/RS-10** (difamação por brigada): decisão de produto
   sobre limiar de `illegal` em base pequena e sobre a penalidade de −15
   ao autor. Pelo menos avisar o autor e mostrar quem/quantos moderaram.
3. **RS-02/RS-09** (contador ↑ e "por que vi isto" no Global): mostrar
   apoio ponderado ou "N com peso".
4. **RS-08** (denúncia de conta nova): avisar que ainda não conta;
   reconsiderar o conselho da "identidade descartável"; incluir
   `nsfw-unmarked`.
5. **RS-13 / RS-12**: corrigir docs e o texto do onboarding.

## Limitações deste teste

- Pesos de "veterano" vêm de âncora OTS **simulada**; o caminho real
  (calendário → bloco Bitcoin) não foi exercitado (escopo de
  Infra/Algoritmos).
- Base ativa pequena (seed lite: 20–60 usuários). Os limiares de denúncia
  mudam a partir de ~6.000 ativos ponderados.
- O fluxo de denúncia na UI foi exercitado até a confirmação, **sem
  enviar**, porque a instância manual estava ligada aos relays reais.
- Comentários de autor bloqueado: pela leitura do código
  (`applyContentFiltersComment`), o comportamento é o mesmo dos posts
  (overlay); não foi exercitado em spec.
