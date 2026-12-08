# Redesign v3.1 — plano de implementação em levas

Fonte: de-para v3.1 (48 itens, canvas "drift · redesign"). Já no app (PR #7): os 8 itens `c` (comportamento) e a paleta Claro/Escuro.
Faltam 32: 24 redesenhadas (`r`), 4 novas (`n`), 4 que mudam de lugar (`v`).

Cada leva é um branch e um PR, empilhado sobre a anterior. Cada item sai com teste de prova (faz o que deve) e contraprova (não faz o que não deve).

## Ordem e motivo

| Leva | Conteúdo | Itens do de-para | Por que nesta ordem |
|---|---|---|---|
| 0 · Base visual | Fontes Inter, Inter Tight, IBM Plex Mono (locais); ícones de linha 2 px e símbolo; tokens `surf2`, `line`, `red`; primitiva de folha (Sheet) com foco preso e devolvido | F112, F115 | Tudo depende disso; sem a base, cada tela inventaria a sua |
| 1 · Feed e navegação | Cabeçalho com wordmark; abas Global · Seguindo · Em alta · Boca a boca (44 px, role=tab); barra de 5 (Início, Mapa, Novo, Atividade, Perfil); trilho Drift/Sink/Conversa; pílula de alcance e "Chegou por"; carregando, vazios, fim da aba; deep link | F15–F17, F19–F24, nav, alcance | É a tela que todo mundo vê primeiro |
| 2 · Post | Folha 02a (substitui o leque); Silenciar/Bloquear com consequência; Apagar post (kind 5); aviso de conteúdo 01d; "Por que está aqui"; "Ver no mapa" | F31–F37, F40–F41, F44–F46, apagar | Ações do post usam a folha da leva 0 |
| 3 · Abertura e primeiros passos | 14a/14b abertura com checks só após 8 s; 14c erro + 14f apagar em 2 passos; 14d outra aba; 11a–d primeiros passos; 17b um cartão de sugestão por vez | F01–F07, F87, F88, F111 | Primeira impressão; independente das telas internas |
| 4 · Conversa e publicação | 03a conversa em tela própria; 04a novo drift (partes, prévia, avisos em português, pílulas de identidade e local, 04b); 12 fila de reenvio | F50, F55–F56, F63–F78 | Fluxos de escrita, dependem da folha e dos ícones |
| 5 · Mapa, caminho, atividade | 05 mapa (Global · Este post · Sua rede, K≥3); linha do tempo; 06 caminho; 08 atividade | F57–F62, caminho, atividade | Telas novas e as mais pesadas; reusam 1 e 2 |
| 6 · Perfil e ajustes | 07a/07b perfil; 16d editar; 09 ajustes em grupos; 10a/10b/10c rede e chave; 16a–c lente, listas, avisos; limpar posts; 13a–c denúncia | F79–F86, F89–F108, F110, F38–F39 | Menos uso diário; muitas telas de lista que reaproveitam tudo |

## Regras que valem para todas
- Vocabulário: ações Drift e Sink; resultado "espalharam"; "Contágio" nunca aparece em texto público; nenhum número de sink na tela; nenhum placar final.
- Tudo local: fontes empacotadas, mapa sem tiles externos, nada da lente sai do aparelho.
- 44 px de alvo mínimo, foco visível, reduced-motion respeitado.
- Commits com `git commit -s`, conta EduardoFerr.
