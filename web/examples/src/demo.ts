// Base das cenas de exemplo. O fogo está todo nos nós que vêm do scenes.json; aqui ficam o
// renderizador, a câmera, a interface, os atalhos comuns e o que serve para testar.
//
// Endereço: scene.html?scene=campfire, e para testes:
//   &q=low|medium|high|ultra   qualidade (sem isso, a que a placa aguenta)
//   &hud=0                     sem interface      &auto=1   a cena se comanda sozinha
//   &cam=x,y,z,ax,ay,az        posição e alvo     &slow=0.2 câmera lenta
//   &webgl=1                   como num navegador sem WebGPU
import { InstancedMesh, NoToneMapping, type Ray, Raycaster, RenderPipeline, Scene, type Object3D, type PerspectiveCamera, Vector2, Vector3, WebGPURenderer, type Intersection } from 'three/webgpu';
import { pass, vec4 } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';
import { ClusteredLighting } from 'three/addons/lighting/ClusteredLighting.js';
import { agx, type AnyFireBurnable, AnyFireServer, type Quality } from 'anyfire';
import { Air } from './air.js';
import { type DemoCamera, FreeCamera, OrbitCamera } from './cameras.js';
import { SCENES, type SceneId } from './catalog.js';
import { type Hint, Hud, notice } from './hud.js';
import { num, tr } from './i18n.js';
import type { Solids } from './solids.js';
import { createWorld, type World } from './world.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any;

export const query = new URLSearchParams(location.search);

/**
 * O que a cena em volta do fogo gasta em cada qualidade: milhões de pixels, amostras de antialias (1: um
 * filtro na imagem pronta, bem mais barato) e quanto do capim. Numa placa integrada, capim e pixels pesam mais que o fogo.
 */
const SCENERY: Record<Quality, { pixels: number; samples: number; grass: number }> = {
	low: { pixels: 0.95, samples: 1, grass: 0.35 }, medium: { pixels: 1.6, samples: 4, grass: 0.7 }, high: { pixels: 2.6, samples: 4, grass: 1 }, ultra: { pixels: 2.6, samples: 4, grass: 1 },
};

/** O AnyFireBurnable dentro de um nó (ou acima dele). */
export function burnableOf(node: Object3D): AnyFireBurnable | null {
	for (let n: Object3D | null = node; n; n = n.parent) {
		const b = n.children.find((c) => 'isAnyFireBurnable' in c);
		if (b) return b as AnyFireBurnable;
	}
	return null;
}

export abstract class Demo {
	readonly id: SceneId;
	readonly scene = new Scene();
	renderer!: WebGPURenderer;
	server!: AnyFireServer;
	world!: World;
	camera!: DemoCamera;
	hud!: Hud;
	clock = 0;
	auto = query.has('auto');
	/** Onde está o cursor, de -1 a 1, e se ele já se mexeu. */
	readonly mouse = new Vector2(0, 0);
	mouseSeen = false;
	/** Muitas luzes ao mesmo tempo. */
	protected manyLights = false;
	/** A cena tem física. */
	protected solid = false;
	protected solids: Solids | null = null;

	private post!: RenderPipeline;
	private air: Air | null = null;
	private last = 0;
	private frames = 0;
	private statClock = 0;
	/** Milhões de pixels da imagem. */
	private pixels = SCENERY.high.pixels;
	/** Quantas vezes ainda pode baixar, na qualidade automática. */
	private drops = 0;
	private slow = { time: 0, frames: 0 };
	private fit = () => {};
	private readonly picker = new Raycaster();
	/** Os testes ligam: tempos de cada quadro, em ms. */
	perf: { frame: number; js: number; fire: number; gpu: number; at: number }[] | null = null;

	constructor(id: SceneId) {
		this.id = id;
	}

	// ---- ganchos de cada cena -----------------------------------------------------------------------

	/** A cena já está montada; `server` e `world` existem. */
	protected async ready(): Promise<void> {}
	protected process(_delta: number): void {}
	/** Tecla apertada (KeyboardEvent.code); devolva true se tratou. */
	protected key(_code: string): boolean { return false; }
	protected hints(): Hint[] { return []; }
	/** Linha de situação do painel, já traduzida. */
	protected status(): string { return ''; }
	/** O que a física tem de conhecer triângulo a triângulo. */
	protected exact(): Object3D[] { return []; }
	/** Apertou (botão 0) no meio da cena. */
	protected press(_e: PointerEvent): void {}

	// ---- partida ---------------------------------------------------------------------------------------

	async start(): Promise<void> {
		const wait = notice(tr('Loading…'));
		const renderer = this.renderer = new WebGPURenderer({ antialias: false, powerPreference: 'high-performance', forceWebGL: query.get('webgl') === '1' });
		if (this.manyLights) renderer.lighting = new ClusteredLighting();
		renderer.shadowMap.enabled = true;
		// a imagem se ajusta à janela, com um teto de pixels: o traçado de raios sente cada um
		const fit = this.fit = () => {
			const ratio = Math.min(devicePixelRatio, Math.sqrt((this.pixels * 1e6) / (innerWidth * innerHeight)));
			renderer.setPixelRatio(ratio);
			renderer.setSize(innerWidth, innerHeight);
			this.camera?.fit();
		};
		document.body.prepend(renderer.domElement);
		renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
		fit();
		await renderer.init();

		const asked = query.get('q') ?? sessionStorage.getItem('anyfire-quality');
		if (this.solid) this.solids = await (await import('./solids.js')).Solids.create();
		this.server = new AnyFireServer(renderer, this.scene, null as unknown as PerspectiveCamera, {
			physics: this.solids ?? undefined,
			quality: (asked as Quality | null) ?? 'auto', assets: `${import.meta.env.BASE_URL}anyfire/`,
		});
		this.server.timeScale = Number(query.get('slow') ?? 1);
		const { source } = SCENES.find((s) => s.id === this.id)!;
		this.world = await createWorld(source, this.scene, this.server);
		const { camera: c, props, look } = this.world;
		this.solids?.fill(this.world, this.exact());
		this.camera = c.type === 'FreeCamera' ? new FreeCamera(c, renderer.domElement) : new OrbitCamera(c, renderer.domElement);
		this.scene.add(this.camera);
		this.server.camera = this.camera;
		this.server.sounds.open(this.camera);
		fit();
		addEventListener('resize', fit);

		// brilho no ar, bloom, tone mapping e saturação, nesta ordem, como no Godot
		await this.server.ready;
		const cost = SCENERY[this.server.quality];
		this.pixels = cost.pixels;
		this.drops = asked ? 0 : 3;
		fit();
		this.scene.traverse((o) => { if (o instanceof InstancedMesh) o.count = Math.round(o.count * cost.grass); });
		const picture = pass(this.scene, this.camera, { samples: cost.samples } as never);
		const seen: Node = picture.getTextureNode();
		let linear = seen;
		if (look.air && this.server.quality !== 'low') {
			this.air = new Air(this.server);
			linear = this.air.node(seen, picture.getTextureNode('depth'), look.air);
		}
		const glow: Node = bloom(seen, look.bloom, 0.45, look.threshold);
		glow.smoothWidth.value = 2;      // glow_hdr_scale do Godot
		this.post = new RenderPipeline(renderer);
		this.post.outputColorTransform = false;
		const shown = vec4(agx(linear.add(glow), { exposure: look.exposure, saturation: look.saturation }), 1);
		this.post.outputNode = cost.samples > 1 ? shown : fxaa(shown);
		renderer.toneMapping = NoToneMapping;

		await this.ready();
		// os programas de tudo o que há na cena, antes do primeiro quadro
		this.server.update(0);
		await picture.compileAsync(renderer);
		const at = query.get('cam')?.split(',').map(Number);
		if (at?.length === 6) this.camera.place(new Vector3(at[0], at[1], at[2]), new Vector3(at[3], at[4], at[5]));
		this.hud = new Hud(props['title'] as string, props['text'] as string, [...this.hints(), ['Tab', 'next scene', () => this.go(1)], ['H', 'hide', () => this.hud.toggle()], ['Esc', 'menu', () => this.menu()]]);
		if (query.get('hud') === '0') this.hud.toggle();
		this.listen();
		this.server.timing = true;
		wait.remove();
		void renderer.setAnimationLoop((now) => this.frame(now));
	}

	private listen(): void {
		addEventListener('keydown', (e) => {
			if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
			if (this.key(e.code)) { e.preventDefault(); return; }
			if (e.code === 'Tab') { e.preventDefault(); this.go(e.shiftKey ? -1 : 1); }
			else if (e.code === 'KeyH') this.hud.toggle();
			else if (e.code === 'Escape') this.menu();
		});
		const track = (e: PointerEvent) => {
			this.mouse.set((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2);
			this.mouseSeen = true;
		};
		addEventListener('pointermove', track);
		this.renderer.domElement.addEventListener('pointerdown', (e) => {
			track(e);
			if (e.button === 0) this.press(e);
		});
	}

	go(step: number): void {
		const i = SCENES.findIndex((s) => s.id === this.id);
		const next = SCENES[(i + step + SCENES.length) % SCENES.length]!;
		const q = new URLSearchParams(location.search);
		q.set('scene', next.id);
		location.search = q.toString();
	}

	menu(): void {
		location.href = `${import.meta.env.BASE_URL}index.html`;
	}

	// ---- o quadro ----------------------------------------------------------------------------------------

	private frame(now: number): void {
		const delta = this.last ? Math.min((now - this.last) / 1000, 0.25) : 1 / 60;
		this.last = now;
		const began = performance.now();
		this.tick(delta);
		this.post.render();
		this.adapt(delta);
		this.perf?.push({ frame: delta * 1000, js: performance.now() - began, fire: this.server.cpuMs, gpu: this.server.gpuMs, at: this.clock });
		this.frames++;
		this.statClock += delta;
		if (this.statClock < 0.4) return;
		const r = this.server.report();
		this.hud.setStats(Math.round(this.frames / this.statClock), this.server.fallback ? [
			tr('without WebGPU: flames drawn, not simulated'),
			tr('fires: %d', r.fires),
		] : [
			tr('fire: %s ms of GPU per frame', num(this.server.gpuMs)),
			tr('fires: %d · 3D: %d (%s M cells) · 2D: %d', r.fires, r.volumes, num(r.cells / 1e6), r.cards),
			tr('%s quality', tr(this.server.quality)),
		]);
		this.statClock = this.frames = 0;
	}

	/** Na qualidade automática: se em dois segundos a cena não chega a 30 fps, a imagem perde um terço dos pixels. */
	private adapt(delta: number): void {
		if (this.drops <= 0 || this.clock < 1 || delta > 0.24) return;
		this.slow.time += delta;
		this.slow.frames++;
		if (this.slow.time < 2) return;
		const fps = this.slow.frames / this.slow.time;
		this.slow = { time: 0, frames: 0 };
		if (fps > 30) return;
		this.drops--;
		this.pixels = Math.max(Math.min(this.pixels, (innerWidth * innerHeight * devicePixelRatio ** 2) / 1e6) * 0.66, 0.3);
		this.fit();
	}

	/** Um quadro sem desenhar (os testes também chamam). */
	tick(delta: number): void {
		this.clock += delta;
		this.camera.update(delta, this.clock);
		this.process(delta);
		this.solids?.step(delta * this.server.timeScale);
		this.hud.setStatus(this.status());
		this.server.update(delta);
		this.air?.update(this.camera, this.world.suns);
	}

	draw(): void {
		this.post.render();
	}

	/** Para os testes: para o relógio e anda `seconds` em passos fixos. */
	async advance(seconds: number): Promise<void> {
		void this.renderer.setAnimationLoop(null);
		const { device } = this.renderer.backend as unknown as { device?: GPUDevice };
		for (let i = 0; i < Math.round(seconds * 60); i++) {
			this.tick(1 / 60);
			if (i % 4 !== 3) continue;
			if (i % 12 === 11) this.draw();
			await device?.queue.onSubmittedWorkDone();
			await new Promise((ok) => setTimeout(ok, 0));
		}
		this.draw();
	}

	// ---- ajudas para as cenas ----------------------------------------------------------------------------

	/** O que está sob o cursor, entre os objetos dados. */
	/** O raio que sai do cursor. */
	protected get ray(): Ray {
		this.picker.setFromCamera(this.mouse, this.camera);
		return this.picker.ray;
	}

	pick(among: Object3D[] = [this.world.root]): Intersection | null {
		this.picker.setFromCamera(this.mouse, this.camera);
		return this.picker.intersectObjects(among, true).find((h) => h.object.visible && !h.object.name.startsWith('AnyFire')) ?? null;
	}
}
