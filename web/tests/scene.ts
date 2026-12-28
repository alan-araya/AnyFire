// As mesmas cenas do godot/tools/cross/medir.gd, montadas com os nós do pacote. Serve para comparar a
// imagem e, principalmente, os parâmetros que cada nó calcula: é a conferência da lógica em TypeScript.
import { AmbientLight, Color, Mesh, MeshStandardMaterial, NoToneMapping, type Object3D, PerspectiveCamera, PlaneGeometry, Scene, SRGBColorSpace, Vector3, WebGPURenderer } from 'three/webgpu';
import { AnyFire, AnyFireCollider, AnyFireServer, type AnyFireProps, type PrefabName } from 'anyfire';
import { VOLUME } from '../anyfire/src/generated/layout.js';

interface Info {
	case: string; profile: string; steps: number; param_bytes: number; t0: number; seed: number; card: boolean; prefab: string; sparks: boolean; props: Record<string, unknown>; wind: number[]; solids: boolean;
	track: number[][]; view: number[]; camera: { position: number[]; fov: number; near: number; far: number; basis: number[][] }; ground: { y: number; size: number };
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

async function play(name: string, options: { shadows?: boolean; antialias?: boolean; keep?: boolean } = {}) {
	const info = JSON.parse(new TextDecoder().decode(await load(name, 'info.json'))) as Info;
	const gold = new Float32Array(await load(name, 'params.bin'));
	if (!renderer) {
		renderer = new WebGPURenderer({ antialias: options.antialias ?? false, powerPreference: 'high-performance' });
		renderer.setSize(info.view[0]!, info.view[1]!);
		renderer.toneMapping = NoToneMapping;
		renderer.shadowMap.enabled = options.shadows ?? false;
		document.body.append(renderer.domElement);
		await renderer.init();
		(renderer.backend as unknown as { device: GPUDevice }).device.addEventListener('uncapturederror', (e) => errors.push((e as GPUUncapturedErrorEvent).error.message));
	}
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
	server = new AnyFireServer(renderer, scene, camera, { assets: '/anyfire/', sound: false, quality: 'high', maxShadows: options.shadows ? 1 : 0 });
	server.wind.set(...(info.wind as [number, number, number]));
	const props = Object.fromEntries(Object.entries(info.props).map(([k, v]) => [camel(k), v])) as Partial<AnyFireProps>;
	const settings: Partial<AnyFireProps> = { mode: info.card ? 'card' : 'volume', seed: info.seed, sparksEnabled: info.sparks, shadowEnabled: options.shadows ?? false, ...props };
	let fire: AnyFire;
	let moved: Object3D;
	if (info.prefab) {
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
	const spy = server as unknown as { gpu: { params(d: Float32Array): number }; cards: { sim: { step(d: Float32Array, ...rest: unknown[]): void } } };
	if (info.card) {
		const step = spy.cards.sim.step.bind(spy.cards.sim);
		spy.cards.sim.step = (d, ...rest) => { sent.push(d.slice(0, 64)); step(d, ...rest); };
	} else {
		const put = spy.gpu.params.bind(spy.gpu);
		spy.gpu.params = (d) => { if (d.length === VOLUME.floats) sent.push(d.slice()); return put(d); };
	}
	// o primeiro passo gravado já tinha um passo de relógio
	const dt = 1 / 60;
	server.time = info.t0 - (info.card ? 0 : dt);
	for (let k = 0; k < info.steps; k++) {
		place(k);
		if (!info.prefab) fire.position.set(...(info.track[k] as [number, number, number]));
		server.update(dt);
		// (a leitura da luz chega alguns quadros depois, como no Godot)
		if (k % 2 === 1) await settled();
	}
	await settled();
	renderer.render(scene, camera);
	await new Promise((ok) => requestAnimationFrame(ok));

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
	worst.sort((x, y) => x.step - y.step || y.off - x.off);
	const light = fire._lights.map((l) => ({ at: l.position.toArray().map((x) => +x.toFixed(3)), energy: +l.energy.toFixed(3) }));
	return { sent: sent.length, steps: info.steps, wrong: worst.length, first: worst.slice(0, 6), emission: [info.emission, fire.emission()], light, godotLight: info.lights.map((l) => ({ at: l.position.map((x) => +x.toFixed(3)), energy: +l.energy.toFixed(3) })), errors: [...new Set(errors)].slice(0, 4) };
}

Object.assign(window, { play });
