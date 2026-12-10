# Rodada 3: mapa de volta, moderação e tamanho do app (dezembro de 2026)

Rodada aberta depois da mescla do PR #13. O pedido foi resolver o que ficou aberto e trazer de volta o mapa open source que mostrava por onde os posts se espalhavam (a malha viral).

## Mapa com a malha viral

**O que aconteceu.** Na v3.1, dois commits trocaram o mapa MapLibre + deck.gl por um desenho SVG local. O b1c1100 tirou o MapOverlay, e o f88bee5 apagou o SpreadMap, as dependências e o campo de tiles. Essa troca não tinha sido pedida.

**O que voltou:**
- **Vista mapa da tela Mapa v3.1:** é o MapLibre com os arcos do deck.gl de novo. Os arcos aparecem conforme a linha do tempo avança. "Este post" mostra a cascata do post, e "Sua rede" mostra os Drifts de quem você segue ou os Drifts em posts dessas pessoas.
- **Lista e k-anonimato:** a vista lista continua igual. O k-anonimato (K = 3) vale também para as pontas dos arcos: cidade com menos de 3 pessoas aparece como o estado.
- **Desenho local como reserva:** o SVG aparece, com um aviso discreto, quando não há WebGL, quando os tiles falham ou demoram, quando o contexto WebGL se perde, quando o aparelho está offline ou quando o código do mapa não baixa.
- **Tiles:** o padrão é CARTO, escuro ou claro conforme o tema, com os créditos OSM/CARTO visíveis. O botão "tiles externos" abre Ajustes › Mapa.
- **Ajustes › Mapa › Mapa de fundo:**
  - "Sem mapa externo": com essa opção, nada é pedido à CARTO e o MapLibre nem é baixado.
  - "Seu servidor de tiles": aceita só https com {z}, {x} e {y}.
- **Reduzir movimento:** os arcos já aparecem completos, sem animação.
- **Peso:** o MapLibre e o deck.gl só baixam quando o Mapa abre, e o arquivo principal não cresceu.

## Moderação (riscos RS)

O status completo de cada risco está em `qa-redes-sociais.md`. Em resumo:

- **RS-02, prova social falsa (resolvido).** O "N espalharam" conta só quem tem um Drift que vale no score: peso ≥ 4 e 2 semanas de âncora, a mesma regra do voto. Vale para o card, as miniaturas do Perfil, o Caminho, "Este post" e a malha do Mapa. Uma fazenda de 200 contas novas mostra 0.
  - **Efeito colateral:** o Drift de uma conta nova só entra no contador depois de 2 semanas.
  - **Fora da regra:** a Atividade, que só o autor vê, ainda conta todo mundo.
- **RS-03b, brigada de veteranos (resolvido).** Uma denúncia só conta se quem denuncia recebeu aval independente: Drift ou comentário de pelo menos 2 pessoas que não denunciaram o mesmo post, somando ≥ 4 pontos.
  - **Resultado:** 6 veteranos só com tempo não escondem nada, e o mesmo grupo se avalizando em anel também não. Contraprova: 4 denunciantes com aval de fora escondem o post.
  - **Limite conhecido:** dois grupos que se avalizam em cruz ainda passam.
- **RS-04, punição do autor (mitigado).** O primeiro post moderado é escondido mas não tira peso do autor. A partir do segundo, tira 15 por post.
- **RS-05, RS-06 e RS-07:** já estavam corrigidos. Os testes agora são asserts normais, não `expect.soft`.
- **RS-08, fluxo de denúncia (resolvido).** O app não recomenda mais uma conta descartável, que tem peso 0. Quem ainda não tem peso vê "ainda não ajuda a esconder o post".
- **RS-12 e RS-13 (parcial).** O onboarding e as limitações conhecidas foram corrigidos.
- **Ainda abertos, porque pedem tela nova:**
  - RS-01, partida a frio;
  - RS-09, mostrar quem espalhou e com que peso;
  - RS-11, atrito para quem denuncia em série;
  - avisar o autor quando um post dele é moderado.

## Tamanho do app

O arquivo principal caiu de 282 KB para 217 KB (de 94 KB para 73 KB com gzip). Com tudo junto, ficou em 217,3 KB. O limite de 250 KB voltou a ser limite duro.

O que passou a carregar sob demanda:
- as folhas do post;
- a Fila;
- a legenda do mapa;
- as telas de onboarding;
- a derivação do alcance;
- o pipeline de eventos, que começa a baixar junto com a conexão aos relays.

O Lighthouse local não piorou: performance entre 85 e 87, CLS 0,001.

## Outros

- **Canvas de design:** o 17g mostra o Publicar bloqueado, com "Tentar de novo" e "Tirar foto" ao lado.
- **Worktrees antigas:** as 16 foram removidas. Todas estavam limpas, e os branches continuam existindo.

## Testes com tudo junto

- **`npm test`:** 2978 passam e 0 falham.
- **`npm run test:a11y`:** 120 de 120.
- **lint, eslint e build:** passam.
- **e2e completo, partindo do cache frio do Vite:** 101 passam, 0 falham e 5 são pulados.
- **Dois problemas que eram só do ambiente de teste, também corrigidos:**
  - O servidor de desenvolvimento descobria o `workbox-window` tarde e recarregava a página no meio do teste. Agora o pacote é pré-empacotado.
  - A spec de boot com OPFS tinha a porta 5173 fixa. Agora usa o servidor da config.

## O que não foi testado

- O mapa com tiles CARTO reais e em celular de verdade. No e2e, os tiles foram simulados.
- A abertura das folhas por toque num celular real.
