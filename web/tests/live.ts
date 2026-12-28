// O pacote como um jogo o usa: a cena anda sozinha e o teste muda uma coisa de cada vez (antialias,
// pós-processamento, câmera ortográfica, sombras, muitas luzes).
import {
	ACESFilmicToneMapping, AmbientLight, BoxGeometry, type Camera, GPUTimer, Mesh, MeshStandardMaterial, OrthographicCamera, PerspectiveCamera, PlaneGeometry, RenderPipeline, Scene, Vector3, WebGPURenderer,
} from 'three/webgpu';
import { pass } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { ClusteredLighting } from 'three/addons/lighting/ClusteredLighting.js';
import { AnyFire, AnyFireServer, type AnyFireProps, type ServerOptions } from 'anyfire';

export interface Setup {
	fires: (Partial<AnyFireProps> & { at: [number, number, number] })[];
	antialias?: boolean;
	post?: boolean;
	ortho?: boolean;
	shadows?: boolean;
	clustered?: boolean;
	boxes?: boolean;
	size?: [number, number];
	from?: [number, number, number];
	to?: [number, number, number];
	server?: ServerOptions;
}

const errors: string[] = [];
let stop = () => {};

async function start(s: Setup) {
	stop();
	errors.length = 0;
	const [w, h] = s.size ?? [innerWidth, innerHeight];
	const renderer = new WebGPURenderer({ antialias: s.antialias ?? false, powerPreference: 'high-performance' });
	renderer.setSize(w, h);
	renderer.toneMapping = ACESFilmicToneMapping;
	renderer.shadowMap.enabled = s.shadows ?? false;
	if (s.clustered) renderer.lighting = new ClusteredLighting();
	document.body.replaceChildren(renderer.domElement);
	await renderer.init();
	const { device } = renderer.backend as unknown as { device: GPUDevice };
	device.addEventListener('uncapturederror', (e) => errors.push((e as GPUUncapturedErrorEvent).error.message));
	const scene = new Scene();
	scene.add(new AmbientLight(0x8899cc, 0.12));
	const solid = (o: Mesh) => { o.castShadow = o.receiveShadow = true; scene.add(o); return o; };
	const ground = solid(new Mesh(new PlaneGeometry(60, 60, 8, 8), new MeshStandardMaterial({ color: 0x8a7a68, roughness: 1 })));
	ground.rotation.x = -Math.PI / 2;
	if (s.boxes ?? true) {
		for (const [x, z, t] of [[-0.9, -0.5, 0.7], [0.8, 0.55, 0.45], [0.15, -1.3, 1.6], [-0.35, 0.8, 0.3]] as const) {
			const b = solid(new Mesh(new BoxGeometry(0.3, t, 0.3), new MeshStandardMaterial({ color: 0x9a8f85, roughness: 0.8 })));
			b.position.set(x, t / 2, z);
			b.rotation.y = x * 2;
		}
	}
	let camera: Camera;
	if (s.ortho) {
		camera = new OrthographicCamera((-1.4 * w) / h, (1.4 * w) / h, 1.4, -1.4, 0.05, 60);
	} else camera = new PerspectiveCamera(45, w / h, 0.05, 100);
	camera.position.set(...(s.from ?? [2.2, 1.3, 2.6]));
	camera.lookAt(new Vector3(...(s.to ?? [0, 0.6, 0])));
	const server = new AnyFireServer(renderer, scene, camera, s.server);
	const fires = s.fires.map(({ at, ...props }) => {
		const f = new AnyFire({ seed: 3, ...props });
		f.position.set(...at);
		scene.add(f);
		return f;
	});
	let post: RenderPipeline | null = null;
	if (s.post) {
		post = new RenderPipeline(renderer);
		const picture = pass(scene, camera);
		const color = picture.getTextureNode();
		post.outputNode = color.add(bloom(color, 0.35, 0.4, 0.8));
	}
	await server.ready;
	server.timing = true;
	const cost = { frames: 0, began: 0, cpu: 0, update: 0, sim: [] as number[], draw: [] as number[], slow: 0 };
	const timer = new GPUTimer(renderer);
	let last = 0;
	const tick = (now: number) => {
		if (last) {
			cost.frames++;
			if (now - last > 34) cost.slow++;
		} else cost.began = now;
		last = now;
		server.update();
		cost.update += server.cpuMs;
		const t = performance.now();
		const timed = cost.frames % 10 === 0;
		if (timed) timer.begin();
		if (post) post.render(); else renderer.render(scene, camera);
		if (timed) void timer.end().then((r) => { if (r) cost.draw.push(r.delta); });
		cost.cpu += performance.now() - t;
		if (server.gpuMs) cost.sim.push(server.gpuMs);
	};
	void renderer.setAnimationLoop(tick);
	stop = () => { void renderer.setAnimationLoop(null); server.dispose(); renderer.dispose(); };
	const middle = (a: number[]) => (a.length ? [...a].sort((x, y) => x - y)[a.length >> 1]! : -1);
	Object.assign(window, {
		live: { renderer, scene, camera, server, fires },
		// custo com a GPU ocupada o tempo todo: muito mais estável do que medir com ela dormindo entre os quadros
		cost: async (n = 40) => {
			void renderer.setAnimationLoop(null);
			const draw = () => { if (post) post.render(); else renderer.render(scene, camera); };
			const time = async (work: () => void, times: number) => {
				for (let i = 0; i < 6; i++) work();
				await device.queue.onSubmittedWorkDone();
				const t = performance.now();
				for (let i = 0; i < times; i++) work();
				await device.queue.onSubmittedWorkDone();
				return (performance.now() - t) / times;
			};
			const picture = await time(draw, n);
			const step = await time(() => server.update(1 / 60), n);
			void renderer.setAnimationLoop(tick);
			return { draw: +picture.toFixed(2), step: +step.toFixed(2) };
		},
		reset: () => { last = 0; Object.assign(cost, { frames: 0, cpu: 0, update: 0, sim: [], draw: [], slow: 0 }); },
		result: () => ({
			fps: +((cost.frames * 1000) / (last - cost.began)).toFixed(1), frames: cost.frames, slow: cost.slow, simulationGpu: +middle(cost.sim).toFixed(2), drawGpu: +middle(cost.draw).toFixed(2),
			updateCpu: +(cost.update / cost.frames).toFixed(2), renderCpu: +(cost.cpu / cost.frames).toFixed(2), quality: server.quality, speed: +server.speed.toFixed(2), ...server.report(),
			how: fires.map((f) => f.representation()).join(), errors: [...new Set(errors)].slice(0, 4),
		}),
	});
	return { backend: renderer.backend.constructor.name, quality: server.quality, speed: server.speed, maxCells: server.maxCells };
}

Object.assign(window, { start });
