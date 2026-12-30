# Plano: AnyFire em Godot e em three.js

28/12/2026 · feito: as sete [fases](#fases) estão prontas, e na `master` desde 30/12/2026. Falta publicar o pacote no npm, que
[depende de você](#o-que-depende-de-você).
Como foi: [devblog](devblog/2026-12-28-threejs.md).

## A ideia

O AnyFire passa a ter duas versões no mesmo repositório: o addon do Godot, que continua como está para quem já usa, e um
pacote para three.js com os mesmos nós, perfis, prefabs, modelos e sons.

O que mantém as duas compatíveis é haver **uma física só**. Uma ferramenta do projeto converte os kernels GLSL do addon para
WGSL, a linguagem do WebGPU. Ninguém escreve nem mantém uma segunda simulação.

## O que já foi testado

Gravei no Godot os parâmetros de cada passo de um fogo e repeti os mesmos passos no Chrome, com os kernels convertidos.

![A mesma fogueira no Godot e no three.js](media/threejs-prova.jpg)

*Passo 240 da mesma fogueira. No three.js, o modelo é o GLB do addon, e o traçado de raios saiu do `anyfire_volume.gdshader`.*

Os 24 kernels (1.724 linhas) convertem e compilam sem nenhuma edição à mão. Na simulação 3D, o gás é o mesmo:

| perfil | passos | diferença no calor total | correlação do gás, célula a célula |
|---|---|---|---|
| fogueira | 240 | 0,001% | 0,9991 |
| tocha | 120 | 0,13% | 0,9994 |
| explosão | 120 | 0,10% | 0,9943 |
| lança-chamas | 120 | 0,01% | 0,9978 |
| boca de fogão | 120 | 0,005% | 0,9997 |

A comparação cobriu os 11 kernels da simulação 3D, e outros 2 rodaram na cena da imagem. Os 11 restantes, dos fogos 2D, da
queima dos objetos e das estatísticas, só foram compilados: compará-los faz parte das fases 0, 2 e 3.

Na mesma placa, o custo é praticamente o mesmo. Numa placa integrada, é bem maior:

| fogueira, tempo de GPU por passo | alta (1,25 M células) | média (0,54 M) | baixa (0,17 M) |
|---|---|---|---|
| RTX 4060 Laptop, Godot | 0,63 ms | não medido | não medido |
| RTX 4060 Laptop, WebGPU | 0,59 ms | não medido | não medido |
| Intel UHD integrada, WebGPU | 14,5 ms | 6,2 ms | 2,4 ms |

São 60 passos por segundo, então a simulação e o desenho têm de caber em 16,7 ms. A linha do Godot inclui um passe pequeno (a
máscara de blocos vazios) que as do WebGPU não incluem.

O código da prova foi o começo da fase 0.

## O que vem do AnyWater

O [AnyWater](https://github.com/apekshik/anywater) é um oceano em três engines: Three.js, Blender e Unreal. Três ideias dele
servem aqui:

1. **Perfis num arquivo comum.** As três engines leem o mesmo `profiles.json`. Aqui, os 14 perfis saem do Godot em JSON, e um
   perfil criado no navegador volta para o Godot.
2. **Medir a diferença.** Ele publica o erro de altura das ondas entre as engines. Aqui, a tabela acima vira um teste.
3. **Uma página de comparação**, com um divisor que se arrasta entre as duas imagens.

Lá, cada engine tem o seu código de água. Aqui o solver é o mesmo, então a semelhança pode ser maior.

## Arquitetura

Uma pasta por engine na raiz, e uma só para o que todas leem. Uma versão para Unreal entraria como `unreal/`, ao lado.

```
AnyFire/
├── godot/                    o projeto Godot
│   ├── addons/anyfire/       o addon: fonte dos kernels, perfis, prefabs, modelos e sons
│   ├── tools/cross/          exportar para shared/ e gravar as medidas de referência
│   └── ...                   cenas de exemplo, Dracarys, corredor
├── shared/                   o que sai do Godot para as outras engines, em JSON: perfis, prefabs e cenas
├── web/                      three.js
│   ├── anyfire/              o pacote npm, em TypeScript
│   │   ├── src/core/         solver em WebGPU puro, sem depender do three.js
│   │   ├── src/three/        os nós: AnyFire, AnyFireBurnable, AnyFireExplosion...
│   │   └── src/generated/    kernels e shaders convertidos; não se edita
│   ├── examples/             o menu e as nove cenas, no navegador
│   └── tools/                converter, conferir e comparar com o Godot
└── docs/                     a documentação de todas
```

O `core` espelha a camada de GPU do addon (`AnyFireGpu`, `AnyFireVolume`, `AnyFireCards`), que já é quase a API do WebGPU.

### De onde vem cada parte

| parte | no addon | no three.js |
|---|---|---|
| física 3D, 2D e da queima | 24 kernels GLSL | **convertida** |
| parâmetros enviados à GPU | blocos dos mesmos kernels | posições geradas a partir do mesmo arquivo |
| perfis e prefabs | 14 `.tres` e 14 `.tscn` | **exportados** para JSON |
| modelos, texturas e sons | GLB, JPG e WAV: 27 MB | os mesmos, comprimidos: 10 MB ao todo, 1,1 MB para uma fogueira |
| desenho | 1.342 linhas de shader | o miolo é **convertido**; a ligação com o material do three.js é escrita |
| lógica dos nós | 4.924 linhas de GDScript | **reescrita** em TypeScript |

No Godot, a única mudança é interna: o miolo dos shaders de desenho vai para arquivos `.gdshaderinc`, para a ferramenta poder
ler. A imagem tem de continuar idêntica nos três renderizadores.

### Os mesmos elementos

| Godot | three.js | o que muda |
|---|---|---|
| `AnyFire`, `AnyFireBurnable`, `AnyFireExplosion`, `AnyFireProjectile`, `AnyFireExplosiveBarrel`, `AnyFireCollider`, `AnyFireWind` | os mesmos nomes, como `Object3D` | `burn_time` vira `burnTime`; sinal vira evento |
| `AnyFireServer`, que nasce sozinho | `new AnyFireServer(renderer, scene, camera)` | no three.js o laço é do seu código: ele chama `server.update()` a cada quadro |
| `AnyFireProfile` em `.tres` | `AnyFireProfile` em JSON | o mesmo perfil abre nas duas |
| prefab `campfire.tscn` | `server.prefab('campfire')` | carrega modelo, fogo e som |
| corpos rígidos | adaptador de física | o three.js não tem física; vem pronto um adaptador para o Rapier |
| Forward+ e Mobile | WebGPU | a mesma simulação |
| Compatibility | WebGL 2 | chama de ruído e queima na CPU, como hoje |
| prévia no editor | página com os controles do perfil | exporta o JSON, que serve para as duas |

Metros, Y para cima e frente em −Z valem nas duas engines: posições e rotações não precisam de conversão.

### Como fica o código

```gdscript
# Godot
var fire = preload("res://addons/anyfire/prefabs/campfire.tscn").instantiate()
add_child(fire)
$Crate/AnyFireBurnable.ignite(hit.position)
health -= 10.0 * AnyFireServer.heat_at(global_position) * delta
```

```js
// three.js
const server = new AnyFireServer(renderer, scene, camera);
scene.add(await server.prefab('campfire'));
crateBurnable.ignite(hit.point);
health -= 10 * server.heatAt(player.position) * delta;

renderer.setAnimationLoop(() => {
	server.update();
	renderer.render(scene, camera);
});
```

## Fases

Cada fase termina em algo que dá para abrir e ver, com um commit próprio na mesma branch.

| fase | o que entrega | está pronta quando |
|---|---|---|
| **0. Base** ✔ | a pasta `web/`; conversor, exportador e comparador dentro do projeto | um comando refaz tudo o que é gerado, e outro compara os 14 perfis com o Godot |
| **1. Uma fogueira no navegador** ✔ | solver 3D, desenho, luz com sombra, `AnyFire`, `AnyFireServer`, qualidade automática | a fogueira e a tocha rodam nas duas placas, com o custo medido e a imagem ao lado da do Godot |
| **2. Todos os fogos** ✔ | fogos 2D e a passagem de 3D para 2D, faíscas, vento, sólidos, sons, os prefabs de fogo | abrem a galeria, a tocha na mão, a fogueira e as cem tochas |
| **3. Coisas que queimam** ✔ | `AnyFireBurnable`, carvão, água | abrem os objetos, a casa e o lança-chamas, com os tempos de queima do Godot |
| **4. Explosões** ✔ | explosão, partículas, bola de fogo, barril, adaptador de física | abrem a explosão e a bola de fogo |
| **5. Sem WebGPU** ✔ | chama de ruído e queima na CPU | as nove cenas abrem em WebGL 2 |
| **6. Publicação** ✔ | menu em três idiomas, site de exemplos, página de comparação, documentação, pacote npm | dá para instalar num projeto vazio e seguir o README |

As fases 3 e 4 não dependem uma da outra. Depois da 2, já dá para publicar uma versão alfa.

## Como as duas continuam iguais

1. **Gerado confere com a fonte.** Se alguém mudar um kernel, um perfil ou um prefab do addon sem refazer a conversão, o teste
   falha.
2. **A física confere com o Godot.** `npm run parity` repete no navegador os passos gravados no Godot. No passo 30, o gás tem de
   coincidir célula a célula (correlação de pelo menos 0,995). No fim, o calor e a fuligem totais têm de ficar a menos de 2%.
   A correlação não vale até o fim: um jato turbulento amplifica o último bit de cada conta. O foguete, depois de 90 passos,
   difere dele mesmo (0,950, com um parâmetro mudado em um milionésimo) tanto quanto do Godot (0,936).
3. **A API confere.** O teste do addon, com 43 conferências, ganha a mesma versão em JavaScript.
4. **Regra no `CLAUDE.md`:** mudou o addon, rode os dois comandos.

O primeiro teste pode rodar no GitHub Actions. O segundo precisa de uma placa de vídeo e roda nesta máquina.

## Riscos

| risco | o que se sabe | o que fazer |
|---|---|---|
| placa integrada | umas 25 vezes mais lenta que a RTX no mesmo fogo | medir os primeiros quadros e escolher a qualidade; menos fogos 3D ao mesmo tempo |
| notebook com duas placas | no Windows, o Chrome [ignora o pedido](https://developer.chrome.com/docs/web-platform/webgpu/troubleshooting-tips) da placa dedicada | aviso com instruções, como o projeto original já faz |
| outros navegadores | há WebGPU em [Chrome, Edge, Safari 26 e no Firefox para Windows e para Macs com chip Apple](https://web.dev/blog/webgpu-supported-major-browsers); no Firefox para Android, [ainda não em maio de 2026](https://github.com/gpuweb/gpuweb/wiki/Implementation-Status). Só testei no Chrome | testar no Firefox e no Safari na fase 1; sem WebGPU, vale a fase 5 |
| formatos de textura | o WebGPU básico não grava nas texturas de 16 bits com um ou dois canais que o addon usa | a conversão usa quatro canais, com 4% a mais de memória |
| partes internas do three.js | ligar uma textura 3D do WebGPU a um material exigiu um ajuste manual na versão r187 | isolar num arquivo só e testar a cada versão nova |
| aparência do resto da cena | tone mapping, sombras e brilho são de cada engine | a chama fica igual; a cena em volta, parecida |

## Fora da primeira versão

- **Dracarys e o corredor das tochas.** O dragão já existe em three.js: é o
  [projeto original](https://github.com/alan-araya/ai.fable5_2.fire-simulation). O site de exemplos aponta para ele.
- **O `WebGLRenderer` antigo do three.js.** O pacote pede o `WebGPURenderer`, que
  [usa WebGL 2 quando não há WebGPU](https://threejs.org/manual/pages/webgpurenderer.html).
- **React Three Fiber, Babylon.js e PlayCanvas.** O `core` separado deixa essa porta aberta.

## O que depende de você

1. A arquitetura e a ordem das fases: aprovadas em 28/12/2026, com uma pasta por engine.
2. Os pacotes do npm: aprovados junto com o plano. A fase 0 não precisa de nenhum. A fase 1 usa `three` (19 MB), `@types/three` (2 MB),
   `typescript` (4 MB) e `vite` (3 MB, fora as dependências dele); a 4, `@dimforge/rapier3d-compat` (15 MB).
3. Publicar no npm, com a sua conta. O nome `anyfire` estava livre em 28/12/2026, e o pacote já se instala num projeto vazio
   (`npm run install-test`).
4. Ligar o GitHub Pages no repositório (Settings > Pages, fonte "GitHub Actions"). Com ele ligado, cada entrada na `master` publica o
   site de exemplos em https://alan-araya.github.io/AnyFire/.

## Uma correção feita na fase 0

Os três READMEs e o devblog diziam que o AnyWater é um addon do Godot, com uma cena para cada uso. Não é: ele tem versões para
Three.js, Blender e Unreal, e nenhuma para Godot. Na `master`, os READMEs foram corrigidos em 29/12/2026, pelo PR 11; o devblog
é corrigido por esta branch.
