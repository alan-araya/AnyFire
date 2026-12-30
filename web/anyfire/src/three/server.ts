import { type AudioListener, Box3, type Camera, DirectionalLight, Frustum, Group, type Light, Matrix4, type Object3D, type PerspectiveCamera, type Scene, Vector2, Vector3, type WebGPURenderer } from 'three/webgpu';
import { calibrate } from '../core/calibrate.js';
import { Gpu, type Int3 } from '../core/gpu.js';
import { AnyFireProfile, type ProfileSource, toLinear } from '../core/profile.js';
import { SparkPool, type Sparks } from '../core/sparks.js';
import { CpuSparks } from '../core/sparks-cpu.js';
import { MAX_COLLIDERS, Volume } from '../core/volume.js';
import type { Color3 } from '../generated/profiles.js';
import { AnyFire, cellsFor } from './any-fire.js';
import { Assets } from './assets.js';
import type { AnyFireBurnable } from './burnable.js';
import { ANY_FIRE_EXPLOSION_DEFAULTS } from '../generated/nodes.js';
import { Blast, countsOf, MAX_LUMPS } from './blast.js';
import { buildPrefab, type PrefabName, type PrefabOf } from './build.js';
import { Cards } from './cards.js';
import type { AnyFireCollider } from './collider.js';
import type { AnyFireExplosiveBarrel } from './barrel.js';
import type { AnyFireEmbers } from './embers.js';
import type { AnyFireExplosion, BlastListener } from './explosion.js';
import type { AnyFireProjectile } from './projectile.js';
import type { AnyFireWind } from './wind.js';
import { type FireLight, LightPool } from './lights.js';
import { Scorch, Shockwave } from './marks.js';
import { type PhysicsAdapter, SceneSolids } from './physics.js';
import { discard, leaveAll, settle, visible } from './registry.js';
import { type FireSound, Sounds } from './sounds.js';
import { SparkView } from './spark-view.js';
import { rampTexture } from './tsl.js';
import { VolumeView } from './volume-view.js';

export type Quality = 'low' | 'medium' | 'high' | 'ultra';

/** The nodes that do something on their own every frame, besides burning. */
type Actor = AnyFireEmbers | AnyFireExplosion | AnyFireProjectile | AnyFireExplosiveBarrel;
type AnyNode = AnyFire | AnyFireBurnable | AnyFireCollider | AnyFireWind | Actor;

const DT = 1 / 60;
const MAX_CELLS = 9_000_000;
const PRESSURE_SWEEPS: Record<Quality, number> = { low: 6, medium: 8, high: 10, ultra: 14 };
const VIEW_STEPS: Record<Quality, number> = { low: 48, medium: 80, high: 128, ultra: 192 };
/**
 * Ray march samples (millions, before skipping empty space) worth spending on a frame. With more
 * fire than that on screen, every fire takes longer steps.
 */
const VIEW_BUDGET: Record<Quality, number> = { low: 60, medium: 150, high: 300, ultra: 900 };
/** Shortest step of the ray march (cells): a GPU that runs at low quality has no time for more. */
const VIEW_STEP: Record<Quality, number> = { low: 1.4, medium: 1, high: 0.7, ultra: 0.7 };
/** Soft shadows: samples, rays that measure how soft each one is, and side of the map (pixels). */
const SHADOWS: Record<Quality, readonly [number, number, number]> = { low: [5, 0, 256], medium: [9, 5, 512], high: [14, 6, 512], ultra: [16, 8, 512] };
const CARD_SIZE: Record<Quality, readonly [number, number]> = { low: [64, 96], medium: [96, 144], high: [128, 192], ultra: [192, 288] };

export interface ServerOptions {
	/** Cells of every simulation. `auto` measures the GPU for a moment and chooses. */
	quality?: Quality | 'auto';
	/** How many AUTO fires may burn as 3D volumes at the same time (the nearest ones). */
	maxVolumes?: number;
	/** Budget of 3D cells for the whole scene. `auto` quality adjusts it to the GPU. */
	maxCells?: number;
	/** How many fires may cast real shadows at the same time (the nearest ones). */
	maxShadows?: number;
	/** How many fires may light the scene at the same time. Any number with ClusteredLighting. */
	maxLights?: number;
	/** What a jet and a fireball hit, and where an explosion looks for the ground. For a physics engine, see `physics`. */
	solids?: Object3D[];
	/** Height of a flat floor, when that is all the ground there is. */
	ground?: number;
	/** Adapter for the physics engine of your game. */
	physics?: PhysicsAdapter | undefined;
	/** Folder with the models and sounds of the package (`anyfire/assets`), as the browser sees it. */
	assets?: string;
	/** The listener of your game, if it has one. Otherwise the server puts its own on the camera. */
	listener?: AudioListener;
	/** Off: silent fires, and nothing to download for them. */
	sound?: boolean;
}

const sphere = { center: new Vector3(), radius: 1 };
const v = new Vector3();
const v2 = new Vector2();

/**
 * Runs every fire of a scene: fixed time step, GPU resources, level of detail, wind, sun.
 *
 *     const server = new AnyFireServer(renderer, scene, camera);
 *     scene.add(new AnyFire('campfire'));
 *
 *     renderer.setAnimationLoop(() => {
 *         server.update();
 *         renderer.render(scene, camera);
 *     });
 */
export class AnyFireServer {
	readonly renderer: WebGPURenderer;
	readonly scene: Scene;
	/** The camera the player looks through. Change it whenever you change yours. */
	camera: Camera;

	/** Cells of every simulation. Applies to fires lit from now on (`restart()` applies it to one that already burns). */
	get quality(): Quality { return this.level; }
	set quality(v: Quality) { this.level = this.chosen = v; }
	private level: Quality = 'high';
	/** What the game asked for: it wins over what `auto` finds out, even if it comes while that is measuring. */
	private chosen: Quality | null = null;
	/** How many AUTO fires may burn as 3D volumes at the same time (the nearest ones). */
	maxVolumes = 6;
	/**
	 * Budget of 3D cells for the whole scene. Fires lit when it is nearly used up get a coarser grid,
	 * so a chain of explosions slows down gracefully instead of stalling.
	 */
	maxCells = MAX_CELLS;
	/** Global wind (m/s), added to the AnyFireWind nodes. */
	readonly wind = new Vector3();
	/**
	 * True without WebGPU (WebGL 2): flames are drawn from noise instead of simulated, without smoke, and
	 * objects burn on the CPU. Everything else is the same. Known once `ready`.
	 */
	get fallback(): boolean { return this.drawn; }
	private drawn = false;
	/** Freezes every simulation. */
	paused = false;
	/** Simulated seconds per real second (slow motion below 1). */
	timeScale = 1;
	/** Colour of the ambient light on the smoke (linear). Null: guessed from the lights of the scene. */
	ambientOverride: Color3 | null = null;
	/** Debug: shows the bare quads of the 2D fires. */
	showCards = false;
	/** What a jet, a fireball and an explosion find around them. */
	physics: PhysicsAdapter;
	/** Resolves when the GPU is ready and the quality chosen. Fires added before that wait for it. */
	readonly ready: Promise<void>;
	/** Speed of the GPU measured by `auto` quality: ms per step and million cells (0: not measured). */
	speed = 0;
	/** What the fires draw: internal, the first child of the scene to be named AnyFire. */
	readonly root = new Group();
	readonly lights: LightPool;
	/** Models, sounds and pictures of the package. */
	readonly assets: Assets;
	/** What is heard: `sounds.volume`, `sounds.enabled`. */
	readonly sounds: Sounds;

	/** @internal */ time = 0;
	/** @internal */ frames = 0;
	/** @internal */ readonly eye = new Vector3();
	/** @internal */ readonly right = new Vector3(1, 0, 0);
	/** @internal */ near = 0.1;
	/** @internal */ pixels: [number, number] = [1, 1];
	/** @internal */ windy = false;
	/** @internal */ viewStep = 1;
	/** @internal */ gpu: Gpu | null = null;
	/** @internal */ cards: Cards | null = null;
	/** @internal */ sparks: Sparks | null = null;
	private sparkView: SparkView | null = null;
	/** @internal */ readonly sun = { direction: new Vector3(0, 1, 0), light: new Vector3() };
	/** @internal */ readonly ambient = new Vector3(0.02, 0.02, 0.025);

	/** CPU time of the last update (ms). */
	cpuMs = 0;
	/** Measure the GPU time of the simulation, where the browser allows it (see `gpuMs`). */
	get timing(): boolean { return this.gpu?.timing ?? false; }
	set timing(on: boolean) { if (this.gpu) this.gpu.timing = on; }
	/** GPU time of the simulation in a recent frame (ms), while `timing` is on. */
	get gpuMs(): number { return this.gpu?.ms ?? 0; }

	private readonly options: ServerOptions;
	private readonly fires = new Set<AnyFire>();
	private readonly colliders = new Set<AnyFireCollider>();
	private readonly winds = new Set<AnyFireWind>();
	private readonly actors = new Set<Actor>();
	private timers: { left: number; run: () => void }[] = [];
	private pieces: { piece: Object3D; velocity: Vector3; axis: Vector3; turn: number; left: number }[] = [];
	/** Shown for a few frames with nothing to see in them, so that their programs are ready. */
	private warm: { list: Object3D[]; end: () => void; frames: number }[] = [];
	/** Lights that something in the scene may ask for later. */
	private spare: [number, number] = [0, 0];
	private readonly objects = new Set<AnyFireBurnable>();
	/** @internal Scratch. */ readonly _box = new Box3();
	/** @internal */ readonly _box2 = new Box3();
	private readonly views: VolumeView[] = [];
	private readonly frustum = new Frustum();
	private readonly projection = new Matrix4();
	private suns: Light[] = [];
	private glows: Light[] = [];
	private sunClock = 0;
	private acc = 0;
	private lodClock = 0;
	private madeAt = -1;
	private last = -1;
	private scaleY = 1;
	private disposed = false;

	constructor(renderer: WebGPURenderer, scene: Scene, camera: Camera, options: ServerOptions = {}) {
		this.renderer = renderer;
		this.scene = scene;
		this.camera = camera;
		this.options = options;
		if (options.maxVolumes !== undefined) this.maxVolumes = options.maxVolumes;
		if (options.maxCells !== undefined) this.maxCells = options.maxCells;
		if (options.physics) this.physics = options.physics;
		else {
			const solids = new SceneSolids();
			solids.list = options.solids ?? [];
			solids.ground = options.ground ?? null;
			this.physics = solids;
		}
		this.root.name = 'AnyFire';
		scene.add(this.root);
		this.lights = new LightPool(this.root);
		this.assets = new Assets(options.assets ?? new URL(/* @vite-ignore */ '../../assets/', import.meta.url).href);
		this.sounds = new Sounds(this.assets, options.listener ?? null);
		this.sounds.enabled = options.sound ?? true;
		if (options.maxLights !== undefined) this.lights.max = options.maxLights;
		if (options.maxShadows !== undefined) this.lights.maxShadows = options.maxShadows;
		this.ready = this.start();
	}

	/** The solid objects of the scene, when no physics engine is in use. */
	get solids(): Object3D[] {
		return this.physics instanceof SceneSolids ? this.physics.list : [];
	}

	set solids(list: Object3D[]) {
		if (this.physics instanceof SceneSolids) this.physics.list = list;
	}

	/** How many fires may cast real shadows at the same time (the nearest ones). */
	get maxShadows(): number { return this.lights.maxShadows; }
	set maxShadows(n: number) { this.lights.maxShadows = n; }
	/** How many fires may light the scene at the same time. */
	get maxLights(): number { return this.lights.max; }
	set maxLights(n: number) { this.lights.max = n; }

	private async start(): Promise<void> {
		await this.renderer.init();
		if (this.disposed) return;
		const { logarithmicDepthBuffer, reversedDepthBuffer } = this.renderer as unknown as { logarithmicDepthBuffer?: boolean; reversedDepthBuffer?: boolean };
		this.lights.plainDepth = !logarithmicDepthBuffer && !reversedDepthBuffer;
		const backend = this.renderer.backend as unknown as { isWebGPUBackend?: boolean; device?: GPUDevice };
		const { quality = 'auto' } = this.options;
		if (quality !== 'auto') this.chosen ??= quality;
		if (!backend.isWebGPUBackend || !backend.device) {
			this.drawn = true;
			this.level = this.chosen ?? 'medium';
			[this.lights.samples, this.lights.probes, this.lights.mapSize] = SHADOWS[this.quality];
			if (this.camera) this.sounds.open(this.camera);
			const sparks = this.sparks = new CpuSparks();
			this.sparkView = new SparkView(sparks, this.root);
			return;
		}
		const gpu = new Gpu(backend.device);
		if (!this.chosen) {
			this.speed = await calibrate(gpu);
			if (this.disposed) { gpu.dispose(); return; }
			// a campfire has 1.25 million cells at high quality, 0.54 at medium and 0.17 at low
			this.level = this.speed * 1.25 < 4 ? 'high' : this.speed * 0.54 < 4 ? 'medium' : 'low';
			if (this.maxCells === MAX_CELLS && this.options.maxCells === undefined) this.maxCells = Math.min(MAX_CELLS, Math.max(8e6 / this.speed, 2e5));
		}
		if (this.camera) this.sounds.open(this.camera);
		await gpu.warm();
		if (this.disposed) { gpu.dispose(); return; }
		this.level = this.chosen ?? this.level;
		this.gpu = gpu;
		this.viewStep = VIEW_STEP[this.quality];
		[this.lights.samples, this.lights.probes, this.lights.mapSize] = SHADOWS[this.quality];
		this.cards = new Cards(gpu, CARD_SIZE[this.quality], this.root);
		const sparks = this.sparks = new SparkPool(gpu);
		this.sparkView = new SparkView(sparks, this.root);
	}

	/** @internal */
	get sweeps(): number { return PRESSURE_SWEEPS[this.quality]; }
	/** @internal */
	get viewSteps(): number { return VIEW_STEPS[this.quality]; }

	// ---- what games use ---------------------------------------------------------------------------

	/**
	 * Heat felt at a point, 0 (none) to 1 and beyond (inside the flames). For damage, fuses,
	 * characters that step back... Costs nothing on the GPU.
	 */
	heatAt(point: Vector3): number {
		let h = 0;
		for (const f of this.fires) {
			const r = f.heatRadius();
			if (r > 0.01) h += Math.max(0, 1 - f.heatCentre(v).distanceTo(point) / (r * 2)) * 1.4;
		}
		return h;
	}

	/**
	 * A fire ready to use, with its model, embers and sound: `scene.add(await server.prefab('campfire'))`.
	 * The fire itself is in `.fire`.
	 */
	prefab<N extends PrefabName>(name: N): Promise<PrefabOf<N>> {
		return buildPrefab(name, this);
	}

	/**
	 * Gets ready ahead of time what a fire will need (call it while the game loads): textures for
	 * `count` of them at once, programs and lights. Then the first explosion does not hitch.
	 *
	 *     await server.prewarm('explosion', 2);
	 */
	async prewarm(profile: ProfileSource, count = 1, size = 1): Promise<void> {
		await this.ready;
		if (this.disposed) return;
		const p = AnyFireProfile.from(profile);
		p.lut();
		const made: VolumeView[] = [];
		if (!this.fallback) {
			const { cells } = cellsFor(p, size, this.quality);
			for (let i = 0; i < count; i++) made.push(this._acquire(cells, true)!);
			for (const view of made) this._release(view);
		}
		const blast = p.shape === 'blast';
		// (the flash and two fires on the ground)
		this.spare[0] = Math.max(this.spare[0], p.lightCount * count + (blast ? 3 : 0));
		if (p.lightShadow) this.spare[1] = Math.max(this.spare[1], count);
		const list: Object3D[] = [];
		let end = () => {};
		if (made[0]) {
			const { mesh, u } = made[0];
			u.opacity.value = 0;
			list.push(mesh);
		}
		if (blast) {
			const parts = new Blast({ ...countsOf(ANY_FIRE_EXPLOSION_DEFAULTS), ball: this.fallback ? MAX_LUMPS : 0 }, p, new Vector3(), this.assets, this.root);
			const marks = [new Scorch(this.assets, rampTexture(p)), new Shockwave()];
			this.root.add(...marks);
			list.push(...parts.parts, ...marks);
			// the fires that an explosion leaves on the ground
			const small = new AnyFire({ profile: 'ground_fire', mode: 'card', size: 0.01, lightEnabled: false, sparksEnabled: false, shareCards: false });
			this.root.add(small);
			end = () => {
				parts.dispose();
				small.dispose();
				for (const m of marks) discard(m);
			};
		}
		for (const o of list) o.visible = true;
		this.warm.push({ list, end, frames: 4 });
	}

	/** @internal Has the textures and programs of something that is yet to appear ready: it is drawn for a few frames, too small to be seen. */
	_warmUp(model: Object3D): void {
		model.traverse((o) => { o.frustumCulled = false; });
		model.scale.setScalar(1e-6);
		this.root.add(model);
		this.warm.push({ list: [], end: () => { discard(model); }, frames: 4 });
	}

	/** Every fire of the scene. */
	get all(): AnyFire[] {
		return [...this.fires];
	}

	/** Every object of the scene that can burn. */
	get burnables(): AnyFireBurnable[] {
		return [...this.objects];
	}

	/** Numbers for a debug overlay. */
	report(): { fires: number; volumes: number; cards: number; cells: number; megabytes: number; lights: number } {
		let volumes = 0;
		let cells = 0;
		let mb = this.cards?.sim.megabytes ?? 0;
		for (const { volume } of this.views) {
			mb += volume.megabytes;
			if (!volume.inUse) continue;
			volumes++;
			cells += volume.count;
		}
		return { fires: this.fires.size, volumes, cards: this.cards?.used ?? 0, cells, megabytes: mb, lights: this.lights.size };
	}

	// ---- the frame ---------------------------------------------------------------------------------

	/** Call it once per frame, before rendering. `delta`: seconds since the last one (left out: measured). */
	update(delta?: number): void {
		const began = performance.now();
		if (delta === undefined) delta = this.last < 0 ? DT : (began - this.last) / 1000;
		this.last = began;
		const { gpu, cards, sparkView, fallback } = this;
		if (!sparkView || this.disposed || !(fallback || (gpu?.alive && cards))) return;
		// a screen at 60 Hz does not tick exactly 60 times a second: without this, now and then a frame
		// would get no step and the next one two
		if (Math.abs(delta - DT) < 0.0012) delta = DT;
		this.frames++;
		this.look();
		settle(this);
		for (const w of this.warm) {
			if (w.frames-- > 0) continue;
			for (const o of w.list) o.visible = false;
			w.end();
		}
		this.warm = this.warm.filter((w) => w.frames >= 0);
		if (this.paused) {
			// what left the scene leaves the picture too, and the rest follows the camera
			cards?.flush(0, 0, this.camera);
			gpu?.submit();
			sparkView.update(false);
			this.serve(0);
			return;
		}

		// (after a long time in the background everything goes on from where it was)
		const pace = Math.min(delta, 0.1) * this.timeScale;
		this.acc += pace;
		// a GPU that cannot keep up slows the fire down instead of piling steps up (where nothing is
		// simulated a step costs next to nothing: there the fire always keeps up with the clock)
		const steps = Math.min(Math.floor(this.acc / DT + 1e-9), fallback ? 6 : 2);
		this.acc = Math.min(this.acc - steps * DT, DT * 2);
		this.lodClock -= delta;
		if (this.lodClock <= 0) {
			this.lodClock = 0.2;
			this.pick();
		}
		this.sunClock -= delta;
		if (this.sunClock <= 0) {
			this.sunClock = 1;
			this.findLights();
		}
		this.measureLights();
		this.windy = this.wind.lengthSq() > 0 || [...this.winds].some(visible);
		this.runTimers(pace);
		for (const a of [...this.actors]) if (a._server === this) a._tick(this, pace);
		this.movePieces(pace);
		for (const b of [...this.objects]) b._burn(this, steps, DT, this.time);
		for (const f of [...this.fires]) f._advance(this, steps, DT, pace);
		cards?.flush(steps, this.sweeps + 2, this.camera);
		gpu?.submit();
		sparkView.update(this.frames < 5);
		this.time += steps * DT;
		const step = Math.min(Math.max(this.serve(delta) / (VIEW_BUDGET[this.quality] * 1e6), VIEW_STEP[this.quality]), 2);
		this.viewStep += (step - this.viewStep) * (1 - Math.exp(-8 * delta));
		this.cpuMs = performance.now() - began;
	}

	/** Hands out lights and voices. Returns the work of drawing it all (see VIEW_BUDGET). */
	private serve(delta: number): number {
		const wanted: FireLight[] = [];
		const heard: FireSound[] = [];
		let work = 0;
		// what burns, and what may catch fire one day
		const room: [number, number] = [...this.spare];
		const count = (p: AnyFireProfile, shadow: boolean) => {
			if (p.lightEnergy <= 0) return;
			room[0] += p.lightCount;
			if (shadow && p.lightShadow) room[1]++;
		};
		for (const b of this.objects) if (!b.fire && b._grid) count(b.flames(), true);
		for (const a of this.actors) if ('isAnyFireExplosion' in a) wanted.push(...a._lights);
		for (const f of this.fires) {
			if (f.lightEnabled) count(f.profile, f.shadowEnabled);
			wanted.push(...f._lights);
			if (f._sound.source !== null) heard.push(f._sound);
			work += f._viewWork(this);
		}
		this.lights.update(wanted, room, this.camera, this.renderer, delta);
		this.sounds.update(heard, this.camera, this.timeScale);
		return work;
	}

	/** What the camera sees. */
	private look(): void {
		const { camera } = this;
		camera.updateWorldMatrix(true, false);
		camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
		this.eye.setFromMatrixPosition(camera.matrixWorld);
		this.right.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
		this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
		this.frustum.setFromProjectionMatrix(this.projection, (this.renderer as unknown as { coordinateSystem: number }).coordinateSystem as never);
		this.near = (camera as PerspectiveCamera).near ?? 0.1;
		this.renderer.getDrawingBufferSize(v2);
		this.pixels = [v2.x, v2.y];
		this.scaleY = camera.projectionMatrix.elements[5]!;
	}

	/** @internal Pixels that one metre takes at a distance. */
	pixelsPerMetre(distance: number): number {
		const flat = this.camera.projectionMatrix.elements[15]! > 0.5;
		return (this.pixels[1] * 0.5 * this.scaleY) / (flat ? 1 : distance);
	}

	/** @internal */
	_sees(centre: Vector3, radius: number): boolean {
		sphere.center.copy(centre);
		sphere.radius = radius;
		return this.frustum.intersectsSphere(sphere as never);
	}

	/** Who burns in 3D and who casts shadows. */
	private pick(): void {
		const near = [...this.fires].filter((f) => f._wantsShadow).map((f) => ({ f, d: f.viewDistance() / Math.max(f.worldSize() * f.profile.lightRange, 0.1) })).sort((a, b) => a.d - b.d);
		for (const f of this.fires) f._castsShadow = false;
		near.slice(0, this.lights.maxShadows).forEach(({ f }) => { f._castsShadow = true; });
		let budget = this.maxVolumes;
		for (const f of this.fires) if (f.mode === 'volume') budget--;
		const autos = [...this.fires].filter((f) => f.mode === 'auto').map((f) => ({ f, d: f.viewDistance() / Math.max(f.volumeDistance * f.worldSize(), 0.01) })).sort((a, b) => a.d - b.d);
		for (const { f, d } of autos) {
			// hysteresis: a fire at the edge does not flip back and forth
			f._wantsVolume = d < (f._wantsVolume ? 1.12 : 0.95) && budget > 0;
			if (f._wantsVolume) budget--;
		}
	}

	// ---- nodes ---------------------------------------------------------------------------------------

	/** @internal It was disposed of, and so was all it had on the GPU. */
	get _closed(): boolean { return this.disposed; }

	/** @internal It is part of the scene. */
	_holds(o: Object3D): boolean {
		let top = o;
		while (top.parent) top = top.parent;
		return top === this.scene;
	}

	/** @internal Calls `run` in so many seconds of the simulation. */
	_later(seconds: number, run: () => void): void {
		this.timers.push({ left: seconds, run });
	}

	/** @internal Whatever wants to know about the blasts that reach it. */
	_listeners(): (Object3D & BlastListener)[] {
		const out: (Object3D & BlastListener)[] = [];
		this.scene.traverse((o) => { if (typeof (o as Partial<BlastListener>).onBlast === 'function') out.push(o as Object3D & BlastListener); });
		return out;
	}

	/** @internal Throws a piece that is already in the scene, and takes it out when its life is over. */
	_throw(piece: Object3D, velocity: Vector3, spin: Vector3, mass: number, life: number): void {
		if (this.physics.throw) this.physics.throw(piece, velocity, spin, mass, life, () => { discard(piece); });
		else this.pieces.push({ piece, velocity, axis: spin.clone().normalize(), turn: spin.length(), left: life });
	}

	private runTimers(delta: number): void {
		if (!this.timers.length) return;
		for (const t of this.timers) t.left -= delta;
		const due = this.timers.filter((t) => t.left <= 0);
		this.timers = this.timers.filter((t) => t.left > 0);
		for (const t of due) t.run();
	}

	/** Without a physics engine the pieces fly in an arc, bounce once or twice and stay there. */
	private movePieces(delta: number): void {
		for (const p of this.pieces) {
			p.left -= delta;
			if (p.left <= 0) discard(p.piece);
			if (p.left <= 0 || p.turn === 0) continue;
			p.velocity.y -= 9.8 * delta;
			const from = p.piece.getWorldPosition(new Vector3());
			const to = from.clone().addScaledVector(p.velocity, delta);
			const hit = this.physics.raycast(from, to.clone().addScaledVector(p.velocity, 0.05 / Math.max(p.velocity.length(), 1e-3)), 0xffffffff, true);
			if (hit) {
				p.velocity.reflect(hit.normal).multiplyScalar(0.35);
				p.turn *= 0.4;
				if (p.velocity.length() < 0.8) p.turn = 0;
				to.copy(from);
			}
			p.piece.rotateOnWorldAxis(p.axis, p.turn * delta);
			p.piece.position.copy(to);
			p.piece.parent?.worldToLocal(p.piece.position);
		}
		this.pieces = this.pieces.filter((p) => p.left > 0);
	}

	/** @internal */
	_join(node: AnyNode): void {
		if (node instanceof AnyFire) this.fires.add(node);
		else if ('isAnyFireBurnable' in node) this.objects.add(node);
		else if ('_tick' in node) this.actors.add(node);
		else if ('strength' in node) this.winds.add(node);
		else this.colliders.add(node);
	}

	/** @internal */
	_part(node: AnyNode): void {
		this.fires.delete(node as AnyFire);
		this.objects.delete(node as AnyFireBurnable);
		this.winds.delete(node as AnyFireWind);
		this.actors.delete(node as Actor);
		this.colliders.delete(node as AnyFireCollider);
	}

	// ---- volumes: recycled, because creating textures in the middle of a game hitches -------------------

	/** @internal Null: it has to wait for the next frame (unless it is `urgent`), which already has a new one to make. */
	_acquire(cells: Int3, urgent: boolean): VolumeView | null {
		const same = this.views.find(({ volume: x }) => !x.inUse && x.cells.every((c, i) => c === cells[i]));
		if (same) {
			same.volume.inUse = true;
			same.volume.reset();
			return same;
		}
		if (this.madeAt === this.frames && !urgent) return null;
		this.madeAt = this.frames;
		// do not hoard boxes of sizes nobody uses any more
		const idle = this.views.filter((x) => !x.volume.inUse);
		for (const x of idle.slice(0, Math.max(idle.length - 6, 0))) {
			this.gpu!.submit();
			this.views.splice(this.views.indexOf(x), 1);
			x.dispose();
			x.volume.dispose();
		}
		const view = new VolumeView(new Volume(this.gpu!, cells));
		view.volume.inUse = true;
		this.root.add(view.mesh);
		this.views.push(view);
		return view;
	}

	/** @internal */
	_release(view: VolumeView): void {
		view.volume.inUse = false;
		view.mesh.visible = false;
	}

	/** @internal Resolution factor (1, 0.8, 0.65, 0.5) that fits a new box in maxCells. */
	_detailFor(cells: Int3, own: VolumeView | null): number {
		let busy = 0;
		for (const view of this.views) if (view.volume.inUse && view !== own) busy += view.volume.count;
		const want = cells[0] * cells[1] * cells[2];
		for (const f of [1, 0.8, 0.65]) if (busy + want * f ** 3 <= this.maxCells) return f;
		return 0.5;
	}

	// ---- surroundings ----------------------------------------------------------------------------------

	windAt(point: Vector3, out = new Vector3()): Vector3 {
		out.copy(this.wind);
		for (const n of this.winds) n.windAt(point, this.time, out);
		return out;
	}

	private findLights(): void {
		this.suns = [];
		this.glows = [];
		this.scene.traverseVisible((o) => {
			const l = o as Light;
			if (!l.isLight) return;
			if (l instanceof DirectionalLight) this.suns.push(l);
			else if ('isAmbientLight' in l || 'isHemisphereLight' in l) this.glows.push(l);
		});
	}

	/** Light on the smoke. three.js counts intensities in units π times those of Godot. */
	private measureLights(): void {
		const { sun, ambient } = this;
		sun.light.set(0, 0, 0);
		for (const l of this.suns as DirectionalLight[]) {
			if (!l.parent || !l.visible || l.intensity / Math.PI <= Math.max(sun.light.x, sun.light.y, sun.light.z)) continue;
			l.updateWorldMatrix(true, false);
			l.target.updateWorldMatrix(true, false);
			sun.light.set(l.color.r, l.color.g, l.color.b).multiplyScalar(l.intensity / Math.PI);
			sun.direction.setFromMatrixPosition(l.matrixWorld).sub(v.setFromMatrixPosition(l.target.matrixWorld)).normalize();
		}
		if (this.ambientOverride) {
			ambient.set(...this.ambientOverride);
			return;
		}
		ambient.set(0, 0, 0);
		for (const l of this.glows) {
			if (!l.parent || !l.visible) continue;
			const { groundColor: g } = l as unknown as { groundColor?: { r: number; g: number; b: number } };
			const c = g ? v.set((l.color.r + g.r) / 2, (l.color.g + g.g) / 2, (l.color.b + g.b) / 2) : v.set(l.color.r, l.color.g, l.color.b);
			ambient.addScaledVector(c, l.intensity / Math.PI);
		}
		if (this.scene.environment) ambient.addScalar(0.25 * this.scene.environmentIntensity);
		if (!this.glows.length && !this.scene.environment) ambient.set(0.02, 0.02, 0.025);
	}

	/** @internal The colliders that touch a sphere around `centre`: the 8 nearest ones. */
	collidersNear(centre: Vector3, radius: number): AnyFireCollider[] {
		const out = [...this.colliders].filter((c) => c._touches(centre, radius));
		if (out.length <= MAX_COLLIDERS) return out;
		return out.map((c) => ({ c, d: c.distanceTo(centre) })).sort((a, b) => a.d - b.d).slice(0, MAX_COLLIDERS).map(({ c }) => c);
	}

	/** @internal sRGB triple → linear, in a vector that is used at once. */
	readonly _linear = (c: readonly number[]): Vector3 => linear.set(toLinear(c[0]!), toLinear(c[1]!), toLinear(c[2]!));

	/** @internal */
	_color(c: readonly number[]): { r: number; g: number; b: number } & never {
		const { x, y, z } = this._linear(c);
		return { r: x, g: y, b: z } as never;
	}

	/** Puts everything away. The fires stay in the scene, unlit. */
	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		leaveAll(this);
		for (const x of this.views) {
			x.dispose();
			x.volume.dispose();
		}
		this.views.length = 0;
		this.cards?.dispose();
		this.sparkView?.dispose();
		this.sparks?.dispose();
		this.lights.dispose();
		this.sounds.dispose();
		this.gpu?.dispose();
		this.root.removeFromParent();
	}
}

const linear = new Vector3();
