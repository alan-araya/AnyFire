# AnyFire for three.js

Real-time simulated fire. Every flame is a small fluid simulation on the GPU: it trails behind the torch you move, flows
around solids, lights its surroundings and sets fire to what it touches.

- 14 prefabs: candles, hand torch, campfire, brazier, fire barrel, crystal brazier, gas burner, ground fire, flamethrower,
  rocket nozzle, smoke column, fireball, explosion and explosive barrel.
- Any mesh of yours can catch fire, spread it, char and burn down.
- The same nodes, profiles and compute shaders as the [Godot addon](https://github.com/alan-araya/AnyFire): a fire made in
  one opens in the other.
- Written in TypeScript. MIT.

![Three fires, each half in Godot and half in three.js](https://raw.githubusercontent.com/alan-araya/AnyFire/master/docs/media/anyfire-engines.jpg)

*The same step of the same fire: in each picture, Godot on the left and three.js on the right.*

**[Open the examples in your browser](https://alan-araya.github.io/AnyFire/)**

## Install

```
npm install anyfire three
npx anyfire-assets public/anyfire
```

The second command copies the models, pictures and sounds (10 MB, loaded one by one as they are needed) to a folder that
your site serves. A fire without a prefab needs none of them.

AnyFire works with the `WebGPURenderer` of three.js r188 or later. In a browser without WebGPU, that renderer uses WebGL 2
and AnyFire draws the flames instead of simulating them: see [Without WebGPU](#without-webgpu).

## First steps

```js
import { Color, Mesh, MeshStandardMaterial, PerspectiveCamera, PlaneGeometry, Scene, WebGPURenderer } from 'three/webgpu';
import { AnyFireServer } from 'anyfire';

const renderer = new WebGPURenderer();
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
document.body.append(renderer.domElement);

const scene = new Scene();
scene.background = new Color(0x08090c);
const ground = new Mesh(new PlaneGeometry(40, 40).rotateX(-Math.PI / 2), new MeshStandardMaterial({ color: 0x6b5f52 }));
ground.receiveShadow = true;
scene.add(ground);

const camera = new PerspectiveCamera(60, innerWidth / innerHeight, 0.05, 500);
camera.position.set(0, 1.2, 3.5);
camera.lookAt(0, 0.8, 0);

// one per scene: it runs every fire in it
const server = new AnyFireServer(renderer, scene, camera, { assets: '/anyfire/' });
scene.add(await server.prefab('campfire'));

renderer.setAnimationLoop(() => {
	server.update();
	renderer.render(scene, camera);
});
```

Fires are `Object3D`s: add them to the scene, or to anything in it, and they burn. Take them out and they are put away.

```js
import { AnyFire, AnyFireBurnable, AnyFireExplosion } from 'anyfire';

// a fire with no model, from a profile
const torch = new AnyFire('torch');
torch.position.set(1, 1.5, 0);
scene.add(torch);

torch.stop();         // stops feeding it: flame and smoke die out, then the `finished` event
torch.play();         // lights it again
torch.extinguish();   // out at once, smoke included

// burn an object of yours: any mesh, or a group of them
const burnable = new AnyFireBurnable({ burnTime: 20 });
crate.add(burnable);
burnable.ignite(hit.point);

// an explosion: it goes off when it enters the scene, and leaves when nothing of it is left
const boom = new AnyFireExplosion({ size: 0.5 });
boom.position.copy(hit.point);
scene.add(boom);

// a fireball
const ball = await server.prefab('fireball');
scene.add(ball);
ball.launch(camera.position, camera.getWorldDirection(new Vector3()).multiplyScalar(ball.speed));

// damage: about 1 inside a flame, 0 away from it
health -= 10 * server.heatAt(player.position) * delta;
```

## The nodes

| Node | What it is for |
|---|---|
| `AnyFire` | a fire. Its `profile` says which kind |
| `AnyFireBurnable` | put it inside an object and the object can burn |
| `AnyFireExplosion` | fireball, flash, sparks, debris, dust, push on the bodies, burn mark, sound |
| `AnyFireProjectile` | flies, hits and leaves an explosion |
| `AnyFireExplosiveBarrel` | explodes when it burns for a while or when a blast reaches it |
| `AnyFireCollider` | a solid the 3D fires flow around: sphere, box or capsule |
| `AnyFireWind` | wind with gusts, for the whole world or within a radius |
| `AnyFireEmbers` | makes coals, logs or runes glow along with a fire |
| `AnyFireServer` | runs everything and holds the global settings |

They take their properties in the constructor and can change at any time. Every property is described in the typings, so
your editor shows what it does.

### AnyFire

| Property | What to know |
|---|---|
| `mode` | `'volume'` is a 3D fluid, right from any angle. `'card'` is a 2D fluid on a quad that faces the camera, dozens for the price of one volume. `'auto'` (default) uses the volume up close and the card far away, with a cross-fade |
| `size` | scales the fire as in nature: a bigger one is also slower. The scale of the node multiplies it, and both can change while it burns |
| `intensity` | strength of the emitter, 0 to 1. Above 1 the fire is overfed |
| `floorEnabled`, `floorOffset` | a solid floor below the fire. Leave it off for torches |
| `useColliders`, `windScale` | whether it flows around `AnyFireCollider` nodes, and how much of the wind it feels |
| `ignites` | how fast its flames light the `AnyFireBurnable` objects they touch. 1 is a torch, 4 or more a flamethrower, 0 never lights anything |
| `lightEnabled`, `lightScale`, `shadowEnabled`, `sparksEnabled`, `smokeEnabled` | turn the parts on and off |
| `loopSound`, `soundDb`, `soundPitch` | played while it burns, louder with the flame: `'torch_loop'`, `'campfire_loop'`, a URL... |
| `volumeDistance`, `sleepDistance` | metres (at size 1) up to which `'auto'` burns in 3D, and beyond which nothing is simulated |

Events: `started`, `stopped`, `finished`. For your game logic: `isBurning()`, `isHot()`, `heatCentre()`, `heatRadius()`
and, for jets, `heatEnd()`, which is where the stream lands.

### AnyFireBurnable

It needs no special mesh, UVs or textures: the surface is sampled into a small 3D grid, and the fire spreads over it.

```js
burnable.ignite(hit.point);              // lights the surface around a point
burnable.igniteAll();                    // the whole object at once
burnable.extinguish(splash.point, 1);    // water
burnable.reset();                        // back to new
burnable.addEventListener('burntOut', (e) => console.log('consumed:', e.consumed));
```

- `vanishing`: names of the meshes that disappear as they burn, such as leaves and straw. `fireproof`: the ones that do not
  burn, such as stone and iron. Part of the name is enough.
- `spreadSpeed`, `climb`, `burnTime` and `emberTime` set the pace. `burningAtStart`: already on fire.
- Other fires light it, with no code: a torch held against it, a flamethrower, the crate next to it. `catchesFire: false`
  turns that off.
- The materials are swapped for copies that know how to burn, and come back when you call `dispose()`. Any material of
  three.js will do, also one with nodes of its own.
- Added a mesh, or changed one? Call `build()`: it measures the object again, and the object is back to new.
- An object that never burns costs nothing per frame, and neither does one that has burnt out.

### Explosions and physics

three.js has no physics, and AnyFire needs little of it: what a jet or a fireball hits, where the ground is, and something
to push. Without an engine, tell the server what is solid:

```js
const server = new AnyFireServer(renderer, scene, camera, { assets: '/anyfire/', solids: [walls, crates], ground: 0 });
```

For [Rapier](https://rapier.rs) there is an adapter, and a blast then pushes the bodies and throws the broken pieces:

```js
import RAPIER from '@dimforge/rapier3d-compat';
import { RapierPhysics } from 'anyfire/rapier';

await RAPIER.init();
const physics = new RapierPhysics(RAPIER, new RAPIER.World({ x: 0, y: -9.81, z: 0 }));
const server = new AnyFireServer(renderer, scene, camera, { assets: '/anyfire/', physics });

physics.link(body, crate);      // the crate moves with its body
physics.step(delta);            // once per frame, before server.update()
```

(If your game already steps the world, call `physics.sync()` after it instead.)

For any other engine, write an object with the function `raycast` and, if you want, `blast` and `throw`: see the type
`PhysicsAdapter`. An object with a method `onBlast(from, power)` is told when a blast reaches it.

An explosion throws hundreds of sparks, pieces and puffs of dust: `particles` multiplies them all, `dustColor` is the colour
of your ground, and `groundFires`, `scorch` and `flash` turn the rest on and off. Call `await server.prewarm('explosion', 2)`
on your loading screen, and the first one has nothing to compile in the middle of the game.

## Make your own fire

Start from one of the built-in profiles (`arcane`, `barrel_fire`, `brazier`, `burning_object`, `campfire`, `candle`,
`explosion`, `fireball`, `flamethrower`, `gas_burner`, `ground_fire`, `rocket`, `smoke_column`, `torch`) and change what you
want. Units are metres and seconds.

```js
import { AnyFireProfile } from 'anyfire';

const green = new AnyFireProfile('torch', { palette: 'tinted', tint: [0.2, 1, 0.4], buoyancy: 12 });
scene.add(new AnyFire(green));
green.set({ brightness: 3 });      // while it burns
```

The examples have a **[profile editor](https://alan-araya.github.io/AnyFire/editor.html)** that shows the flame while you
change it. It saves the profile as `.json`, as code or as a Godot `.tres`, and opens any of the files:

```js
const mine = AnyFireProfile.parse(await (await fetch('/my_fire.tres')).text());      // or .json
```

| To get | Change |
|---|---|
| longer flames | lower `burnRate` and `cooling`, more `fuel` |
| a faster, more nervous fire | more `buoyancy` and `turbulence`, smaller `eddySize` |
| tongues that bend in an S | `sway`, `swaySpeed` |
| black smoke | `dirtySmoke`, `smokeDensity`, a dark `smokeColor` |
| magic colours | `palette: 'tinted'` with a `tint`, or `'gradient'` from the coldest to the hottest gas |
| a flamethrower | `shape: 'jet'`: `jetLength`, `jetOpening`, `jetFall`. The stream leaves along the node's -Z |
| a finer simulation | `detail`. The cost grows with the cube of it |

`volumeSize` is the simulated box: leave room above the flame for the smoke.

## Cost and budgets

| Setting of the server | Default | What it does |
|---|---|---|
| `quality` | `'auto'` | cells of every fire. `'auto'` measures the GPU for a moment and picks `'low'`, `'medium'` or `'high'`; there is also `'ultra'` |
| `maxVolumes` | 6 | how many `'auto'` fires may be 3D at the same time, the nearest first |
| `maxCells` | 9 million, fewer on a slow GPU | 3D cells for the whole scene. Close to the limit, new fires get a coarser grid |
| `maxShadows` | 2 | how many fires cast real shadows, the nearest first |
| `maxLights` | 8 | how many fires light the scene, those that change most of what the camera sees first |
| `wind` | none | wind for the whole world, added to the `AnyFireWind` nodes |
| `timeScale`, `paused` | 1, off | slow motion and pause |

One campfire, per simulated step (there are 60 per second, at any frame rate):

| Quality | Cells | RTX 4060 laptop | Intel UHD |
|---|---|---|---|
| `'low'` | 0.17 million | 0.3 ms | 2.9 ms |
| `'medium'` | 0.54 million | 0.6 ms | 7.4 ms |
| `'high'` | 1.25 million | 0.8 ms | |
| `'ultra'` | 3.4 million | 1.8 ms | |

The scenes of the examples, with ground, trees, grass, shadows and bloom, a few seconds after everything caught fire:

| Scene | 3D fires | RTX 4060 laptop, `'high'`, 1600×900 | Intel UHD, `'auto'` (`'low'`), 1280×720 |
|---|---|---|---|
| campfire | 1 | 240 fps (limit of the screen) | 33 fps |
| burning house | 1 | 169 fps | 30 fps |
| hundred torches | 4 to 13, the others 2D | 175 fps | 17 fps |
| flamethrower | 6 | 108 fps | 20 fps |
| nine large objects at full blaze | 9 | 53 fps | 17 fps |

A campfire takes 37 MB of video memory at high quality; the nine objects, 252 MB. In JavaScript all the fires of a scene take
0.3 to 2 ms per frame.

## Tips

- **Lights.** three.js compiles the number of lights into every material, so AnyFire borrows them from a pool that never
  changes size while the game runs. With many fires, use `renderer.lighting = new ClusteredLighting()` (from
  `three/addons/lighting/ClusteredLighting.js`): the limit goes away and each fire gets its own light.
- **Picture.** The colours are HDR and expect tone mapping and bloom. The AgX of three.js washes flames out; `agx()` of this
  package is the curve that Godot uses, and keeps the orange:

  ```js
  import { RenderPipeline } from 'three/webgpu';
  import { pass } from 'three/tsl';
  import { bloom } from 'three/addons/tsl/display/BloomNode.js';
  import { agx } from 'anyfire';

  const picture = pass(scene, camera);
  const post = new RenderPipeline(renderer);
  post.outputColorTransform = false;      // agx() gives the final picture
  post.outputNode = agx(picture.add(bloom(picture, 0.34, 0.45, 1.15)));
  // and in the loop, post.render() instead of renderer.render(scene, camera)
  ```
- **Shadows** are the expensive part: a fire redraws those of everything around it. Lower `maxShadows` before `quality`, and
  turn off `castShadow` on the thing that carries the fire.
- **Two GPUs in one laptop?** Browsers on Windows ignore the request for the fast one. Choose it for the browser in
  Settings → System → Display → Graphics.
- **Taking things away.** Removing an object from the scene puts its fire away, and adding it again lights it. If it is not coming
  back, `discard(object)` also frees what three.js keeps to draw it.
- **More of the same.** `server.prefab()` loads each model once and shares it, so call it again for every copy. `clone()` works
  too, for a single node or for an object with its `AnyFireBurnable` inside.
- **Sound** starts with the first click or key, as browsers demand. `server.sounds.volume` and `server.sounds.enabled`
  control it; `sound: false` in the options leaves it out.

## Without WebGPU

The same scenes work in WebGL 2. Flames are drawn from animated noise, and objects burn with a simpler model that runs on the
CPU and sends the same events. The fireball of an explosion is built from puffs, with the same sparks, debris and dust around
it. Lights, embers and sounds are the same. There is no simulated smoke, and flames ignore colliders. `server.fallback` tells
which one you got, once `server.ready` resolves.

To try it on a machine that has WebGPU: `new WebGPURenderer({ forceWebGL: true })`.

## Coming from the Godot addon

The nodes, the profiles and the prefabs have the same names; `burn_time` becomes `burnTime`, signals become events, and enums
become lower-case strings (`AnyFire.Mode.VOLUME` is `'volume'`). What differs is that there is no engine loop to hook into:
you create the `AnyFireServer` and call `update()`. Metres, Y up and forward along -Z are the same in both.

The physics is not written twice. The WGSL here is converted from the GLSL of the addon, and a test plays the steps recorded in
Godot again in the browser and compares the gas cell by cell.

## Known limits

- It does not work with the classic `WebGLRenderer`.
- 2D fires ignore colliders and look flat when seen from right above. Use `'volume'` where that matters.
- The smoke is lit by its own fire and by the brightest directional light, not by other lamps.
- A 3D fire takes the 8 nearest colliders.
- `AnyFireBurnable` moves with the object, but does not follow a skeleton. It skips `InstancedMesh` and `BatchedMesh`.
- It was tested in Chrome on Windows, on an RTX 4060 and on an Intel UHD.

## License

MIT, by Alan Araya, with Claude Code. Models, textures and sounds were made for this project. The 2D mode was inspired by a
demo by rAnMA ([@r4nM4_64](https://x.com/r4nM4_64)), and pixels share samples in groups of four, an idea from Eric Penner's
"Shader Amortization using Pixel Quad Message Passing" (GPU Pro 2). No code or assets from either are used.
