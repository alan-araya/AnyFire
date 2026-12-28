# AnyFire no GitHub: nome novo e README em três idiomas

27/12/2026 · [alan-araya/AnyFire](https://github.com/alan-araya/AnyFire), `README*.md`, `docs/fire-physics-behind*.md`

## O que entrou na `master`

O [PR 9](https://github.com/alan-araya/AnyFire/pull/9) foi aprovado e mesclado, com dois commits e 669 arquivos: o addon com as
nove cenas e o menu ([entrada do dia 22](2026-12-22-anyfire.md)) e a explosão refeita ([dia 23](2026-12-23-explosao.md)). O
repositório também trocou de nome, de `game.godot-fire-simulation` para `AnyFire`.

Antes do merge, as nove cenas rodaram sem erro nos três renderizadores; o menu, o dragão e o corredor, no Forward+. O teste da
API passou nos três, num projeto vazio só com o addon.

## O documento do dragão mudou de nome

`docs/DRACARYS.md` virou `docs/fire-physics-behind.md`, e a versão em português foi junto. O título e a introdução acompanham o
nome novo. A cena continua se chamando Dracarys no menu.

Com isso, dois documentos ficaram com nomes parecidos. A diferença agora está escrita nos READMEs e no começo da própria página:

| documento | o que traz |
|---|---|
| [`fire-physics-behind.md`](../fire-physics-behind.md) ([português](../fire-physics-behind.pt-BR.md)) | a simulação grande por inteiro: o algoritmo em um minuto, o que queima, o corredor, como rodar, os presets e o custo |
| [`PHYSICS.md`](../PHYSICS.md) ([português](../FISICA.md)) | as equações, uma a uma, com imagens com e sem cada etapa; também em PDF |

## README em três idiomas

- **Inglês** e **português** já existiam e foram atualizados com o nome e os links novos.
- **Espanhol** é novo ([`README.es.md`](../../README.es.md)). Usa os mesmos nomes de cena e os mesmos termos do menu, que estão em
  `translations/es.po`. Os documentos da física não têm versão em espanhol, então ele leva aos que estão em inglês, e avisa.
- Os links de idioma subiram para logo abaixo do título. Antes ficavam depois dos selos.

## O link que ia quebrar

O GitHub redireciona o nome antigo do repositório, mas não um arquivo que mudou de nome dentro dele. Cada PDF da física apontava
para sete arquivos no endereço antigo, e um deles era o `DRACARYS.md`, que passaria a dar erro 404. O endereço em
`docs/fisica/gerar_pdf.py` foi trocado e os dois PDFs, refeitos: as mesmas 14 páginas, com o mesmo texto e a mesma imagem. Só os
links mudaram.

## Uma medida em aberto

Nos testes finais da explosão, a cena dos nove objetos em chamas caiu de 60 para uns 40 fps em três de oito execuções, com todas as
etapas da GPU cerca de um terço mais lentas. Duas cópias limpas, uma desta versão e uma do commit anterior, rodadas de forma
alternada, gastaram o mesmo tempo de GPU, então a queda não parece vir da explosão nova. A suspeita é outro programa usando a
placa, mas isso não foi confirmado.

A lição vale para qualquer medida daqui: entre execuções iguais o tempo de GPU chega a variar um terço. Para comparar duas versões,
alterne uma e outra em vez de medir cada uma de uma vez só.

## O que falta no AnyFire

- Testar em outra placa de vídeo e exportar para a web.
- Uma pessoa ouvir os sons: até aqui só uma IA julgou.
- As chamas 2D ignoram os sólidos, e as do Compatibility também: na cena da casa, uma delas passa pelo beiral do telhado.
- As partículas da explosão atravessam paredes: só conhecem o chão.
- A bola da explosão no Compatibility é mais lisa e mais opaca que a simulada.
