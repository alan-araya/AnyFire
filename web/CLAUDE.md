# CLAUDE.md — AnyFire no three.js (WebGPU, TypeScript)

O pacote npm, o site de exemplos e as ferramentas que mantêm esta versão igual à do Godot. O que vale para o repositório inteiro
está no `../CLAUDE.md`. **Os comandos partem de `web/`.** O plano que deu origem a tudo: `../docs/plano-threejs.md`.

**A ideia que manda em todas as outras: a física e o desenho têm uma fonte só, o addon do Godot.** Os kernels (`.glsl`) e as funções
de desenho (`.gdshaderinc`) de lá são convertidos para WGSL e, as de desenho, também para GLSL ES (WebGL 2). O que está em
`anyfire/src/generated/` e `examples/src/scenes.json` não se edita: muda-se no addon e roda-se `npm run generate`.

## Pastas

| pasta | o que tem |
|---|---|
| `anyfire/` | o pacote: `src/core` (solver em WebGPU puro, sem three.js), `src/three` (os nós), `src/generated` (convertido), `src/kernels` (só o que o Godot não precisa: as faíscas), `assets` (modelos, imagens e sons, 10 MB) |
| `examples/` | o site: menu, nove cenas, editor de perfis e comparação. `src/scenes.json` são as cenas do Godot, exportadas |
| `tests/` | as páginas que as ferramentas abrem no navegador |
| `tools/` | conversor, exportação e provas; tudo roda num Chrome separado, sem janela (`chrome.mjs`) |

## Comandos

`npm install` uma vez. `npm run dev` abre o site com recarga; `npm run build` gera `dist/`.

| comando | o que confere |
|---|---|
| `npm run check` | o que está gerado é o que sairia agora do addon, e os tipos fecham. Não precisa de placa nem de Godot |
| `npm run generate` | refaz o gerado: exporta do Godot (`../shared`) e converte. `-- --sem-godot` só converte |
| `npm run assets` | refaz modelos, imagens e sons a partir dos do addon |
| `npm run parity` | a física: repete no WebGPU os passos gravados no Godot e compara o gás (30 casos, uns 25 s) |
| `npm run logic` | a lógica dos nós: os números que cada um manda para a GPU são os do Godot; explosões, pela imagem |
| `npm run burn`, `npm run contact` | tempos de queima de dez objetos; a que distância o fogo acende o vizinho |
| `npm run api` | a API pública e as idas e vindas (apagar, esconder, liberar num evento, trocar de servidor, clonar), 111 itens. `-- life som`: só uma parte |
| `npm run profiles` | os perfis em `.tres` vão ao Godot e voltam iguais |
| `npm run site` | gera o site, serve num subcaminho e abre todas as páginas |
| `npm run i18n` | todo texto tem tradução em pt e es |
| `npm run install-test` | empacota, instala num projeto vazio e roda todos os trechos do `anyfire/README.md` |
| `npm run shots`, `npm run perf` | fotos e custo das cenas (argumentos no topo de cada arquivo) |
| `npm run sounds`, `npm run bench` | laços de som sem estalo; custo de cada etapa do solver |

`-- --webgl` roda `api`, `burn`, `contact`, `shots`, `perf` e `site` sem WebGPU; `-- --gpu=integrada` usa a placa integrada.
O caminho do Godot e do Chrome pode vir de `GODOT=` e `CHROME=`.

## Publicação

Cada entrada na `master` publica o site em https://alan-araya.github.io/AnyFire/, depois das verificações (`publish`, em
`../.github/workflows/web.yml`). O que entra em `examples/` vai a público. A licença das bibliotecas que vão dentro do JavaScript sai em
`licenses.txt`, feito pelo Vite. O pacote no npm é outra coisa: publica-se à mão, com a conta do Alan.

## Ao mexer

- **Mudou um kernel, um `.gdshaderinc`, um perfil ou um prefab do addon?** `npm run generate`, depois `parity` e `logic`. No shader do
  Godot, a imagem tem de ficar idêntica antes e depois (`tools/images.mjs`).
- **Função de desenho nova:** ponha num `.gdshaderinc` só com funções, sem nada que seja só do Godot (`TIME`, `CAMERA_*`...), e registre em
  `DRAW`, no `generate.mjs`. No material, chame com `draw('nome', { ... })`: ele escolhe a linguagem do renderizador.
- **Mexeu na lógica de um nó?** Ela espelha o `.gd` de mesmo nome. Diferença de comportamento entre as duas é defeito; se for de
  propósito, muda nas duas.
- Código e comentários do pacote em inglês; exemplos, testes e ferramentas em português. Texto na tela passa por `tr()`, em inglês, e a
  tradução vai para `examples/src/web.pt.json` e `web.es.json` (os do Godot vêm dos `.po`).
- **O que o pacote põe na cena sai por `discard()`** (`registry.ts`), nunca só por `removeFromParent()`: o three.js guarda o que preparou
  para desenhar cada malha até ela se despedir.
- **Quem ouve um evento é o jogo, e ele pode liberar o próprio nó.** Depois de um `dispatchEvent`, confira se `this._server` ainda é o mesmo.
- **Olhe o resultado** (`npm run shots -- campfire`) e **meça antes de dizer que ficou mais rápido** (`npm run perf`, sem mais nada
  usando a placa: duas medidas ao mesmo tempo dão números errados).

## O que já custou caro descobrir

- **O número de luzes é compilado em cada material do three.js.** Uma luz que surge no meio do jogo recompila a cena inteira (6 fps na
  cena dos objetos). Por isso existe o `LightPool`: reserva no começo o que a cena pode vir a pedir (`room`, `spare`) e nunca encolhe. Com
  `ClusteredLighting` o limite some; as cenas com muitos fogos o usam.
- **Um material só para todos os fogos.** O que muda de um para outro vem de `perObject` e `perObjectTexture` (lidos ao desenhar cada
  objeto). Um material por fogo é um programa por fogo, e uma travada a cada um.
- Dois nós de textura com a mesma textura viram um só no three.js: cada um precisa do seu marcador de lugar (`noVolume()`), com filtro
  linear, senão o shader fica sem sampler.
- `DirectionalLight` e `SpotLight` nascem em (0, 1, 0). As matrizes de mundo só valem depois do primeiro desenho: chame
  `updateWorldMatrix`. Mudou `near`/`far` da câmera de sombra: `updateProjectionMatrix()`.
- Energia de luz do Godot × π = intensidade do three.js. O difuso do Godot é Burley; o do three.js, Lambert.
- O jato turbulento é caótico: duas execuções iguais acabam com redemoinhos diferentes. Compare célula a célula só no começo (passo
  30) e, no fim, os totais.
- As marcas de tempo da GPU contam também a espera pelo desenho do quadro anterior: numa cena cheia, um passo de 6,5 ms aparece como 10.
  O custo de um passo se mede com a fila cheia (`npm run bench`).
- O three.js não desenha a profundidade antes da cor. Vegetação densa com muitas luzes paga a conta de cada camada escondida: desenhe a
  profundidade primeiro (`scatter`, em `examples/src/world.ts`).
- Fogos 2D iguais e parados dividem quatro simulações. Quem deixa de ser igual (apagado, mais fraco, em movimento) sai com uma cópia da chama
  (`Cards.part`): propriedade nova que mude a chama 2D entra em `_burnsLike`, aqui e no addon.
- A textura do solver chega ao three.js por `ExternalTexture` (`tsl.ts`, `wrapTexture`). É o único ponto que depende de como o three.js trata
  textura alheia: confira ali ao subir de versão.
- No Git Bash, um argumento que começa com `/` vira caminho do Windows (`/editor.html` → `C:/Program Files/Git/editor.html`).
- Encerrou uma ferramenta no meio? Sobra um Chrome com `anyfire-chrome-` na linha de comando.

## Versões

three.js r188. O pacote pede `three >= 0.188`. Ao subir de versão: `npm run api`, `parity`, `logic` e as fotos das nove cenas, nos dois
modos (WebGPU e `--webgl`).
