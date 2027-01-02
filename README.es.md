# 🔥 AnyFire

[English](README.md) · [Português (Brasil)](README.pt-BR.md) · **Español**

**Fuego simulado en tiempo real para Godot 4.8 y three.js: ponlo en una escena y se mueve, ilumina, se propaga y quema las cosas**

[![Godot 4.8](https://img.shields.io/badge/Godot-4.8-478cbf?style=for-the-badge&logo=godotengine&logoColor=white)](https://godotengine.org/)
[![three.js](https://img.shields.io/badge/three.js-r188%20%C2%B7%20WebGPU-049ef4?style=for-the-badge&logo=threedotjs&logoColor=white)](web/anyfire/README.md)
[![Compute shaders](https://img.shields.io/badge/fluido-compute%20shaders-ac162c?style=for-the-badge&logo=vulkan&logoColor=white)](docs/PHYSICS.md)
[![MIT](https://img.shields.io/badge/licencia-MIT-ff7a1a?style=for-the-badge)](LICENSE)
[![Hecho con Claude Code](https://img.shields.io/badge/hecho%20con-Claude%20Code-d97757?style=for-the-badge&logo=anthropic&logoColor=white)](https://claude.ai/code)

![Una antorcha en movimiento, una bola de fuego, una explosión, un lanzallamas, una casa en llamas y un dragón](docs/media/anyfire.webp)

**[Abre los ejemplos en el navegador](https://alan-araya.github.io/AnyFire/?lang=es)**: nueve escenas, un editor de perfiles y los dos motores lado a lado, sin instalar nada.

Aquí no hay sprites ni animaciones pregrabadas: cada llama es una pequeña simulación de fluido que corre en la GPU. Se queda
atrás cuando agitas la antorcha, rodea la columna, ilumina la pared de al lado y prende fuego a la caja que toca.

En este repositorio:

- **el addon de Godot** ([`godot/addons/anyfire`](godot/addons/anyfire/README.md), en inglés): no depende de nada más, licencia MIT,
  14 prefabs listos para copiar a tu proyecto;
- **el paquete para three.js** ([`web/anyfire`](web/anyfire/README.md), en inglés): los mismos nodos, prefabs, perfiles y la misma
  física en el navegador;
- **nueve escenas** que muestran los dos en acción, con menú en inglés, portugués y español;
- **Dracarys**, donde empezó todo: un dragón en una simulación de 14 millones de celdas y un pasillo de castillo con diez
  antorchas simuladas. [Fire physics behind AnyFire](docs/fire-physics-behind.md) (en inglés) muestra cómo funcionan.

**Autor:** Alan Araya. Código producido con Claude, en sesiones de Claude Code.

## Úsalo en Godot

1. Descarga [el repositorio](https://github.com/alan-araya/AnyFire) y copia la carpeta `godot/addons/anyfire` a la carpeta `addons` de tu
   proyecto.
2. Arrastra un prefab de `addons/anyfire/prefabs` a una escena 3D. Ya arde ahí mismo, en el editor.
3. Para añadir a mano los nodos del addon, como `AnyFireBurnable`, activa AnyFire en Configuración del Proyecto → Plugins:
   con el plugin desactivado, Godot no muestra esos nodos en la ventana de añadir nodo. Los prefabs y el código funcionan
   de las dos maneras.

No hay autoload ni compositor, y no hace falta tocar la cámara. Por código:

```gdscript
# un fuego
var fuego: Node3D = preload("res://addons/anyfire/prefabs/campfire.tscn").instantiate()
add_child(fuego)

# quemar un objeto tuyo: pon un nodo AnyFireBurnable dentro y llama a
$Caja/AnyFireBurnable.ignite(hit.position)

# una explosión
var bum: Node3D = preload("res://addons/anyfire/prefabs/explosion.tscn").instantiate()
add_child(bum)
bum.global_position = donde

# ¿aquí quema?
vida -= 10.0 * AnyFireServer.heat_at(global_position) * delta
```

El [README del addon](godot/addons/anyfire/README.md) explica los nodos, los ajustes, los costes y los consejos (en inglés).

![Los catorce prefabs](docs/media/anyfire-prefabs.jpg)

## Úsalo en three.js

```
npm install anyfire three
npx anyfire-assets public/anyfire
```

```js
import { AnyFireBurnable, AnyFireServer } from 'anyfire';

const server = new AnyFireServer(renderer, scene, camera, { assets: '/anyfire/' });      // un WebGPURenderer
scene.add(await server.prefab('campfire'));

const burnable = new AnyFireBurnable();      // para quemar una malla tuya
crate.add(burnable);
burnable.ignite(hit.point);

renderer.setAnimationLoop(() => {
	server.update();
	renderer.render(scene, camera);
});
```

El [README del paquete](web/anyfire/README.md) explica toda la API (en inglés). Para ejecutar los ejemplos de este repositorio:
`npm install` y `npm run dev` en la carpeta `web`.

> El paquete todavía no está en npm. Mientras tanto, `npm install` y `npm pack -w anyfire` en la carpeta `web` generan un `.tgz` que
> puedes instalar en tu proyecto en su lugar.

### Una física, dos motores

Nadie escribe la simulación dos veces. Una herramienta del proyecto convierte los compute shaders del addon a WebGPU, junto con
las funciones que dibujan las llamas, y exporta los perfiles, los prefabs y las escenas. Después, una prueba graba los pasos de
30 fuegos en Godot, los repite en el navegador y compara el gas celda a celda.

![Tres fuegos, cada uno mitad en Godot y mitad en three.js](docs/media/anyfire-engines.jpg)

*El mismo paso del mismo fuego: en cada imagen, Godot a la izquierda y three.js a la derecha.*

Un perfil hecho en uno se abre en el otro: los ejemplos tienen un editor que muestra la llama mientras la moldeas, y la guarda
para los dos.

## Qué hace

- **3D de cerca, 2D de lejos.** Los fuegos más cercanos son fluidos 3D dibujados por raymarching, que se ven desde cualquier
  lado. Los demás son fluidos 2D en una tarjeta que mira a la cámara, y los fuegos quietos con el mismo perfil los comparten.
  Se pasa de uno a otro sin saltos. Así caben cien antorchas en un cuadro.
- **Los objetos arden.** `AnyFireBurnable` funciona con cualquier malla, sin preparación: el fuego empieza donde apuntas, se
  extiende por la superficie, sube, carboniza la madera, consume las hojas y la paja, y se apaga donde echas agua. Otros
  fuegos también lo encienden.
- **Explosiones, bolas de fuego y barriles** vienen listos. La bola es simulada, del destello a la columna de humo negro, con
  cientos de chispas, trozos en llamas, tierra y polvo a su alrededor. La explosión empuja los cuerpos rígidos, detona el
  barril siguiente y deja pequeños fuegos y una marca de quemado en el suelo.
- **El fuego es luz.** Cada uno lleva una luz que sigue a la llama simulada, con un límite de cuántas proyectan sombra.
- **Viento y sólidos.** Las llamas se inclinan con el viento y rodean los sólidos que marques.
- **Tu propio fuego.** Un perfil es un recurso con el combustible, el movimiento y los colores. Duplica uno, cámbialo en el
  inspector y mira cómo cambia la llama en el editor.
- **Todos los renderizadores.** Forward+, Mobile y WebGPU ejecutan la simulación. Compatibility y WebGL 2 no tienen compute
  shaders: ahí las llamas se dibujan con ruido y los objetos arden con un modelo más simple, con los mismos nodos, señales, luces y sonidos.

## Las escenas

En Godot, abre `godot/project.godot` en el editor y pulsa F5, o ejecuta `godot --path godot` en la carpeta del repositorio. En el
navegador, [abre el sitio](https://alan-araya.github.io/AnyFire/?lang=es): las nueve escenas de AnyFire también están ahí (Dracarys y el pasillo, solo en
Godot). En Godot, el menú empieza en inglés; cambia el idioma en el panel de la derecha.

| | | |
|---|---|---|
| ![](godot/assets/ui/menu/galeria.jpg)<br>**Galería**<br>todos los fuegos listos, de la vela al cohete | ![](godot/assets/ui/menu/tocha.jpg)<br>**Antorcha en mano**<br>agítala con el ratón: la llama 3D junto a la 2D | ![](godot/assets/ui/menu/fogueira.jpg)<br>**Hoguera**<br>un claro de noche, con brasas y humo |
| ![](godot/assets/ui/menu/bola.jpg)<br>**Bola de fuego**<br>lánzala: explota, empuja e incendia | ![](godot/assets/ui/menu/explosao.jpg)<br>**Explosión**<br>reacción en cadena, también a cámara lenta | ![](godot/assets/ui/menu/objetos.jpg)<br>**Objetos en llamas**<br>haz clic en un árbol, el heno, el carro o una caja para encenderlos; `Shift` + clic echa agua |
| ![](godot/assets/ui/menu/casa.jpg)<br>**La casa**<br>de la puerta al tejado, hasta que solo queda la estructura | ![](godot/assets/ui/menu/lanca.jpg)<br>**Lanzallamas**<br>el chorro golpea, rodea y enciende | ![](godot/assets/ui/menu/cem.jpg)<br>**Cien antorchas**<br>prueba de rendimiento, hasta 400 |
| ![](godot/assets/ui/menu/dragao.jpg)<br>**[Dracarys](docs/fire-physics-behind.md)**<br>el dragón y la simulación grande | ![](godot/assets/ui/menu/corredor.jpg)<br>**[Pasillo de antorchas](docs/fire-physics-behind.md#the-castle-corridor)**<br>diez antorchas volumétricas y escudos de acero | |

Cada escena muestra sus teclas. En todas: `Tab` escena siguiente, `H` oculta la interfaz, `F11` pantalla completa, `Esc` menú.
El idioma y la calidad del fuego se eligen en el menú.

## Cuánto cuesta

En Godot, medido en una RTX 4060 Laptop a 1600×900, con calidad alta. (Los números del navegador están en el
[README del paquete](web/anyfire/README.md#cost-and-budgets).) Todas las escenas de la tabla se mantienen a 60 cuadros por
segundo, el límite del monitor usado, y el cuadro más lento tarda de 17 a 18 ms.

| escena | fuegos encendidos | celdas 3D | simulación (GPU) | dibujo de la escena (GPU) |
|---|---|---|---|---|
| hoguera | 1 | 1,3 M | 1,1 ms | 5,2 ms |
| la casa en llamas | 1 | 1,7 M | 1,8 ms | 4,5 ms |
| lanzallamas y lo que encendió | 6 | 5,4 M | 4,6 ms | 6,1 ms |
| nueve objetos ardiendo | 9 | 8,6 M | 6,3 ms | 7,4 ms |
| cien antorchas | 100 | 8 a 12 M | 1,1 a 1,9 ms | 5,4 a 6,3 ms |

Con 200 antorchas siguen siendo 60 fps; con 400, de 52 a 56. En un proyecto vacío, cinco prefabs uno al lado del otro corren
a 401 fps sin límite de cuadros.

El nivel de calidad cambia el número de celdas. Los mismos nueve objetos:

| calidad | celdas 3D | memoria de la GPU | simulación (GPU) |
|---|---|---|---|
| baja | 1,2 M | 33 MB | 2,5 ms |
| media | 3,8 M | 107 MB | 3,9 ms |
| alta (por defecto) | 8,6 M | 242 MB | 6,2 ms |
| ultra | 10,3 M | 290 MB | 7,2 ms |

> **¿Se congela de 0,2 a 0,5 s en un portátil con dos GPU?** En nuestra máquina de prueba pasa en la pantalla del propio
> portátil, con cualquier escena de Godot en ventana, incluso vacía, y nunca en un monitor externo ni a pantalla completa
> (`F11`).

## Cómo funciona

Cada fuego 3D es una caja de aire dividida en celdas que guardan hollín, temperatura y combustible. Sesenta veces por segundo
la GPU transporta el gas (advección MacCormack), quema el combustible, hace subir el calor, añade turbulencia y calcula la
presión que impide que el aire se comprima (malla escalonada). La imagen sale de un raymarching a través de la caja, con el
color de un cuerpo negro caliente (ley de Planck). Los bloques vacíos se saltan, y cada píxel trabaja junto con sus tres
vecinos para tener cuatro veces más muestras por el precio de una.

Dos documentos, en inglés, van más a fondo:

- [Fire physics behind AnyFire](docs/fire-physics-behind.md): la simulación grande al completo, con el dragón, el pasillo del
  castillo, lo que el fuego les hace a la piedra, la madera y el hierro, y lo que cuesta cada nivel de calidad;
- [The Physics Behind AnyFire](docs/PHYSICS.md) ([PDF](docs/PHYSICS.pdf)): las ecuaciones, una a una y en palabras sencillas,
  con imágenes con y sin cada etapa.

## Qué hay en cada carpeta

| carpeta | contenido |
|---|---|
| `godot/addons/anyfire` | el addon: nodos (`src`), shaders, prefabs, perfiles, sonidos y modelos |
| `godot/scenes/anyfire`, `godot/scripts/demos` | las nueve escenas de AnyFire |
| `godot/scenes/menu.tscn`, `godot/scripts/ui`, `godot/translations` | menú, interfaz e idiomas |
| `godot/scenes/main.tscn`, `godot/scenes/corredor.tscn`, `godot/scripts`, `godot/shaders` | [Dracarys](docs/fire-physics-behind.md) y el pasillo de antorchas, con un solver propio |
| `web/anyfire` | el paquete npm para three.js: nodos, shaders convertidos, modelos y sonidos |
| `web/examples` | el sitio de ejemplos: menú, las nueve escenas, el editor de perfiles y la comparación |
| `web/tools`, `shared` | lo que convierte el addon, comprueba que las dos versiones son iguales y prueba el paquete · lo que Godot exporta para los otros motores |
| `godot/tools` | lo que genera los modelos, las texturas, los sonidos, las escenas y las imágenes, y los bancos de pruebas |
| `docs` | la [física del fuego](docs/fire-physics-behind.md) y las [ecuaciones](docs/PHYSICS.md), en inglés, y el [devblog](docs/devblog/README.md), en portugués |

[`CLAUDE.md`](CLAUDE.md) tiene las reglas de trabajo, los comandos de prueba y un mapa archivo por archivo (en portugués). Las
escenas también aceptan argumentos: `godot --path godot -- --cena=objetos --q=ultra --lang=es` abre una directamente, y
`--cena=list` muestra los nombres.

## Créditos

- [AnyWater](https://github.com/apekshik/anywater), de apekshik: un océano en Three.js, Blender y Unreal. De ahí vienen tres
  ideas: un elemento de la naturaleza listo para que la comunidad lo use, mostrado en varias escenas; un archivo de
  perfiles común a todos los motores; y medir cuánto difieren entre sí. No se usa código ni ningún asset suyo.
- [rAnMA (@r4nM4_64)](https://x.com/r4nM4_64): la demostración de un fluido 2D en una tarjeta que mira a la cámara, que
  inspiró el modo 2D. No se usa código ni ningún asset suyo.
- Eric Penner, "Shader Amortization using Pixel Quad Message Passing" (GPU Pro 2): cómo los cuatro píxeles vecinos se
  reparten las muestras.
- Los artículos y proyectos en los que se basa el solver están en
  [Fire physics behind AnyFire](docs/fire-physics-behind.md#references) (en inglés).

[`ASSETS_LICENSES.md`](ASSETS_LICENSES.md) registra el origen de cada modelo, textura y sonido (en inglés). Todos se hicieron
para este proyecto.

## Licencia

MIT, consulta [`LICENSE`](LICENSE). Puedes usarlo, modificarlo y redistribuirlo libremente, siempre que conserves el aviso de
copyright.
