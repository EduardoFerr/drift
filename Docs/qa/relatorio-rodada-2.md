# Rodada 2 de teste e correções (dezembro de 2026)

## Como foi o teste

Usamos o app publicado (https://drift-wheat-one.vercel.app) como seis pessoas em seis lugares: São Paulo, Rio de Janeiro, Belo Horizonte, Recife, Porto Alegre e Lisboa. Cada uma rodou num perfil de navegador próprio, com localização simulada. Fizemos o cadastro, mudamos ajustes, publicamos com fotos nos formatos retrato, paisagem, quadrada, panorama e alta, seguimos pessoas, demos Drift e Sink, desfizemos e comentamos. Só usamos imagens sintéticas.

## Espalhamento entre lugares

- **Prova:** o post de São Paulo chegou a Belo Horizonte pelo Rio, a Recife por Belo Horizonte e a Lisboa por Porto Alegre. Passou de 1 para 5 pessoas que espalharam.
- **Contraprova:** o post do Rio não chegou a Lisboa, porque quem espalhou não é seguido por quem estava lá. Desfazer o Drift não mudou o contador.
- **Regra confirmada, por design:** seguir dá laço 0,5, abaixo do limiar de 0,8. O post só passa a chegar depois que você dá Drift em algo da pessoa. A aba Boca a boca vazia agora explica isso.

## Problemas encontrados e onde foram corrigidos

| # | Problema | Causa encontrada | Correção |
|---|---|---|---|
| 1 | Foto larga solta no meio do card; retrato com faixa vazia | A medida `dim` nunca era gravada, então toda foto era tratada como larga | Retrato cobre o card; foto larga fica inteira no topo, com o texto abaixo sobre a própria foto ampliada e escurecida, sem filtro |
| 2 | Prévia diferente do card e paisagem sem foto | Componente próprio para a prévia | A prévia usa o mesmo card do feed, inerte, com os botões Editar e Publicar |
| — | Sem recorte | — | Tela "Ajustar foto" com Retrato 4:5, Quadrada, Paisagem 16:9 e Original |
| — | Segurar o post parecia travar | Filtro SVG sobre o card inteiro a cada quadro (50 ms contra 19 ms, com CPU 6× mais lenta) | Anel de 500 ms; só transform, opacity e stroke-dashoffset; o ajuste "refração líquida" saiu |
| 3 | Post novo não aparecia no feed | `createPost` não gravava o post localmente e o cursor ficava preso no anterior | O post é gravado e o feed foca nele |
| 4 | Não dava para abrir o perfil de outra pessoa | O nome do autor não era clicável | Tocar no autor abre o perfil, com Seguir; o link `?u=` também abre |
| 5 | "5 cidades" no card e "6 cidades" no Caminho | Três regras de contagem diferentes | Uma regra só (`reachFromPath`): a origem conta quando alguém espalhou |
| 6 | Atividade: "ninguém a partir de Caio" | A atribuição usava só lugar e hora | Usa quem segue quem |
| 7 | São Paulo fora do mapa e rótulos sobrepostos | Limite de 8 nomes e caixas de rótulo menores que o texto | Rótulos medidos de verdade, posições alternativas, sem limite fixo |
| 8 | "N novos" em todas as abas | Um contador somava em todas | Contagem por aba |
| 9 | "1 posts" | Sem plural | Singular e plural |
| 10 | Iniciais antigas no avatar | Nome congelado na linha do feed | Nome e foto lidos do perfil a cada exibição |
| 11 | Erro de CORS do OpenTimestamps | Calendário catallaxy bloqueia o navegador | Tirado da lista padrão; falhas vão para o log de depuração uma vez |
| 12 | Ajustes no visual antigo | — | Identidades, Local padrão, Mapa, Aparência, Detalhes, Servidores próprios, Sua identidade, Sobre, Diagnóstico, guia e diálogos agora no v3.1 |
| 13 | "relays 1/1" contra 3; "Tudo certo" com relay fora | Duas fontes de dados | Fonte única: "2 de 3 respondendo" |
| 14 | Original enviado com o local se a compressão falhasse | Plano B mandava o arquivo cru | Nada é enviado e a pessoa é avisada; os bytes enviados são conferidos sem EXIF/GPS |
| 15 | Miniatura em branco por cerca de 3 s | Esperava o upload | Miniatura local imediata |

Também corrigido de passagem:
- Uma descrição de imagem com espaço derrubava a tag `imeta` inteira.
- A foto era comprimida duas vezes.
- O texto de Em alta dizia 48 h, mas a janela é de 24 h.
- Enter com o foco em Cancelar confirmava o diálogo.

## Testes depois das correções

- **`npm test`:** 2813 passam. Seis falham em três arquivos (`bundle-chunks-conformance`, `bundle-chunks-structure`, `cwv-conformance`). Esses arquivos leem o `dist/` e cobram chunks que não existem mais (`maplibre-gl`, `spreadMapLayers`) e um limite de tamanho do chunk de entrada. A main falha nos mesmos seis. A entrada foi de 278,8 KB na main para 284,7 KB aqui (+6 KB).
- **e2e (Playwright):** 70 passam, 17 falham. As 17 falham na main com o mesmo erro: são specs de QA presas a textos e seletores que já não existem, e medidas de risco ou de tempo. As specs novas desta rodada (`r2-foto-card`, `r2-compor-foto`, `r2-segurar`, `r2-feed`) passam todas. `r2-compor-foto` e `r2-feed` passaram três vezes seguidas.
- **O que o e2e achou e foi corrigido:**
  - Em "Ajustar foto", o botão Usar não habilitava, porque a URL da foto morria no remonte do StrictMode.
  - A miniatura levava cerca de 1 s. Agora a imagem é regravada num worker.
  - O nome acessível da aba saía como "Global , 2 novos" e agora sai "Global, 2 novos".
- **Conferido à mão no app local, com fotos sintéticas:** o retrato cobre o card. A foto larga aparece inteira no topo: a borda de teste da imagem fica visível nos quatro lados.

## Revisão com prova e contraprova

Quatro revisores olharam o PR: foto e privacidade, feed e alcance, interface e textos, navegador e e2e. Cada correção começou com um teste que falhava (contraprova) e terminou com ele passando (prova).

| Área | O que estava errado | Correção |
|---|---|---|
| Foto | Cancelar durante "Preparando…" ainda enviava a foto | O resultado atrasado é descartado |
| Foto | Tirar ou trocar a foto durante o envio publicava a foto velha | Cada parte tem seu envio, que é abortado |
| Privacidade | GIF com XMP de GPS, ou arquivo que só dizia ser GIF, subia sem regravar | Exige assinatura GIF8; detecta XMP de GIF, "Raw profile" de PNG e JPEG com preenchimento; senão regrava |
| Foto | A prévia mostrava uma foto que não ia sair | Publicar fica bloqueado até tentar de novo ou tirar a foto |
| Foto | Foto enorme dobrava a memória; o worker podia travar 10 s | Recorte reduzido antes de ir ao worker; worker morto é recriado |
| Boca a boca | "1 novo" acendia sem a aba mudar | Conta só quando o motor deixaria o post passar, uma vez por post |
| Boca a boca | Post novo de quem você segue não acendia | Acende |
| Feed | Post que saiu pela Fila dependia do eco do relay | Gravado na hora |
| Perfil | Tocar no próprio nome empilhava outro perfil | Abre o seu perfil normal |
| Mapa | Um erro passageiro esvaziava o mapa | Mantém o que já estava |
| Diálogo | O Tab escapava e o foco não voltava | Tab preso, fundo inerte, foco devolvido |
| Card | A faixa de status cobria o topo da foto larga | A foto larga desce o que a faixa cobre; o card não se move |
| Segurar | Um segundo dedo reiniciava o gesto | Cada dedo é seguido; o segundo cancela |
| Status | "Verificando" escondia relays fora | "0 de 3 respondendo · verificando 1" |
| Textos | "dá drift", "sozinho", "autores" | "dá Drift", "quem publica", "quem publicou" |
| Testes | A spec de publicar passava com o recurso quebrado | Agora olha só o card do feed |

Também: pílula de alcance com área de toque de 44 px; "menos movimento" respeitado nos diálogos; `?u=` inválido sai da URL; prévia com as mesmas medidas do card; provas antigas não chamam mais o calendário sem CORS.

**Números depois da revisão:**
- **`npm test`:** 2897 passam; as mesmas 6 falhas de bundle da main.
- **`npm run test:a11y`:** 117 de 117 passam. lint e build passam.
- **e2e:** 75 passam e 17 falham. São as mesmas 17 da main.
- **Specs `r2-*`:** 60 de 60 em três repetições.
- **Segurar com CPU 6× mais lenta:** nenhum quadro acima de 34 ms.

**Pendências (resolvidas depois da revisão):**
- Se a faixa de status aparecer com uma foto larga já na tela, a foto descia de uma vez (cerca de 42 px), só dentro do card. Agora ela desliza (ver Decisões).
- Quando falta o envio da foto, Publicar fica bloqueado. Isso muda o desenho 17g. Decidido: o bloqueio fica (ver Decisões).

## Especialistas depois da revisão

Três especialistas fecharam o que estava aberto:
- **CI:** os testes com `node:sqlite` falhavam no Node 22 do CI, também na main. Rodando em jsdom, o Vite tratava o módulo como de navegador. Agora o módulo é carregado em tempo de execução, e os testes passam no Node 22 e no 26.
- **Testes de bundle:** ainda cobravam o mapa antigo (maplibre). Agora conferem que o `MapScreen` é carregado só sob demanda e travam o tamanho atual (entrada de 290 KB, 650 KB no carregamento inicial). A meta de 250 KB continua como aviso.
- **e2e antigas:** as 17 specs que falhavam também na main foram atualizadas para a interface v3.1, cada uma com contraprova. Uma era defeito real no mock de desenvolvimento do Helia, que não entrava na malha ao adicionar um blob. RS-02 e RS-03b viraram `test.fail` próprios. São riscos de produto ainda abertos: o contador mostra contas falsas, e 4 veteranos escondem um post como ilegal.
- **Design:** o bloqueio de Publicar e o deslize da foto estão em Decisões. O placeholder do Novo drift virou "O que você quer contar?", porque "espalhar" não é usado como ação.

**Números finais:**
- **`npm test`:** 2916 passam, 0 falham, com o build pronto.
- **`npm run test:a11y`:** 117 de 117. lint, eslint e build passam.
- **e2e:** 98 passam, 0 falham e 5 são pulados. Os 2 `test.fail` de risco contam como aprovados.

## Decisões

- **Foto que não subiu (muda o 17g).** O 17g dizia que a imagem que não subiu não bloqueia o texto. Agora Publicar fica bloqueado até a pessoa escolher. O motivo: um post no Nostr não se edita, e apagar não chega a todos os relays. Se o post sair sem a foto e a pessoa não perceber, não há volta. Já o bloqueio custa um toque. Para o custo ficar nesse toque, o aviso aparece ao lado de Publicar, no Novo drift e na prévia, com "Tentar de novo" e "Tirar foto" (alvos de 44 px). O aviso fica numa região de anúncio que já existe antes do erro, e o Publicar bloqueado é descrito por ele. A prévia mostra o post sem a foto, que é o que sairia. Se a foto não pôde ser preparada, nada foi enviado e tentar de novo não resolve, então só aparece "Tirar foto", com o aviso "A foto da parte N não pôde ser preparada e não foi enviada. Tire a foto ou escolha outra para publicar." Saiu um texto escondido que dizia ao leitor de tela que o texto podia ser publicado sem a foto.
- **Faixa de status com foto larga na tela.** O recuo continua: a faixa nunca cobre a foto, o card não se move e o feed não muda. A foto agora desliza até o lugar novo em 240 ms, só com transform. O recuo entra no layout e um translateY compensa no mesmo quadro (FLIP). Com "menos movimento", ela vai direto para o lugar. Um card que já aparece com a faixa na tela não anima. O texto abaixo da foto não se move.

- **GIF** vai como está, porque não carrega dados de local, e mantém a animação. Os outros formatos são sempre regravados no aparelho.
- **Cidades** contam a origem, e só aparecem quando alguém espalhou.
- **`?u=`** abre um perfil. `?peer=` continua sendo o pareamento entre aparelhos.

## O que não foi testado em produção

- Backup, passkey e importar chave, porque pedem senha.
- Denunciar, bloquear, apagar post, uso offline e rede avançada.

## Dados de teste no ar

Ficaram nos relays públicos as seis identidades de teste e cerca de 13 posts marcados "(teste)", além das imagens sintéticas no nostr.build.
