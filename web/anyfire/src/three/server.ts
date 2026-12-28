import { type AudioListener, Box3, type Camera, DirectionalLight, Frustum, Group, type Light, Matrix4, type Object3D, type PerspectiveCamera, type Scene, Vector2, Vector3, type WebGPURenderer } from 'three/webgpu';
import { calibrate } from '../core/calibrate.js';
import { Gpu, type Int3 } from '../core/gpu.js';
import { AnyFireProfile, type ProfileSource, toLinear } from '../core/profile.js';
import { SparkPool } from '../core/sparks.js';
import { Volume } from '../core/volume.js';
import type { Color3 } from '../generated/profiles.js';
import { AnyFire, cellsFor } from './any-fire.js';
import { Assets } from './assets.js';
import type { AnyFireBurnable } from './burnable.js';
import { buildPrefab, type Prefab, type PrefabName } from './build.js';
import { Cards } from './cards.js';
import type { AnyFireCollider } from './collider.js';
import type { AnyFireEmbers } from './embers.js';
import type { AnyFireWind } from './wind.js';
import { type FireLight, LightPool } from './lights.js';
import { type PhysicsAdapter, SceneSolids } from './physics.js';
import { leaveAll, settle } from './registry.js';
import { type FireSound, Sounds } from './sounds.js';
import { SparkView } from './spark-view.js';
import { VolumeView } from './volume-view.js';

export type Quality = 'low' | 'medium' | 'high' | 'ultra';

const DT = 1 / 60;
const PRESSURE_SWEEPS: Record<Quality, number> = { low: 6, medium: 8, high: 10, ultra: 14 };
const VIEW_STEPS: Record<Quality, number> = { low: 48, medium: 80, high: 128, ultra: 192 };
/**
 * Ray march samples (millions, before skipping empty space) worth spending on a frame. With more
 * fire than that on screen, every fire takes longer steps.
 */
const VIEW_BUDGET: Record<Quality, number> = { low: 60, medium: 150, high: 300, ultra: 900 };
/** Shortest step of the ray march (cells): a GPU that runs at low quality has no time for more. */
const VIEW_STEP: Record<Quality, number> = { low: 1.4, medium: 1, high: 0.7, ultra: 0.7 };
const SHADOW_SAMPLES: Record<Quality, number> = { low: 5, medium: 9, high: 14, ultra: 16 };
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
	/** What a jet and a fireball hit. For a physics engine, see `physics`. */
	solids?: Object3D[];
	/** Adapter for the physics engine of your game. */
	physics?: PhysicsAdapter;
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
	quality: Quality = 'high';
	/** How many AUTO fires may burn as 3D volumes at the same time (the nearest ones). */
	maxVolumes = 6;
	/**
	 * Budget of 3D cells for the whole scene. Fires lit when it is nearly used up get a coarser grid,
	 * so a chain of explosions slows down gracefully instead of stalling.
	 */
	maxCells = 9_000_000;
	/** Global wind (m/s), added to the AnyFireWind nodes. */
	readonly wind = new Vector3();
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
	/** @internal */ sparks: SparkPool | null = null;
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
	private readonly embers = new Set<AnyFireEmbers>();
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
			this.physics = solids;
		}
		this.root.name = 'AnyFire';
		scene.add(this.root);
		this.lights = new LightPool(this.root);
		this.assets = new Assets(options.assets ?? new URL('../../assets/', import.meta.url).href);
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
		if (!backend.isWebGPUBackend || !backend.device) throw new Error('AnyFire: this renderer has no WebGPU');
		const gpu = new Gpu(backend.device);
		if (quality === 'auto') {
			this.speed = await calibrate(gpu);
			// a campfire has 1.25 million cells at high quality, 0.54 at medium and 0.17 at low
			this.quality = this.speed * 1.25 < 4 ? 'high' : this.speed * 0.54 < 4 ? 'medium' : 'low';
			if (this.options.maxCells === undefined) this.maxCells = Math.min(this.maxCells, Math.max(8e6 / this.speed, 2e5));
		} else this.quality = quality;
		if (this.disposed) { gpu.dispose(); return; }
		this.gpu = gpu;
		this.viewStep = VIEW_STEP[this.quality];
		this.lights.samples = SHADOW_SAMPLES[this.quality];
		this.cards = new Cards(gpu, CARD_SIZE[this.quality], this.root);
		this.sparks = new SparkPool(gpu);
		this.sparkView = new SparkView(this.sparks, this.root);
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
	prefab(name: PrefabName): Promise<Prefab> {
		return buildPrefab(name, this);
	}

	/**
	 * Creates the GPU resources ahead of time (call it while the game loads: `count` boxes of the size
	 * this profile needs), so the first explosion does not hitch.
	 */
	async prewarm(profile: ProfileSource, count = 1, size = 1): Promise<void> {
		await this.ready;
		const p = AnyFireProfile.from(profile);
		p.lut();
		const { cells } = cellsFor(p, size, this.quality);
		const made: VolumeView[] = [];
		for (let i = 0; i < count; i++) made.push(this._acquire(cells));
		for (const view of made) this._release(view);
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
		const { gpu, cards } = this;
		if (!gpu?.alive || !cards || this.disposed) return;
		// a screen at 60 Hz does not tick exactly 60 times a second: without this, now and then a frame
		// would get no step and the next one two
		if (Math.abs(delta - DT) < 0.0012) delta = DT;
		this.frames++;
		this.look();
		settle(this);
		if (this.paused) return;

		this.acc += Math.min(delta, 0.1) * this.timeScale;
		// a GPU that cannot keep up slows the fire down instead of piling steps up
		const steps = Math.min(Math.floor(this.acc / DT + 1e-9), 2);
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
		this.windy = this.wind.lengthSq() > 0 || this.winds.size > 0;
		for (const b of [...this.objects]) b._burn(this, steps, DT, this.time);
		for (const f of [...this.fires]) f._advance(this, steps, DT, delta * this.timeScale);
		for (const e of this.embers) e._glow(this, delta * this.timeScale);
		cards.flush(steps, this.sweeps + 2, this.camera);
		gpu.submit();
		this.sparkView!.update();
		this.time += steps * DT;

		const wanted: FireLight[] = [];
		const heard: FireSound[] = [];
		let work = 0;
		// what burns, and what may catch fire one day
		const room: [number, number] = [0, 0];
		const count = (p: AnyFireProfile, shadow: boolean) => {
			if (p.lightEnergy <= 0) return;
			room[0] += p.lightCount;
			if (shadow && p.lightShadow) room[1]++;
		};
		for (const b of this.objects) if (!b.fire && b._grid) count(b.flames(), true);
		for (const f of this.fires) {
			if (f.lightEnabled) count(f.profile, f.shadowEnabled);
			wanted.push(...f._lights);
			if (f._sound.source !== null) heard.push(f._sound);
			work += f._viewWork(this);
		}
		this.lights.update(wanted, room, this.camera, this.renderer, delta);
		this.sounds.update(heard, this.camera, this.timeScale);
		const step = Math.min(Math.max(work / (VIEW_BUDGET[this.quality] * 1e6), VIEW_STEP[this.quality]), 2);
		this.viewStep += (step - this.viewStep) * (1 - Math.exp(-8 * delta));
		this.cpuMs = performance.now() - began;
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

	/** @internal It is part of the scene. */
	_holds(o: Object3D): boolean {
		let top = o;
		while (top.parent) top = top.parent;
		return top === this.scene;
	}

	/** @internal */
	_join(node: AnyFire | AnyFireBurnable | AnyFireCollider | AnyFireWind | AnyFireEmbers): void {
		if (node instanceof AnyFire) this.fires.add(node);
		else if ('isAnyFireBurnable' in node) this.objects.add(node);
		else if ('coverage' in node) this.embers.add(node);
		else if ('strength' in node) this.winds.add(node);
		else this.colliders.add(node);
	}

	/** @internal */
	_part(node: AnyFire | AnyFireBurnable | AnyFireCollider | AnyFireWind | AnyFireEmbers): void {
		this.fires.delete(node as AnyFire);
		this.objects.delete(node as AnyFireBurnable);
		this.winds.delete(node as AnyFireWind);
		this.embers.delete(node as AnyFireEmbers);
		this.colliders.delete(node as AnyFireCollider);
	}

	// ---- volumes: recycled, because creating textures in the middle of a game hitches -------------------

	/** @internal */
	_acquire(cells: Int3): VolumeView {
		const same = this.views.find(({ volume: x }) => !x.inUse && x.cells.every((c, i) => c === cells[i]));
		if (same) {
			same.volume.inUse = true;
			same.volume.reset();
			return same;
		}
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

	/** @internal Up to 8 colliders that touch a sphere around `centre`. */
	collidersNear(centre: Vector3, radius: number): AnyFireCollider[] {
		const out: AnyFireCollider[] = [];
		for (const c of this.colliders) {
			if (c._touches(centre, radius)) out.push(c);
			if (out.length === 8) break;
		}
		return out;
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
