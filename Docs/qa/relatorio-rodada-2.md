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

## Decisões

- **GIF** vai como está, porque não carrega dados de local, e mantém a animação. Os outros formatos são sempre regravados no aparelho.
- **Cidades** contam a origem, e só aparecem quando alguém espalhou.
- **`?u=`** abre um perfil. `?peer=` continua sendo o pareamento entre aparelhos.

## O que não foi testado em produção

- Backup, passkey e importar chave, porque pedem senha.
- Denunciar, bloquear, apagar post, uso offline e rede avançada.

## Dados de teste no ar

Ficaram nos relays públicos as seis identidades de teste e cerca de 13 posts marcados "(teste)", além das imagens sintéticas no nostr.build.
