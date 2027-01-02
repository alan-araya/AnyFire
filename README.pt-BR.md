# 🔥 AnyFire

[English](README.md) · **Português (Brasil)** · [Español](README.es.md)

**Fogo simulado em tempo real para o Godot 4.8 e o three.js: é só pôr na cena que ele se mexe, ilumina, se espalha e queima as coisas**

[![Godot 4.8](https://img.shields.io/badge/Godot-4.8-478cbf?style=for-the-badge&logo=godotengine&logoColor=white)](https://godotengine.org/)
[![three.js](https://img.shields.io/badge/three.js-r188%20%C2%B7%20WebGPU-049ef4?style=for-the-badge&logo=threedotjs&logoColor=white)](web/anyfire/README.md)
[![Compute shaders](https://img.shields.io/badge/fluido-compute%20shaders-ac162c?style=for-the-badge&logo=vulkan&logoColor=white)](docs/FISICA.md)
[![MIT](https://img.shields.io/badge/licença-MIT-ff7a1a?style=for-the-badge)](LICENSE)
[![Feito com Claude Code](https://img.shields.io/badge/feito%20com-Claude%20Code-d97757?style=for-the-badge&logo=anthropic&logoColor=white)](https://claude.ai/code)

![Uma tocha em movimento, uma bola de fogo, uma explosão, um lança-chamas, uma casa em chamas e um dragão](docs/media/anyfire.webp)

**[Abra os exemplos no navegador](https://alan-araya.github.io/AnyFire/?lang=pt)**: nove cenas, um editor de perfis e as duas engines lado a lado, sem instalar nada.

Nada aqui é sprite nem animação pronta: cada chama é uma pequena simulação de fluido rodando na GPU. Ela fica para trás
quando você balança a tocha, contorna a coluna, ilumina a parede ao lado e põe fogo no caixote em que encosta.

Neste repositório:

- **o addon do Godot** ([`godot/addons/anyfire`](godot/addons/anyfire/README.md), em inglês): não depende de mais nada, licença MIT,
  14 prefabs prontos para copiar para o seu projeto;
- **o pacote para three.js** ([`web/anyfire`](web/anyfire/README.md), em inglês): os mesmos nós, prefabs, perfis e a mesma física no
  navegador;
- **nove cenas** que mostram os dois em uso, com menu em inglês, português e espanhol;
- **Dracarys**, onde tudo começou: um dragão numa simulação de 14 milhões de células e um corredor de castelo com dez
  tochas simuladas. [A física do fogo por trás do AnyFire](docs/fire-physics-behind.pt-BR.md) mostra como funcionam.

**Autor:** Alan Araya. Código produzido com o Claude, em sessões do Claude Code.

## Usar no Godot

1. Baixe [o repositório](https://github.com/alan-araya/AnyFire) e copie a pasta `godot/addons/anyfire` para a pasta `addons` do seu
   projeto.
2. Arraste um prefab de `addons/anyfire/prefabs` para uma cena 3D. Ele já queima ali mesmo, no editor.
3. Para adicionar à mão os nós do addon, como o `AnyFireBurnable`, ative o AnyFire em Configurações do Projeto → Plugins:
   com o plugin desligado, o Godot não mostra esses nós na janela de adicionar nó. Prefabs e código funcionam dos dois jeitos.

Não tem autoload nem compositor, e não precisa mexer na câmera. Por código:

```gdscript
# um fogo
var fogo: Node3D = preload("res://addons/anyfire/prefabs/campfire.tscn").instantiate()
add_child(fogo)

# queimar um objeto seu: ponha um nó AnyFireBurnable dentro dele e chame
$Caixote/AnyFireBurnable.ignite(hit.position)

# uma explosão
var bum: Node3D = preload("res://addons/anyfire/prefabs/explosion.tscn").instantiate()
add_child(bum)
bum.global_position = onde

# aqui queima?
vida -= 10.0 * AnyFireServer.heat_at(global_position) * delta
```

O [README do addon](godot/addons/anyfire/README.md) traz os nós, as configurações, os custos e as dicas (em inglês).

![Os catorze prefabs](docs/media/anyfire-prefabs.jpg)

## Usar no three.js

```
npm install anyfire three
npx anyfire-assets public/anyfire
```

```js
import { AnyFireBurnable, AnyFireServer } from 'anyfire';

const server = new AnyFireServer(renderer, scene, camera, { assets: '/anyfire/' });      // um WebGPURenderer
scene.add(await server.prefab('campfire'));

const burnable = new AnyFireBurnable();      // para queimar uma malha sua
crate.add(burnable);
burnable.ignite(hit.point);

renderer.setAnimationLoop(() => {
	server.update();
	renderer.render(scene, camera);
});
```

O [README do pacote](web/anyfire/README.md) traz a API inteira (em inglês). Para rodar os exemplos deste repositório: `npm install` e
`npm run dev` na pasta `web`.

> O pacote ainda não está no npm. Até lá, `npm install` e `npm pack -w anyfire` na pasta `web` geram um `.tgz` que você instala no
> seu projeto no lugar dele.

### Uma física, duas engines

Ninguém escreve a simulação duas vezes. Uma ferramenta do projeto converte os compute shaders do addon para WebGPU, junto com as
funções que desenham as chamas, e exporta os perfis, os prefabs e as cenas. Um teste então grava os passos de 30 fogos no
Godot, repete no navegador e compara o gás célula a célula.

![Três fogos, cada um metade no Godot e metade no three.js](docs/media/anyfire-engines.jpg)

*O mesmo passo do mesmo fogo: em cada imagem, Godot à esquerda e three.js à direita.*

Um perfil feito num abre no outro: os exemplos têm um editor que mostra a chama enquanto você a molda, e salva para os dois.

## O que ele faz

- **3D de perto, 2D de longe.** Os fogos mais próximos são fluidos 3D desenhados por raymarch, vistos de qualquer lado.
  Os outros são fluidos 2D num quadro virado para a câmera, e fogos parados com o mesmo perfil dividem esses quadros. Um
  vira o outro sem salto. É assim que cem tochas cabem num quadro.
- **Os objetos queimam.** O `AnyFireBurnable` funciona em qualquer malha, sem preparo: o fogo começa onde você aponta,
  anda pela superfície, sobe, vira carvão na madeira, come as folhas e a palha, e apaga onde você joga água. Outros fogos
  também o acendem.
- **Explosão, bola de fogo e barril** vêm prontos. A bola é simulada, do clarão à coluna de fumaça preta, com centenas de
  faíscas, pedaços em chamas, terra e poeira em volta. A explosão empurra os corpos rígidos, detona o próximo barril e
  deixa foguinhos e uma marca de queimado no chão.
- **Fogo é luz.** Cada um leva uma luz que acompanha a chama simulada, com um limite de quantas fazem sombra.
- **Vento e sólidos.** A chama se inclina com o vento e contorna os sólidos que você marcar.
- **O seu próprio fogo.** Um perfil é um recurso com o combustível, o movimento e as cores. Duplique um, mude no inspetor
  e veja a chama mudar no editor.
- **Todos os renderizadores.** Forward+, Mobile e WebGPU rodam a simulação. O Compatibility e o WebGL 2 não têm compute shaders:
  ali as chamas são desenhadas com ruído e os objetos queimam com um modelo mais simples, com os mesmos nós, sinais, luzes e sons.

## As cenas

No Godot, abra `godot/project.godot` no editor e aperte F5, ou rode `godot --path godot` na pasta do repositório. No navegador,
[abra o site](https://alan-araya.github.io/AnyFire/?lang=pt): as nove cenas do AnyFire também estão lá (a Dracarys e o corredor, só no Godot).
No Godot, o menu começa em inglês; troque o idioma no painel da direita.

| | | |
|---|---|---|
| ![](godot/assets/ui/menu/galeria.jpg)<br>**Galeria**<br>todos os fogos prontos, da vela ao foguete | ![](godot/assets/ui/menu/tocha.jpg)<br>**Tocha na mão**<br>balance com o mouse: a chama 3D ao lado da 2D | ![](godot/assets/ui/menu/fogueira.jpg)<br>**Fogueira**<br>uma clareira à noite, com brasas e fumaça |
| ![](godot/assets/ui/menu/bola.jpg)<br>**Bola de fogo**<br>jogue: ela explode, empurra e põe fogo | ![](godot/assets/ui/menu/explosao.jpg)<br>**Explosão**<br>reação em cadeia, também em câmera lenta | ![](godot/assets/ui/menu/objetos.jpg)<br>**Objetos em chamas**<br>clique na árvore, no feno, na carroça ou no caixote para acender; `Shift` + clique joga água |
| ![](godot/assets/ui/menu/casa.jpg)<br>**A casa**<br>da porta ao telhado, até sobrar só a estrutura | ![](godot/assets/ui/menu/lanca.jpg)<br>**Lança-chamas**<br>o jato bate, contorna e põe fogo | ![](godot/assets/ui/menu/cem.jpg)<br>**Cem tochas**<br>teste de desempenho, até 400 |
| ![](godot/assets/ui/menu/dragao.jpg)<br>**[Dracarys](docs/fire-physics-behind.pt-BR.md)**<br>o dragão e a simulação grande | ![](godot/assets/ui/menu/corredor.jpg)<br>**[Corredor das tochas](docs/fire-physics-behind.pt-BR.md#o-corredor-do-castelo)**<br>dez tochas volumétricas e escudos de aço | |

Cada cena mostra as suas teclas. Em todas: `Tab` próxima cena, `H` esconde a interface, `F11` tela cheia, `Esc` menu.
O idioma e a qualidade do fogo se escolhem no menu.

## Quanto custa

No Godot, medido numa RTX 4060 Laptop a 1600×900, qualidade alta. (Os números do navegador estão no
[README do pacote](web/anyfire/README.md#cost-and-budgets).) Todas as cenas abaixo ficam em 60 quadros por segundo, que é o
limite do monitor usado, e o quadro mais lento leva de 17 a 18 ms.

| cena | fogos acesos | células 3D | simulação (GPU) | desenho da cena (GPU) |
|---|---|---|---|---|
| fogueira | 1 | 1,3 M | 1,1 ms | 5,2 ms |
| a casa em chamas | 1 | 1,7 M | 1,8 ms | 4,5 ms |
| lança-chamas e o que ele acendeu | 6 | 5,4 M | 4,6 ms | 6,1 ms |
| nove objetos queimando | 9 | 8,6 M | 6,3 ms | 7,4 ms |
| cem tochas | 100 | 8 a 12 M | 1,1 a 1,9 ms | 5,4 a 6,3 ms |

Com 200 tochas ainda são 60 fps; com 400, de 52 a 56. Num projeto vazio, cinco prefabs lado a lado rodam a 401 fps sem
limite de quadros.

O nível de qualidade muda o número de células. Os mesmos nove objetos:

| qualidade | células 3D | memória da GPU | simulação (GPU) |
|---|---|---|---|
| baixa | 1,2 M | 33 MB | 2,5 ms |
| média | 3,8 M | 107 MB | 3,9 ms |
| alta (padrão) | 8,6 M | 242 MB | 6,2 ms |
| ultra | 10,3 M | 290 MB | 7,2 ms |

> **Travadas de 0,2 a 0,5 s num notebook com duas GPUs?** Na máquina de teste elas acontecem na tela do próprio notebook,
> com qualquer cena do Godot em janela, até uma vazia, e nunca num monitor externo ou em tela cheia (`F11`).

## Como funciona

Cada fogo 3D é uma caixa de ar dividida em células que guardam fuligem, temperatura e combustível. Sessenta vezes por
segundo a GPU carrega o gás (advecção MacCormack), queima o combustível, faz o calor subir, soma a turbulência e calcula
a pressão que impede o ar de ser comprimido (grade escalonada). A imagem sai de um raymarch pela caixa, com a cor de um
corpo negro aquecido (lei de Planck). Os blocos vazios são pulados, e cada pixel trabalha junto com os três vizinhos para
ter quatro vezes mais amostras pelo preço de uma.

Dois documentos vão mais fundo:

- [A física do fogo por trás do AnyFire](docs/fire-physics-behind.pt-BR.md): a simulação grande por inteiro, com o dragão,
  o corredor do castelo, o que o fogo faz com a pedra, a madeira e o ferro, e quanto custa cada nível de qualidade;
- [A Física por trás do AnyFire](docs/FISICA.md) ([PDF](docs/FISICA.pdf)): as equações, uma a uma e em palavras simples,
  com imagens com e sem cada etapa.

## O que tem em cada pasta

| pasta | conteúdo |
|---|---|
| `godot/addons/anyfire` | o addon: nós (`src`), shaders, prefabs, perfis, sons e modelos |
| `godot/scenes/anyfire`, `godot/scripts/demos` | as nove cenas do AnyFire |
| `godot/scenes/menu.tscn`, `godot/scripts/ui`, `godot/translations` | menu, interface e idiomas |
| `godot/scenes/main.tscn`, `godot/scenes/corredor.tscn`, `godot/scripts`, `godot/shaders` | [Dracarys](docs/fire-physics-behind.pt-BR.md) e o corredor das tochas, com um solver próprio |
| `web/anyfire` | o pacote npm para three.js: nós, shaders convertidos, modelos e sons |
| `web/examples` | o site de exemplos: menu, as nove cenas, o editor de perfis e a comparação |
| `web/tools`, `shared` | o que converte o addon, confere se as duas versões são iguais e testa o pacote · o que o Godot exporta para as outras engines |
| `godot/tools` | o que gera os modelos, as texturas, os sons, as cenas e as imagens, e as bancadas de teste |
| `docs` | a [física do fogo](docs/fire-physics-behind.pt-BR.md), as [equações](docs/FISICA.md) e o [devblog](docs/devblog/README.md) |

O [`CLAUDE.md`](CLAUDE.md) tem as regras de trabalho, os comandos de teste e o mapa arquivo a arquivo. As cenas também
aceitam argumentos: `godot --path godot -- --cena=objetos --q=ultra --lang=pt` abre uma direto, e `--cena=list` mostra os nomes.

## Créditos

- [AnyWater](https://github.com/apekshik/anywater), de apekshik: um oceano em Three.js, Blender e Unreal. Vieram dele três
  ideias: um elemento da natureza pronto para a comunidade usar, mostrado em várias cenas; um arquivo de perfis comum a
  todas as engines; e medir quanto uma difere da outra. Nenhum código nem asset dele é usado aqui.
- [rAnMA (@r4nM4_64)](https://x.com/r4nM4_64): a demonstração de um fluido 2D num quadro virado para a câmera, que inspirou
  o modo 2D. Nenhum código nem asset dela é usado aqui.
- Eric Penner, "Shader Amortization using Pixel Quad Message Passing" (GPU Pro 2): como os quatro pixels vizinhos dividem
  as amostras.
- Os artigos e projetos por trás do solver estão em
  [A física do fogo por trás do AnyFire](docs/fire-physics-behind.pt-BR.md#referências).

O [`ASSETS_LICENSES.md`](ASSETS_LICENSES.md) registra a origem de cada modelo, textura e som. Todos foram feitos para este
projeto.

## Licença

MIT, veja o [`LICENSE`](LICENSE). Pode usar, alterar e redistribuir à vontade, mantendo o aviso de copyright.
