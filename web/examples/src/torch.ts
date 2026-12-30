// A tocha do menu, como a do Godot: segue o cursor com atraso, e a chama é simulada. A cada quadro ela
// diz à página onde está a luz (em pixels da janela) e quanto brilha.
import { Color, NoToneMapping, PerspectiveCamera, RenderPipeline, Scene, Vector3, WebGPURenderer } from 'three/webgpu';
import { pass, vec4 } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { agx, AnyFireServer, type Prefab, type Quality } from 'anyfire';

export type OnLight = (x: number, y: number, strength: number) => void;

export class Torch {
	private mean = 0;
	private shown = 1;
	private chosen: Quality = 'high';
	private readonly mouse = { x: 0 };

	private constructor(private readonly canvas: HTMLCanvasElement, private readonly server: AnyFireServer, private readonly hand: Prefab) {}

	static async light(canvas: HTMLCanvasElement, quality: Quality | 'auto', onLight: OnLight): Promise<Torch> {
		const renderer = new WebGPURenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
		const fit = () => {
			const { clientWidth: w, clientHeight: h } = canvas;
			renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
			renderer.setSize(w, h, false);
			camera.aspect = w / h;
			camera.updateProjectionMatrix();
		};
		const scene = new Scene();
		scene.background = new Color(0x000000);
		const camera = new PerspectiveCamera(42, 1, 0.03, 50);
		camera.position.set(0, 0.86, 2.1);
		fit();
		await renderer.init();
		const server = new AnyFireServer(renderer, scene, camera, { quality, assets: `${import.meta.env.BASE_URL}anyfire/`, sound: false, maxShadows: 1 });
		const hand = await server.prefab('hand_torch');
		hand.position.y = 0.2;
		hand.fire.mode = 'volume';
		scene.add(hand);
		await server.ready;
		const me = new Torch(canvas, server, hand);
		me.chosen = server.quality;
		const picture = pass(scene, camera, { samples: 4 } as never);
		const seen = picture.getTextureNode();
		const post = new RenderPipeline(renderer);
		post.outputColorTransform = false;
		renderer.toneMapping = NoToneMapping;
		// (o preto do fundo some na página: a tela soma a luz dela)
		post.outputNode = vec4(agx(seen.add(bloom(seen, 0.34, 0.45, 1.15)), { exposure: 1 }), 1);
		addEventListener('resize', fit);
		addEventListener('pointermove', (e) => { me.mouse.x = e.clientX / innerWidth - 0.5; });
		const still = matchMedia('(prefers-reduced-motion: reduce)');
		let last = 0;
		let age = 0;
		void renderer.setAnimationLoop((now) => {
			const delta = last ? Math.min((now - last) / 1000, 0.1) : 1 / 60;
			last = now;
			// quem pediu menos movimento vê a chama acender e parar
			if (still.matches && (age += delta) > 3) return;
			me.tick(delta, camera, onLight, still.matches);
			post.render();
		});
		return me;
	}

	private tick(delta: number, camera: PerspectiveCamera, onLight: OnLight, calm: boolean): void {
		const { hand, server, canvas } = this;
		const before = hand.position.x;
		const slow = 1 - Math.exp(-delta * 4.4);
		if (!calm) hand.position.x += (this.mouse.x * 0.16 - before) * slow;
		const lean = Math.min(Math.max(((before - hand.position.x) / Math.max(delta, 1e-3)) * 0.23, -0.5), 0.5);
		hand.rotation.z += (lean - hand.rotation.z) * (1 - Math.exp(-delta * 7.7));
		server.update(delta);
		const { fire } = hand;
		const e = fire.emission();
		this.mean += (e - this.mean) * (1 - Math.exp(-delta * (this.mean > 0 ? 0.5 : 60)));
		const ratio = this.mean > 0 ? Math.min(e / this.mean, 2) : 0;
		this.shown += (ratio - this.shown) * (1 - Math.exp(-delta * 14));
		const p = fire.heatCentre(new Vector3()).project(camera);
		const r = canvas.getBoundingClientRect();
		onLight(r.left + (p.x * 0.5 + 0.5) * r.width, r.top + (0.5 - p.y * 0.5) * r.height, calm ? 1 : this.shown);
	}

	setQuality(q: Quality | 'auto'): void {
		this.server.quality = q === 'auto' ? this.chosen : q;
		this.hand.fire.restart();
	}
}
