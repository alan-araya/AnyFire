// As mesmas cenas do godot/tools/cross/medir.gd, montadas com os nós do pacote. Serve para comparar a
// imagem e, principalmente, os parâmetros que cada nó calcula: é a conferência da lógica em TypeScript.
import { AmbientLight, Color, DirectionalLight, Mesh, MeshStandardMaterial, NoToneMapping, type Object3D, PerspectiveCamera, PlaneGeometry, Euler, RenderPipeline, Scene, SRGBColorSpace, Vector3, WebGPURenderer } from 'three/webgpu';
import { pass, vec4 } from 'three/tsl';
import { agx, AnyFire, AnyFireBurnable, AnyFireCollider, AnyFireExplosion, AnyFireServer, type AnyFireProps, build, type NodeData, type PrefabName } from 'anyfire';
import { BURN, VOLUME } from '../anyfire/src/generated/layout.js';
import data from '../examples/src/scenes.json';

interface Info {
	case: string; profile: string; steps: number; param_bytes: number; t0: number; seed: number; card: boolean; prefab: string; sparks: boolean; props: Record<string, unknown>; wind: number[]; solids: boolean;
	track: number[][]; view: number[]; camera: { position: number[]; fov: number; near: number; far: number; basis: number[][] }; ground: { y: number; size: number };
	blast: number; shots: number[];
	burn?: { object: keyof typeof data.objects; at: number[]; radius: number; seed: number; cells: number[]; frames: number[]; log: number[][] };
	material: Record<string, number>; emission: number; lights: { position: number[]; energy: number }[];
}
declare const __CASES__: string;
const camel = (s: string) => s.replace(/_+(\w)/g, (_, c: string) => c.toUpperCase());
const load = async (name: string, file: string) => (await fetch(`/@fs/${__CASES__}/${name}/${file}`)).arrayBuffer();

const errors: string[] = [];
let renderer: WebGPURenderer | null = null;
let server: AnyFireServer | null = null;

async function settled() {
	await (renderer!.backend as unknown as { device: GPUDevice }).device.queue.onSubmittedWorkDone();
	await new Promise((ok) => setTimeout(ok, 0));
}

async function setUp(info: Info, shadows: boolean, antialias = false) {
	if (renderer) return;
	renderer = new WebGPURenderer({ antialias, powerPreference: 'high-performance' });
	renderer.setSize(info.view[0]!, info.view[1]!);
	renderer.toneMapping = NoToneMapping;
	renderer.shadowMap.enabled = shadows;
	document.body.append(renderer.domElement);
	await renderer.init();
	(renderer.backend as unknown as { device: GPUDevice }).device.addEventListener('uncapturederror', (e) => errors.push((e as GPUUncapturedErrorEvent).error.message));
}

/** A imagem do instante; com `film`, no tone mapping das cenas de exemplo (o --agx do medir.gd). */
async function draw(scene: Scene, camera: PerspectiveCamera, film: boolean) {
	if (film) {
		const post = new RenderPipeline(renderer!);
		post.outputColorTransform = false;
		post.outputNode = vec4(agx(pass(scene, camera, { samples: 4 } as never)), 1);
		post.render();
	} else renderer!.render(scene, camera);
	await new Promise((ok) => requestAnimationFrame(ok));
}

async function play(name: string, options: { shadows?: boolean; antialias?: boolean; keep?: boolean; film?: boolean } = {}) {
	const info = JSON.parse(new TextDecoder().decode(await load(name, 'info.json'))) as Info;
	const gold = new Float32Array(await load(name, 'params.bin'));
	await setUp(info, options.shadows ?? false, options.antialias);
	const scene = new Scene();
	const srgb = (r: number, g: number, b: number) => new Color().setRGB(r, g, b, SRGBColorSpace);
	scene.background = srgb(0.02, 0.025, 0.035);
	scene.add(new AmbientLight(srgb(0.3, 0.4, 0.6), 0.05 * Math.PI));
	const ground = new Mesh(new PlaneGeometry(info.ground.size, info.ground.size), new MeshStandardMaterial({ color: srgb(0.42, 0.37, 0.32), roughness: 1 }));
	ground.rotation.x = -Math.PI / 2;
	ground.position.y = info.ground.y;
	ground.receiveShadow = true;
	scene.add(ground);
	const c = info.camera;
	const camera = new PerspectiveCamera(c.fov, info.view[0]! / info.view[1]!, c.near, c.far);
	const place = (k: number) => {
		// a câmera acompanha o fogo, sempre à mesma distância
		const at = info.track[Math.min(k, info.track.length - 1)]!;
		const end = info.track.at(-1)!;
		camera.position.set(c.position[0]! + at[0]! - end[0]!, c.position[1]! + at[1]! - end[1]!, c.position[2]! + at[2]! - end[2]!);
		const b = c.basis.map((v) => new Vector3(...(v as [number, number, number])));
		camera.matrix.makeBasis(b[0]!, b[1]!, b[2]!);
		camera.quaternion.setFromRotationMatrix(camera.matrix);
	};
	server?.dispose();
	server = new AnyFireServer(renderer!, scene, camera, { assets: '/anyfire/', sound: false, quality: 'high', maxShadows: options.shadows ? 1 : 0 });
	server.wind.set(...(info.wind as [number, number, number]));
	const props = Object.fromEntries(Object.entries(info.props).map(([k, v]) => [camel(k), v])) as Partial<AnyFireProps>;
	const settings: Partial<AnyFireProps> = { mode: info.card ? 'card' : 'volume', seed: info.seed, sparksEnabled: info.sparks, shadowEnabled: options.shadows ?? false, ...props };
	let fire: AnyFire;
	let moved: Object3D;
	let burnable: AnyFireBurnable | null = null;
	if (info.burn) {
		moved = await build(data.objects[info.burn.object] as unknown as NodeData, server, { model: (p) => '/scenery/' + p.replace(/^assets\//, '') });
		moved.traverse((n) => { if (n instanceof AnyFireBurnable) burnable = n; });
		Object.assign(burnable!, { _seed: info.burn.seed, look: 1e5, loopSound: null });
		fire = null as unknown as AnyFire;
		const sun = new DirectionalLight(0xffffff, 1.2 * Math.PI);
		sun.position.set(0, 0, 1).applyEuler(new Euler(-40 * Math.PI / 180, 35 * Math.PI / 180, 0, 'YXZ'));
		scene.add(sun);
	} else if (info.prefab) {
		const made = await server.prefab(info.prefab as PrefabName);
		fire = Object.assign(made.fire, settings);
		moved = made;
	} else moved = fire = new AnyFire({ profile: info.profile as never, ...settings });
	if (info.solids) {
		const ball = new AnyFireCollider({ shape: 'sphere', radius: 0.16 });
		ball.position.set(0.25, 0.75, 0);
		const wall = new AnyFireCollider({ shape: 'box', size: [0.1, 0.8, 0.9] });
		wall.position.set(0.55, 0.4, 0.1);
		wall.rotation.y = 0.4;
		scene.add(ball, wall);
	}
	scene.add(moved);
	await server.ready;

	// espia o que o nó manda para a GPU
	const sent: Float32Array[] = [];
	const sentBurn: Float32Array[] = [];
	const spy = server as unknown as { gpu: { params(d: Float32Array): number }; cards: { sim: { step(d: Float32Array, ...rest: unknown[]): void } } };
	if (info.card) {
		const step = spy.cards.sim.step.bind(spy.cards.sim);
		spy.cards.sim.step = (d, ...rest) => { sent.push(d.slice(0, 64)); step(d, ...rest); };
	} else {
		const put = spy.gpu.params.bind(spy.gpu);
		spy.gpu.params = (d) => { if (d.length === VOLUME.floats) sent.push(d.slice()); else if (d.length === BURN.floats) sentBurn.push(d.slice()); return put(d); };
	}
	// o primeiro passo gravado já tinha um passo de relógio
	const dt = 1 / 60;
	server.time = info.t0 - (info.card ? 0 : dt);
	const b = burnable as AnyFireBurnable | null;
	const log: number[][] = [];
	if (b && info.burn) {
		server.update(0);
		b.ignite(new Vector3(...(info.burn.at as [number, number, number])), info.burn.radius);
		fire = Object.assign(b.fire!, { seed: info.seed, sparksEnabled: false, shadowEnabled: false });
	}
	for (let k = 0; k < info.steps; k++) {
		place(k);
		if (!info.prefab && !b) fire.position.set(...(info.track[k] as [number, number, number]));
		server.update(dt);
		if (b) log.push([b.burning, b.consumed]);
		// (a leitura da luz chega alguns quadros depois, como no Godot)
		if (k % 2 === 1) await settled();
	}
	await settled();
	await draw(scene, camera, options.film ?? false);

	const floats = info.param_bytes / 4;
	const worst: { step: number; field: string; godot: number; here: number; off: number }[] = [];
	const names = Object.entries(VOLUME).filter(([k]) => k !== 'floats') as [string, number][];
	for (let k = 0; k < Math.min(sent.length, info.steps); k++) {
		for (let i = 0; i < floats; i++) {
			const a = gold[k * floats + i]!;
			const b = sent[k]![i]!;
			const off = Math.abs(a - b) / Math.max(Math.abs(a), 0.02);
			if (off > 1e-3) {
				const field = info.card ? `card[${i}]` : `${names.filter(([, at]) => at <= i).at(-1)![0]}+${i - names.filter(([, at]) => at <= i).at(-1)![1]}`;
				worst.push({ step: k, field, godot: a, here: b, off });
			}
		}
	}
	if (info.burn && b) {
		// a grade tirada da malha e o que vai para a simulação da queima
		const goldBurn = new Float32Array(await load(name, 'burn_params.bin'));
		const goldSurface = new Uint8Array(await load(name, 'surface.bin'));
		const { cells, surface } = b._grid!;
		if (cells.join() !== info.burn.cells.join()) worst.push({ step: -1, field: `células ${cells.join('×')} em vez de ${info.burn.cells.join('×')}`, godot: 0, here: 0, off: 1 });
		else {
			let far = 0;
			for (let i = 0; i < surface.length; i++) if (Math.abs(surface[i]! - goldSurface[i]!) > 2) far++;
			// (uma face bem na divisa cai para um lado ou para o outro conforme o último bit)
			if (far > surface.length * 0.01) worst.push({ step: -1, field: 'superfície', godot: goldSurface.length, here: far, off: far / surface.length });
		}
		const own = Object.entries(BURN).filter(([k]) => k !== 'floats') as [string, number][];
		const stride = goldBurn.length / info.burn.frames.length;      // (o bloco do Godot tem uma sobra no fim)
		for (let k = 0; k < Math.min(sentBurn.length, info.burn.frames.length); k++) {
			for (let i = 0; i < BURN.floats; i++) {
				const g = goldBurn[k * stride + i]!;
				const h = sentBurn[k]![i]!;
				const off = Math.abs(g - h) / Math.max(Math.abs(g), 0.02);
				const [field, at] = own.filter(([, x]) => x <= i).at(-1)!;
				if (off > 1e-3) worst.push({ step: k, field: `burn.${field}+${i - at}`, godot: g, here: h, off });
			}
		}
	}
	worst.sort((x, y) => x.step - y.step || y.off - x.off);
	const light = fire._lights.map((l) => ({ at: l.position.toArray().map((x) => +x.toFixed(3)), energy: +l.energy.toFixed(3) }));
	return { burnt: info.burn ? { godot: info.burn.log.at(-1), here: log.at(-1) } : null, sent: sent.length, steps: info.steps, wrong: worst.length, first: worst.slice(0, 6), emission: [info.emission, fire.emission()], light, godotLight: info.lights.map((l) => ({ at: l.position.map((x) => +x.toFixed(3)), energy: +l.energy.toFixed(3) })), errors: [...new Set(errors)].slice(0, 4) };
}

/** A explosão inteira, com o mesmo sorteio das partículas: prepara, e depois anda até cada foto. */
let blasting: { steps: number; camera: PerspectiveCamera; scene: Scene } | null = null;
async function blast(name: string) {
	const info = JSON.parse(new TextDecoder().decode(await load(name, 'info.json'))) as Info;
	await setUp(info, false);
	const scene = new Scene();
	const srgb = (r: number, g: number, b: number) => new Color().setRGB(r, g, b, SRGBColorSpace);
	scene.background = srgb(0.45, 0.55, 0.7);
	scene.add(new AmbientLight(srgb(0.3, 0.4, 0.6), 0.6 * Math.PI));
	const sun = new DirectionalLight(0xffffff, 1.2 * Math.PI);
	sun.position.set(0, 0, 1).applyEuler(new Euler(-40 * Math.PI / 180, 35 * Math.PI / 180, 0, 'YXZ'));
	scene.add(sun);
	const ground = new Mesh(new PlaneGeometry(120, 120), new MeshStandardMaterial({ color: srgb(0.42, 0.37, 0.32), roughness: 1 }));
	ground.rotation.x = -Math.PI / 2;
	scene.add(ground);
	const c = info.camera;
	const camera = new PerspectiveCamera(c.fov, info.view[0]! / info.view[1]!, c.near, c.far);
	camera.position.set(...(c.position as [number, number, number]));
	const b = c.basis.map((v) => new Vector3(...(v as [number, number, number])));
	camera.quaternion.setFromRotationMatrix(camera.matrix.makeBasis(b[0]!, b[1]!, b[2]!));
	server?.dispose();
	server = new AnyFireServer(renderer!, scene, camera, { assets: '/anyfire/', sound: false, quality: 'high', maxShadows: 0, ground: 0 });
	await server.ready;
	const e = new AnyFireExplosion({ autoplay: false, groundFires: 0 });
	e.position.y = info.blast;
	Object.assign(e.fire, { seed: info.seed, sparksEnabled: false, shadowEnabled: false });
	scene.add(e);
	server.update(0);
	server.time = info.t0 - 1 / 60;
	e.explode();
	e._blast!.state.seed = 0.42;
	(e as unknown as { mark: Object3D }).mark.quaternion.identity();
	// as texturas dos tufos e da marca
	await Promise.all(['pictures/puffs.webp', 'pictures/scorch.webp'].map(async (p) => {
		const t = server!.assets.picture(p, false, false);
		while (!t.image) await new Promise((ok) => setTimeout(ok, 20));
	}));
	blasting = { steps: 0, camera, scene };
	return info.shots;
}
async function blastTo(step: number, film = false) {
	const b = blasting!;
	for (; b.steps < step; b.steps++) {
		server!.update(1 / 60);
		if (b.steps % 2 === 1) await settled();
	}
	await settled();
	await draw(b.scene, b.camera, film);
	return [...new Set(errors)].slice(0, 3);
}

Object.assign(window, { play, blast, blastTo });
