import { type Box3, Data3DTexture, LinearFilter, MathUtils, Matrix4, type Mesh, Object3D, type Object3DEventMap, Vector3 } from 'three';
import { BURN } from '../generated/layout.js';
import { ANY_FIRE_BURNABLE_DEFAULTS, type AnyFireBurnableProps } from '../generated/nodes.js';
import { BurnGrid, type BurnReport, BurnSim, MAX_REQUESTS } from '../core/burn.js';
import { BurnSpots } from '../core/burn-spots.js';
import type { Int3 } from '../core/gpu.js';
import { AnyFireProfile } from '../core/profile.js';
import { AnyFire, type BurnField } from './any-fire.js';
import { char, type Charred, type CharState, noField, unchar } from './char.js';
import { copyProps, type Joined, register, visible } from './registry.js';
import type { AnyFireServer } from './server.js';
import { Transform } from './transform.js';
import { wrapTexture } from './tsl.js';

const clamp = MathUtils.clamp;
const UP = new Vector3(0, 1, 0);
const v = new Vector3();
const w = new Vector3();
const place = new Transform();
const frame = new Transform();
const toField = new Transform();
const toWorld = new Transform();
const relative = new Transform();
const m4 = new Matrix4();
const params = new Float32Array(BURN.floats);
const list = (p: Vector3): Int3 => [p.x, p.y, p.z];

export interface AnyFireBurnableEvents extends Object3DEventMap {
	/** The first flame. */
	ignited: object;
	/** Share of the object already consumed, 0..1 (a few times per second while it burns). */
	burnProgress: { consumed: number; burning: number };
	/** No flame left. `consumed` tells whether it burnt down or was put out. */
	burntOut: { consumed: number };
}

interface Request { at: Vector3; radius: number; power: number; way: Vector3 }

// (the properties come from the Godot addon: see generated/nodes.ts)
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export interface AnyFireBurnable extends AnyFireBurnableProps {}

/**
 * Makes any object catch fire: put it inside the object (or point `target` at it). No special
 * mesh, texture or material needed.
 *
 *     crate.add(new AnyFireBurnable({ burnTime: 20 }));
 *     ...
 *     burnable.ignite(hit.point);
 *
 * The surface of the meshes is sampled into a small 3D grid (the burn field). Fire spreads over
 * that grid, mostly upwards, and jumps wherever the simulated flames lick another part; what burns
 * turns to char and, if you want, disappears (leaves, straw). The flames are an AnyFire of its own,
 * created on the first ignition: an object that never burns costs nothing per frame.
 *
 * Other fires light it too, with no code: a torch held against it, a flamethrower, the burning
 * crate next to it. What counts is where their simulated gas touches it (`ignites` of the AnyFire
 * says how quickly, `flameContact` how easily this object catches).
 *
 * The materials of the object are swapped for copies that know how to burn, and come back when
 * this node goes.
 */
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export class AnyFireBurnable extends Object3D<AnyFireBurnableEvents> implements Joined {
	readonly isAnyFireBurnable = true;

	/** Share of the object that is gone, and share of it in flames (0..1, read back from the GPU). */
	consumed = 0;
	burning = 0;
	/** The AnyFire that draws the flames (null until the first ignition). */
	fire: AnyFire | null = null;

	/** @internal */
	_server: AnyFireServer | null = null;
	/** @internal */
	_seed = Math.random();
	/** @internal The sampled surface (null: not built, or nothing to burn). */
	_grid: BurnGrid | null = null;
	/** @internal */
	readonly _requests: Request[] = [];

	private meshes: Mesh[] = [];
	private charred: Charred[] = [];
	private readonly state: CharState = { on: false, field: noField, size: new Vector3(1, 1, 1), variation: 0, cell: 0.1, clock: 0 };
	private built = false;
	/** The parent, when nobody said what the target is. */
	private host: Object3D | null = null;
	private readonly later: (() => void)[] = [];
	private readonly last = new Transform();
	private sim: BurnSim | null = null;
	/** Stands in for it without WebGPU, with a picture of its own. */
	private burnt: { spots: BurnSpots; picture: Data3DTexture } | null = null;
	private active = false;
	private lit = false;
	private ticks = 0;
	private readonly centre = new Vector3(0.5, 0.5, 0.5);
	private calm = 0;
	private contacts: AnyFire[] = [];
	private look = 0;

	constructor(options: Partial<AnyFireBurnableProps> = {}) {
		super();
		Object.assign(this, { ...ANY_FIRE_BURNABLE_DEFAULTS, fireproof: [], vanishing: [], flameRoom: [...ANY_FIRE_BURNABLE_DEFAULTS.flameRoom] }, options);
		this.name = 'AnyFireBurnable';
		register(this);
	}

	// ---- what games use ---------------------------------------------------------------------------

	/**
	 * Sets fire to the surface within `radius` metres of a point (world space). A point in the air
	 * lights the nearest surface instead.
	 */
	ignite(point: Vector3, radius = 0.25): void {
		if (!this._server) {
			const at = point.clone();
			this.later.push(() => this.ignite(at, radius));
		} else if (this.ensure()) this.request(this.nearestSurface(point, new Vector3()), radius, 2.2);
	}

	/** Lights everything at once (`strength` below 1 leaves random gaps that catch later). */
	igniteAll(strength = 1): void {
		if (!this._server) this.later.push(() => this.igniteAll(strength));
		else if (this.ensure()) this.request(this.middle(new Vector3()), this.worldSize(v).length(), 2.2 * strength);
	}

	/** Puts it out within `radius` metres: water, a stomp, a blast. */
	extinguish(point: Vector3, radius = 1): void {
		if (this.active) this.request(point, radius, -1.6);
	}

	/** Back to new. */
	reset(): void {
		this.rest();
		this.fire?.extinguish();
		this.sim?.clear();
		if (this.burnt) {
			this.burnt.spots.clear();
			this.burnt.picture.needsUpdate = true;
		}
		if (this.burningAtStart) this.igniteAll(0.6);
	}

	isBurning(): boolean {
		return this.burning > 0;
	}

	/** Closest bit of burnable surface to a point (world space). */
	nearestSurface(point: Vector3, out = new Vector3()): Vector3 {
		return this.ensure() ? (this.surfaceNear(point, Infinity, out) ?? out.copy(point)) : out.copy(point);
	}

	/** Closest point of the object's box to `point`; handy to aim ignite(). */
	nearestPoint(point: Vector3, out = new Vector3()): Vector3 {
		if (!this.ensure()) return out.copy(point);
		const { min, size } = this._grid!;
		const at = this.where();
		relative.invert(at).point(point, out);
		out.set(clamp(out.x, min[0], min[0] + size[0]), clamp(out.y, min[1], min[1] + size[1]), clamp(out.z, min[2], min[2] + size[2]));
		return at.point(w.copy(out), out);
	}

	/** Box of the object in world space. */
	worldBox(out: Box3): Box3 {
		out.makeEmpty();
		if (!this._grid) return out;
		const { min, size } = this._grid;
		out.min.set(...min);
		out.max.set(min[0] + size[0], min[1] + size[1], min[2] + size[2]);
		return out.applyMatrix4(this.where().toMatrix(m4));
	}

	/**
	 * Samples the meshes. It runs by itself; call it again after adding, removing or changing some of
	 * them, and the object is back to new.
	 */
	build(): void {
		if (!this.target) this.target = this.host = this.parent;
		const { target } = this;
		if (!target) return;
		if (this.built) this.forget();
		this.built = true;
		this.meshes = [];
		this.collect(target);
		if (!this.meshes.length) {
			console.warn(`AnyFireBurnable ${this.name}: no mesh to burn under ${target.name || target.type}.`);
			return;
		}
		const min = new Vector3(Infinity, Infinity, Infinity);
		const max = new Vector3(-Infinity, -Infinity, -Infinity);
		const parts = this.meshes.map((mesh) => {
			if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
			const at = this.inTarget(mesh, new Matrix4());
			const box = mesh.geometry.boundingBox!.clone().applyMatrix4(at);
			min.min(box.min);
			max.max(box.max);
			return { mesh, at };
		});
		const grid = new BurnGrid(list(min), list(max), this.fieldDetail);
		for (const { mesh, at } of parts) {
			if (this.named(mesh, this.fireproof)) continue;
			const p = mesh.geometry.getAttribute('position');
			const points = new Float32Array(p.count * 3);
			for (let i = 0; i < p.count; i++) v.fromBufferAttribute(p, i).applyMatrix4(at).toArray(points, i * 3);
			grid.add(points, mesh.geometry.index?.array ?? null);
		}
		if (!grid.finish()) {
			console.warn(`AnyFireBurnable ${this.name}: nothing can burn under ${target.name || target.type}. Is every mesh fireproof?`);
			return;
		}
		this._grid = grid;
		this.dress();
		// the colour ramp takes a few milliseconds to build: better now than on the first flame
		this.flames().lut();
		if (this.burningAtStart) this.igniteAll(0.6);
	}

	// ---- the grid ---------------------------------------------------------------------------------------

	private ensure(): boolean {
		if (this.moved) this.renew();
		if (!this.built) this.build();
		return this._grid !== null && this.target !== null;
	}

	private collect(o: Object3D): void {
		const m = o as Mesh & { isInstancedMesh?: boolean; isBatchedMesh?: boolean };
		if (o instanceof AnyFire || o.name.startsWith('AnyFire ')) return;
		if (m.isMesh && m.geometry.getAttribute('position') && !m.isInstancedMesh && !m.isBatchedMesh) this.meshes.push(m);
		for (const c of o.children) this.collect(c);
	}

	private named(o: Object3D, names: readonly string[]): boolean {
		const own = o.name.toLowerCase();
		// (a mesh with several materials arrives as a group of meshes: the name is that of the group too)
		const group = o.parent !== this.target ? (o.parent?.name.toLowerCase() ?? '') : '';
		return names.some((n) => own.includes(n.toLowerCase()) || (group !== '' && own.startsWith(group) && group.includes(n.toLowerCase())));
	}

	/** Where a node of the object is, in the space of the target. */
	private inTarget(o: Object3D, out: Matrix4): Matrix4 {
		out.identity();
		for (let n: Object3D | null = o; n && n !== this.target; n = n.parent) {
			if (n.matrixAutoUpdate) n.updateMatrix();
			out.premultiply(n.matrix);
		}
		return out;
	}

	/** Swaps the materials. They need the renderer, so it waits until there is one. */
	private dress(): void {
		const grid = this._grid;
		if (!this._server || !grid || this.charred.length) return;
		const { min, size } = grid;
		const { state } = this;
		state.variation = this._seed;
		state.cell = this.charSize;
		const unit = new Matrix4().makeScale(1 / size[0], 1 / size[1], 1 / size[2]).multiply(new Matrix4().makeTranslation(-min[0], -min[1], -min[2]));
		for (const mesh of this.meshes) {
			if (this.named(mesh, this.fireproof)) continue;
			this.charred.push(char(mesh, state, this.inTarget(mesh, new Matrix4()).premultiply(unit), this.named(mesh, this.vanishing), this._server.renderer));
		}
	}

	private rest(): void {
		this._requests.length = 0;
		this.consumed = this.burning = 0;
		this.active = this.lit = false;
	}

	/** Drops the grid, the flames that were made for it and what the GPU knows about them. */
	private forget(): void {
		this.rest();
		this._grid = null;
		this.contacts = [];
		if (this.fire) {
			this.fire._field = null;
			this.fire.dispose();
			this.fire = null;
		}
		for (const c of this.charred) unchar(c);
		this.charred = [];
		this.state.on = false;
		this.state.field = noField;
		this.sim?.dispose();
		this.sim = null;
		this.burnt?.picture.dispose();
		this.burnt = null;
	}

	/** It was put in another object. */
	private get moved(): boolean {
		return this.host !== null && this.target === this.host && this.parent !== this.host;
	}

	/** As if it had just been made. */
	private renew(): void {
		this.forget();
		this.built = false;
		if (this.target === this.host) this.target = null;
		this.host = null;
	}

	/**
	 * Where the object is. Scaled to zero (it pops up, or shrinks away) it has no inverse: the last
	 * size it had stands in.
	 */
	private where(): Transform {
		const { target, last } = this;
		if (target) {
			target.updateWorldMatrix(true, false);
			place.from(target.matrixWorld);
			if (target.matrixWorld.determinant() === 0) last.o.copy(place.o);
			else last.copy(place);
		}
		return last;
	}

	/** Scale of the object along its axes. */
	private scaleOf(t: Transform, out: Vector3): Vector3 {
		return out.set(t.x.length(), t.y.length(), t.z.length());
	}

	private worldSize(out: Vector3): Vector3 {
		return this.scaleOf(this.where(), out).multiply(w.set(...this._grid!.size));
	}

	private middle(out: Vector3): Vector3 {
		const { min, size } = this._grid!;
		return this.where().point(w.set(min[0] + size[0] / 2, min[1] + size[1] / 2, min[2] + size[2] / 2), out);
	}

	/** Middle of its underside, where the box of the flames stands. */
	private foot(out: Vector3): Vector3 {
		const { min, size } = this._grid!;
		return this.where().point(w.set(min[0] + size[0] / 2, min[1], min[2] + size[2] / 2), out);
	}

	/** Looking no farther than `within` metres (null: nothing there). */
	private surfaceNear(point: Vector3, within: number, out: Vector3): Vector3 | null {
		const at = this.where();
		relative.invert(at).point(point, w);
		const found = this._grid!.nearest(list(w), within / (this._grid!.cell * at.x.length()));
		return found && at.point(w.set(...found), out);
	}

	private request(point: Vector3, radius: number, power: number): void {
		if (this._requests.length < MAX_REQUESTS * 4) this._requests.push({ at: point.clone(), radius, power, way: new Vector3() });
		if (power > 0) this.wake();
	}

	// ---- for AnyFire (see BurnField) -----------------------------------------------------------------------

	/** @internal */
	texture(): GPUTexture | null {
		return this.sim?.field ?? null;
	}

	/** @internal World → 0..1 in the burn field. */
	worldToField(): Transform {
		const at = this.where();
		const { min, size } = this._grid!;
		const scale = this.scaleOf(at, v);
		const corner = at.point(w.set(...min), new Vector3());
		frame.rotationOf(at.toMatrix(m4)).stretch(scale.multiply(w.set(...size)));
		frame.o.copy(corner);
		return toField.invert(frame);
	}

	/** @internal */
	sparkStrength(): number {
		return this.active ? clamp(this.burning * 3, 0, 1) : 0;
	}

	/** @internal */
	sparkFrame(out: Transform): Transform {
		const at = this.where();
		const { min, size } = this._grid!;
		out.rotationOf(at.toMatrix(m4));
		at.point(w.set(...size).multiply(this.centre).add(v.set(...min)), out.o);
		return out;
	}

	/** @internal */
	sparkExtents(): Vector3 {
		return this.worldSize(new Vector3()).multiplyScalar(0.3);
	}

	/** @internal Of the spots in flames, the closest one. The simulated field does without it: there the gas is what touches other objects. */
	nearestFlame(point: Vector3, out: Vector3): Vector3 {
		const spots = this.spots();
		if (spots) {
			const from = list(this.spotsFrame(frame).back(v.copy(point).sub(frame.o), w));
			let best: Int3 | null = null;
			let far = Infinity;
			spots.at.forEach((a, i) => {
				const d = (a[0] - from[0]) ** 2 + (a[1] - from[1]) ** 2 + (a[2] - from[2]) ** 2;
				if (spots.flame[i]! > 0.3 && d < far) { best = a; far = d; }
			});
			if (best) return frame.point(v.set(...(best as Int3)), out);
		}
		return out.copy(this.sparkFrame(frame).o);
	}

	/** @internal */
	spots(): BurnSpots | null {
		return this.burnt?.spots ?? null;
	}

	/** @internal */
	spotsFrame(out: Transform): Transform {
		const at = this.where();
		out.rotationOf(at.toMatrix(m4));
		at.point(w.set(...this._grid!.min), out.o);
		return out;
	}

	// ---- simulation ------------------------------------------------------------------------------------------

	/** @internal */
	flames(): AnyFireProfile {
		return AnyFireProfile.from(this.profile ?? 'burning_object');
	}

	private wake(): void {
		this.calm = 0;
		this.wakeField();
		if (!this.fire) this.makeFire();
		if (!this.fire!.emitting) this.fire!.play();
	}

	/** Starts the burn field alone: something hot is touching it, but it may never catch. */
	private wakeField(): void {
		if (this.active) return;
		this.active = true;
		this.calm = 0;
		const server = this._server;
		if (this.sim || this.burnt || !server || !this._grid) return;
		if (server.fallback) {
			const spots = new BurnSpots(this._grid.surface, this._grid.cells, list(this.worldSize(new Vector3())));
			const picture = new Data3DTexture(spots.picture as never, ...spots.res);
			picture.minFilter = picture.magFilter = LinearFilter;
			picture.needsUpdate = true;
			this.burnt = { spots, picture };
			this.state.field = picture;
		} else {
			if (!server.gpu) return;
			this.sim = new BurnSim(server.gpu, this._grid);
			this.state.field = wrapTexture(this.sim.field);
		}
		this.worldSize(this.state.size);
		this.state.on = true;
	}

	private makeFire(): void {
		const size = this.worldSize(new Vector3()).max(v.setScalar(0.05));
		// flames in proportion to the object; the profile describes one about 1.5 m across
		const s = clamp(Math.max(size.x, size.y * 0.7, size.z) / 1.5, 0.1, 12) * this.flameScale;
		const [wide, tall] = this.flameRoom;
		const p = new AnyFireProfile(this.flames(), {
			volumeSize: [(size.x * wide + 0.5 * s) / s, (size.y * tall) / s, (size.z * wide + 0.5 * s) / s], volumeAnchor: [0.5, 0.02, 0.5], shape: 'none', duration: 0,
			detail: this.flameDetail > 0 ? this.flameDetail : Math.floor(clamp(76 + 34 * s, 72, 144) / 8) * 8,
		});
		const fire = this.fire = new AnyFire({
			profile: p, mode: 'volume', loopSound: this.loopSound, soundDb: this.soundDb, size: s, floorEnabled: true,
			// a small object burns with a thinner voice
			soundPitch: clamp((1.6 / s) ** 0.12, 0.9, 1.15),
		});
		fire.name = 'AnyFire flames';
		fire._field = this satisfies BurnField;
		this.foot(fire.position);
		this.updateWorldMatrix(true, false);
		fire.floorOffset = this.matrixWorld.elements[13]! + this.groundOffset - fire.position.y;
		this._server!.root.add(fire);
	}

	/** The (up to two) hottest fires whose gas reaches the object. A few times per second. */
	private findContacts(server: AnyFireServer): void {
		this.contacts = [];
		if (!this._grid || !this.catchesFire || this.consumed > 0.97 || !visible(this)) return;
		const box = this.worldBox(server._box);
		for (const f of server.all) {
			if (f === this.fire || f.ignites <= 0 || !f.isHot()) continue;
			const gas = f._gasBox(server._box2);
			if (!gas) this.touchCard(f, box);
			else if (gas.intersectsBox(box)) this.contacts.push(f);
		}
		if (this.contacts.length > 2) this.contacts.sort((a, b) => b.emission() * b.ignites - a.emission() * a.ignites).length = 2;
		if (this.contacts.length) this.wakeField();
	}

	/**
	 * 2D fires have no gas in space: the flame is taken as a line from the emitter to its tip, with the
	 * heat around it. (Measured in Godot against the 3D fires: same reach, same time to catch.)
	 */
	private touchCard(f: AnyFire, box: Box3): void {
		const drawn = this._server!.fallback;
		if (f.representation() === 'asleep' && !drawn) return;
		const jet = f.profile.shape === 'jet';
		const from = f.heatEnd(new Vector3());
		const to = f.heatCentre(new Vector3());
		let radius = f.heatRadius() * 0.45;
		if (!jet) {
			const rise = new Vector3().subVectors(to, f.rootOfFlame());
			f.nearestFlame(box.getCenter(v).clone(), from);
			to.copy(from).addScaledVector(rise, drawn ? 1.5 : 1);
			relative.invert(this.where());
			to.lerpVectors(from, to, this._grid!.stops(list(relative.point(from, v)), list(relative.point(to, w))));
			// (a wide fire gives off more, but what is next to it feels the same flame)
			radius = Math.min(f.heatRadius() * 0.7, rise.length() * 0.9);
		}
		radius += 1.4 * this._grid!.cell * this.where().x.length();
		const near = box.clone().expandByScalar(radius);
		const p = new Vector3();
		for (let i = 0; i < 6; i++) {
			p.lerpVectors(from, to, i / 5);
			if (!near.containsPoint(p)) continue;
			const at = this.surfaceNear(p, radius, new Vector3());
			if (!at || at.distanceTo(p) >= radius) continue;
			this.wakeField();
			let power = (0.8 * f.ignites * this.flameContact * this.look) / 60;
			if (f._field) power *= MathUtils.lerp(0.4, 1, f._field.sparkStrength());
			// a jet burns where it hits
			this._requests.push(jet ? { at, radius: radius * 0.7, power, way: new Vector3() } : { at: from, radius, power, way: to.sub(from) });
			return;
		}
	}

	/** @internal Called by the server every frame, before the fires. */
	_burn(server: AnyFireServer, steps: number, dt: number, time: number): void {
		if (this._server !== server) return;
		if (this.moved) this.ensure();
		const { target } = this;
		if (!target) return;
		target.updateWorldMatrix(true, false);
		const { fire } = this;
		if (!server._holds(target) || target.matrixWorld.determinant() === 0) {
			if (fire?.emitting) fire.stop();      // out of the scene, or scaled to nothing: it goes on when it is back
			return;
		}
		if (steps === 0) return;
		// counted in steps, not in frames: a 2D torch lights a crate as quickly at 30 fps as at 144
		this.look -= steps;
		if (this.look <= 0) {
			this.look = 8 + Math.floor(this._seed * 4);
			this.findContacts(server);
		}
		if (!this.active || !(this.sim || this.burnt)) return;
		this.state.clock = time;
		if (this.fire) {
			this.foot(this.fire.position);
			this.fire.visible = visible(target);
		}
		this.ticks += steps;
		// half the rate of the gas is plenty
		if (this.ticks < 2) return;
		const span = dt * this.ticks;
		this.ticks = 0;
		if (this.burnt) this.smoulder(span);
		else this.step(span, time);
		this.settle(span);
	}

	/** The same without WebGPU. */
	private smoulder(span: number): void {
		const { spots, picture } = this.burnt!;
		const at = this.spotsFrame(new Transform());
		for (const r of this._requests.splice(0)) spots.touch(list(at.back(v.copy(r.at).sub(at.o), v)), r.radius, r.power, list(at.back(r.way, w)));
		if (!spots.step(span, list(at.back(UP, v)), this.spreadSpeed, this.climb, this.burnTime, this.emberTime)) return;
		picture.needsUpdate = true;
		this.report({ burning: spots.burning, consumed: spots.consumed, centre: spots.burning > 0 ? spots.centre : null });
	}

	private step(span: number, time: number): void {
		const grid = this._grid!;
		const at = this.where();
		const d = params.fill(0);
		const put = (i: number, x: number, y: number, z: number, u: number) => { d[i] = x; d[i + 1] = y; d[i + 2] = z; d[i + 3] = u; };
		const back = this.worldToField();
		toWorld.invert(back);
		frame.rotationOf(at.toMatrix(m4)).back(UP, v);
		const count = Math.min(this._requests.length, MAX_REQUESTS);
		put(BURN.grid, grid.cells[0], grid.cells[1], grid.cells[2], grid.cell * at.x.length());
		put(BURN.time, span, time, this._seed, count);
		put(BURN.up, v.x, v.y, v.z, this.climb);
		put(BURN.rate, this.spreadSpeed, this.burnTime, this.flameContact, 1 / this.emberTime);
		// own flames, then the two fires that touch it: field → world → box of the fire
		const gases: (GPUTexture | null)[] = [null, null, null];
		[BURN.toX, BURN.aX, BURN.bX].forEach((rows, i) => {
			const f = i === 0 ? this.fire : this.contacts[i - 1];
			if (!f?._view || !f._frameReady) {
				relative.identity().rows(d, rows);
				return;
			}
			gases[i] = f._view.volume.gas;
			frame.copy(f._frame).stretch(f._boxSize);
			relative.invert(frame).multiply(relative, toWorld).rows(d, rows);
			d[BURN.flags + i] = i === 0 ? 1 : f.ignites * this.flameContact * 1.6;
		});
		this._requests.splice(0, count).forEach((r, i) => {
			back.point(r.at, v);
			back.turn(r.way, w);
			put(BURN.req + i * 8, v.x, v.y, v.z, r.radius);
			put(BURN.req + i * 8 + 4, r.power, w.x, w.y, w.z);
		});
		this.sim!.step(d, gases, (r) => this.report(r));
	}

	private report(r: BurnReport): void {
		if (!this.active) return;
		this.burning = r.burning;
		this.consumed = r.consumed;
		if (r.centre) this.centre.set(...r.centre);
		if (this.burning > 0 && !this.lit) {
			this.lit = true;
			this.dispatchEvent({ type: 'ignited' });
		}
		if (this.lit) this.dispatchEvent({ type: 'burnProgress', consumed: this.consumed, burning: this.burning });
	}

	/** Follows what the field reported: lights the flames, puts them out, goes back to sleep. */
	private settle(span: number): void {
		if (this.burning > 0) {
			this.calm = 0;
			if (!this.fire?.emitting) this.wake();       // it caught from another fire
		} else if (this.contacts.length) this.calm = Math.min(this.calm, 2);
		else {
			this.calm += span;
			// flames gone, embers cold: back to zero cost
			if (this.calm > 3 && this.fire?.emitting) {
				this.fire.stop();
				if (this.lit) {
					this.lit = false;
					this.dispatchEvent({ type: 'burntOut', consumed: this.consumed });
				}
			}
			if (this.calm > 3 + this.emberTime * 3) this.active = false;
		}
	}

	// ---- coming and going ---------------------------------------------------------------------------------------

	/** @internal */
	_enter(server: AnyFireServer): void {
		// it was put in another object, or burned with the GPU of another server
		if (this.moved || (this.sim && this.sim.gpu !== server.gpu) || (this.burnt && !server.fallback)) this.renew();
		this._server = server;
		server._join(this);
		if (this.built) this.dress();
		else this.build();
		if (this.fire) server.root.add(this.fire);
		for (const f of this.later.splice(0)) f();
	}

	/** @internal */
	_leave(): void {
		const { _server: server } = this;
		this.fire?.removeFromParent();
		server?._part(this);
		this._server = null;
		if (server?._closed) this.renew();
	}

	/** Gives the object its materials back and lets go of the GPU. */
	override dispose(): void {
		this.removeFromParent();
		if (this._server) this._leave();
		this.renew();
	}

	override copy(source: this, recursive?: boolean): this {
		super.copy(source, recursive);
		copyProps(this, source, ANY_FIRE_BURNABLE_DEFAULTS);
		// (the copy burns what it is put in)
		if (this.target === source.host) this.target = null;
		return this;
	}
}
