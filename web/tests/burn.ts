// start: a mesma queima do godot/tools/cross/queima.gd, dez objetos acesos nos mesmos pontos por um minuto.
// contact: o mesmo que o godot/tools/anyfire/contato.gd, em quanto tempo acende uma caixa conforme a distância.
import { BoxGeometry, Mesh, MeshStandardMaterial, PerspectiveCamera, Scene, Vector3, WebGPURenderer } from 'three/webgpu';
import { AnyFire, AnyFireBurnable, AnyFireServer, build, type NodeData } from 'anyfire';
import data from '../examples/src/scenes.json';

const GAP = 80;
const GAPS = [0, 0.03, 0.06, 0.09, 0.12, 0.16, 0.2];
const NEIGHBOURS = [0.02, 0.1, 0.2, 0.35, 0.5, 0.8];

Object.assign(window, {
	async contact(what: string, k: number, seconds: number) {
		const renderer = new WebGPURenderer({ powerPreference: 'high-performance' });
		renderer.setSize(320, 180);
		await renderer.init();
		const scene = new Scene();
		const camera = new PerspectiveCamera(75, 16 / 9, 0.05, 4000);
		camera.position.set(0, 6, 24);
		camera.lookAt(0, 0, 0);
		const server = new AnyFireServer(renderer, scene, camera, { assets: '/anyfire/', sound: false, quality: 'high', maxShadows: 0 });
		await server.ready;
		const cases: { row: string; gap: number; time: number }[] = [];
		const crate = (at: Vector3, size: Vector3) => {
			const m = new Mesh(new BoxGeometry(size.x, size.y, size.z), new MeshStandardMaterial());
			m.position.copy(at);
			const b = new AnyFireBurnable();
			m.add(b);
			scene.add(m);
			return b;
		};
		const watch = (row: string, gap: number, b: AnyFireBurnable, then?: () => void) => {
			const c = { row, gap, time: -1 };
			b.addEventListener('ignited', () => { c.time = server.time; then?.(); });
			cases.push(c);
		};
		if (what === 'vizinhas') {
			NEIGHBOURS.forEach((gap, i) => {
				for (const where of ['lado', 'cima', 'viga']) {
					const size = where === 'viga' ? new Vector3(3, 0.4, 0.3) : new Vector3(0.8, 0.8, 0.8);
					const at = new Vector3(({ lado: -5, cima: 0, viga: 6 } as Record<string, number>)[where], 0.4, -4 * i);
					const lit = crate(at, size);
					const way = where === 'cima' ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
					watch(where, gap, crate(at.clone().addScaledVector(way, size.dot(way) * 0.5 + gap + 0.4), new Vector3(0.8, 0.8, 0.8)));
					if (where === 'viga') lit.igniteAll();
					else lit.ignite(at.clone().add(new Vector3(0, -0.2, 0.5)), 0.3);
				}
			});
		} else {
			const side = 0.5 * Math.max(k, 1);
			for (const mode of ['volume', 'card'] as const) {
				let x = -16;
				for (const where of ['lado', 'cima']) {
					for (const g of GAPS) {
						const f = new AnyFire({ profile: what as never, mode, shareCards: false });
						f.position.set(x, 0, mode === 'volume' ? -4 : 4);
						scene.add(f);
						const gap = where === 'lado' ? g * k : (0.1 + g * 2.5) * k;
						const at = where === 'lado' ? new Vector3(side * 0.5 + gap, side * 0.5 - 0.02, 0) : new Vector3(0, side * 0.5 + gap, 0);
						const b = crate(at.add(f.position), new Vector3(side, side, side));
						// basta saber quando acendeu: sem ela, as chamas não chegam ao caso vizinho
						watch(`${where} ${mode === 'volume' ? '3D' : '2D'}`, gap, b, () => setTimeout(() => { b.parent?.removeFromParent(); b.dispose(); }));
						x += 2.4;
					}
				}
			}
		}
		const { device } = renderer.backend as unknown as { device?: GPUDevice };
		for (let n = 1; server.time < seconds; n++) {
			server.update(1 / 60);
			if (n % 4 === 0) {
				await device?.queue.onSubmittedWorkDone();
				await new Promise((ok) => setTimeout(ok, 0));
			}
		}
		server.dispose();
		return cases;
	},

	async start(objects: Record<string, [number[], number]>) {
		const renderer = new WebGPURenderer({ powerPreference: 'high-performance' });
		renderer.setSize(320, 180);
		await renderer.init();
		const scene = new Scene();
		const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 4000);
		camera.position.set(0, 400, 0);
		camera.lookAt(0, 0, 0);
		const server = new AnyFireServer(renderer, scene, camera, { assets: '/anyfire/', sound: false, quality: 'high', maxCells: 4e7, maxShadows: 0 });
		await server.ready;
		const list: Record<string, AnyFireBurnable> = {};
		const names = Object.keys(objects);
		for (const [i, o] of names.entries()) {
			const thing = await build(data.objects[o as keyof typeof data.objects] as unknown as NodeData, server, { model: (p) => '/scenery/' + p.replace(/^assets\//, '') });
			thing.position.x = i * GAP;
			thing.traverse((n) => { if (n instanceof AnyFireBurnable) list[o] = Object.assign(n, { _seed: 0.37, catchesFire: false, loopSound: null }); });
			scene.add(thing);
		}
		server.update(0);
		for (const [i, o] of names.entries()) {
			const [at, radius] = objects[o]!;
			list[o]!.ignite(new Vector3(at[0]! + i * GAP, at[1], at[2]), radius);
			list[o]!.fire!.seed = 7;
		}
		const { device } = renderer.backend as unknown as { device?: GPUDevice };
		const log: Record<string, number[][]> = Object.fromEntries(names.map((n) => [n, []]));
		let n = 0;
		return Object.assign(window, {
			async run(steps: number) {
				for (let k = 0; k < steps; k++) {
					server.update(1 / 60);
					n++;
					if (n % 4 === 0) await device?.queue.onSubmittedWorkDone();
					if (n % 60 === 0) for (const o of names) log[o]!.push([list[o]!.burning, list[o]!.consumed].map((x) => +x.toFixed(4)));
				}
				return log;
			},
		}) && names.length;
	},
});
