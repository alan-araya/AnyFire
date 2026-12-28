// The 2D fires: who burns in which layer, and one instanced mesh per profile to draw them.
import {
	type Camera, DoubleSide, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial, type Object3D, PlaneGeometry, Vector3,
} from 'three/webgpu';
import { attribute, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, cameraWorldMatrix, texture, uniform, uv, varying, vec2, vec4 } from 'three/tsl';
import { CardSim } from '../core/cards.js';
import type { Gpu } from '../core/gpu.js';
import { AnyFireProfile, T_MAX } from '../core/profile.js';
import { CARD } from '../generated/layout.js';
import type { AnyFire } from './any-fire.js';
import { draw, premultiplied, rampTexture, sceneViewZ, wrapTexture, type Node } from './tsl.js';

/** Independent simulations per profile before still fires start sharing. */
const VARIANTS = 4;

export class Slot {
	users: AnyFire[] = [];
	key = '';
	shared = false;
	params: Float32Array | null = null;
	emission = 0;
	centre: [number, number] = [0, 0];
	soot = 0;
	/** How far the card hangs from the fire (m), set by the owner. */
	lag: [number, number] = [0, 0];
	fresh = true;
}

/** What a fire tells its batch about its card. */
export class CardPicture {
	readonly at = new Vector3();
	visible = false;
	slot = 0;
	mirror = 1;
	opacity = 1;
	scale = 1;
	size: readonly [number, number] = [1, 1];
	offset: readonly [number, number] = [0, 0];
	centre: readonly [number, number] = [0, 0];
	glow = 0;
	trail: readonly [number, number] = [0, 0];
}

const eye = new Vector3();
const ahead = new Vector3();

/** The cards of the fires with the same profile: one draw call. */
export class Batch {
	readonly mesh: Mesh<InstancedBufferGeometry, MeshBasicNodeMaterial>;
	readonly pictures = new Set<CardPicture>();
	readonly u = {
		tMax: uniform(T_MAX), brightness: uniform(2.2), flameDensity: uniform(16), smokeDensity: uniform(6), depth: uniform(0.12), smokeColor: uniform(new Vector3()),
		smokeGlow: uniform(1), holdHue: uniform(0.18), reaction: uniform(new Vector3()), sunLight: uniform(new Vector3()), ambient: uniform(new Vector3(0.01, 0.01, 0.01)),
		reveal: uniform(0),
	};
	version = -1;
	private ramp: Node;
	private room = 0;
	private order: number[] = [];
	private keys: number[] = [];

	constructor(profile: AnyFireProfile, gas: Node) {
		this.ramp = texture(rampTexture(profile));
		const material = new MeshBasicNodeMaterial({ side: DoubleSide });
		premultiplied(material);
		material.name = 'AnyFire card';
		this.mesh = new Mesh(new InstancedBufferGeometry(), material);
		this.mesh.name = 'AnyFire cards';
		this.mesh.frustumCulled = false;
		this.resize(16);
		const at: Node = attribute('cardAt', 'vec3');
		const card: Node = attribute('card', 'vec4');
		const frame: Node = attribute('cardFrame', 'vec4');
		const glow: Node = attribute('cardGlow', 'vec4');
		const trail: Node = attribute('cardTrail', 'vec2');
		const metres = varying((uv() as Node).mul(frame.xy));
		const world = draw('cardPoint', { at, q: (uv() as Node).mul(frame.xy).add(frame.zw), camera: cameraPosition, cameraRight: (cameraWorldMatrix as Node).element(0).xyz }).toVar();
		const view = (cameraViewMatrix as Node).mul(vec4(world, 1));
		material.vertexNode = (cameraProjectionMatrix as Node).mul(view);
		material.colorNode = draw('cardFlame', {
			...this.u,
			metres, gap: (varying(view.z) as Node).sub(sceneViewZ()), card: varying(card), size: varying(frame.xy), glow: varying(glow), trail: varying(vec2(trail)),
			gas, ramp: this.ramp,
		});
	}

	private resize(n: number): void {
		const plane = new PlaneGeometry(1, 1);
		const g = new InstancedBufferGeometry();
		g.index = plane.index;
		g.setAttribute('position', plane.getAttribute('position'));
		g.setAttribute('uv', plane.getAttribute('uv'));
		for (const [name, size] of [['cardAt', 3], ['card', 4], ['cardFrame', 4], ['cardGlow', 4], ['cardTrail', 2]] as const) {
			const a = new InstancedBufferAttribute(new Float32Array(n * size), size);
			a.setUsage(DynamicDrawUsage);
			g.setAttribute(name, a);
		}
		this.mesh.geometry.dispose();
		this.mesh.geometry = g;
		this.room = n;
	}

	dress(p: AnyFireProfile, linear: (c: readonly number[]) => Vector3): void {
		const { u } = this;
		this.version = p.version;
		this.ramp.value = rampTexture(p);
		u.brightness.value = p.brightness;
		u.flameDensity.value = p.flameDensity;
		u.smokeDensity.value = p.smokeDensity;
		u.smokeColor.value.copy(linear(p.smokeColor));
		u.smokeGlow.value = p.smokeGlow;
		u.holdHue.value = p.holdHue;
		u.reaction.value.copy(linear(p.reactionColor)).multiplyScalar(p.reactionLight);
		u.depth.value = p.cardDepth;
	}

	/** Writes the cards of this frame, the far ones first. */
	flush(camera: Camera): void {
		const { mesh } = this;
		const list = [...this.pictures].filter((p) => p.visible);
		mesh.visible = list.length > 0;
		if (!list.length) return;
		if (list.length > this.room) this.resize(Math.max(list.length, this.room * 2));
		eye.setFromMatrixPosition(camera.matrixWorld);
		camera.getWorldDirection(ahead);
		const { order, keys } = this;
		order.length = keys.length = 0;
		mesh.position.set(0, 0, 0);
		list.forEach((p, i) => {
			order.push(i);
			keys.push(eye.copy(p.at).dot(ahead));
			mesh.position.addScaledVector(p.at, 1 / list.length);
		});
		order.sort((a, b) => keys[b]! - keys[a]!);
		const g = mesh.geometry;
		const array = (name: string) => g.getAttribute(name).array as Float32Array;
		const [at, card, frame, glow, trail] = [array('cardAt'), array('card'), array('cardFrame'), array('cardGlow'), array('cardTrail')];
		order.forEach((from, k) => {
			const p = list[from]!;
			at.set([p.at.x, p.at.y, p.at.z], k * 3);
			card.set([p.slot, p.mirror, p.opacity, p.scale], k * 4);
			frame.set([p.size[0], p.size[1], p.offset[0], p.offset[1]], k * 4);
			glow.set([p.centre[0], p.centre[1], p.glow, 0], k * 4);
			trail.set(p.trail, k * 2);
		});
		for (const name of ['cardAt', 'card', 'cardFrame', 'cardGlow', 'cardTrail']) (g.getAttribute(name) as InstancedBufferAttribute).needsUpdate = true;
		g.instanceCount = list.length;
	}

	dispose(): void {
		this.mesh.removeFromParent();
		this.mesh.geometry.dispose();
		this.mesh.material.dispose();
	}
}

export class Cards {
	readonly sim: CardSim;
	readonly size: readonly [number, number];
	/** Most cards simulated at once. Beyond it, fires share a slot even if they move. */
	max = 48;

	private readonly slots: Slot[] = [];
	private readonly batches = new Map<AnyFireProfile, Batch>();
	private readonly parent: Object3D;
	private gas: Node = null;
	private gasVersion = -1;
	private data = new Float32Array(CARD.floats * 8);

	constructor(gpu: Gpu, size: readonly [number, number], parent: Object3D) {
		this.sim = new CardSim(gpu, size);
		this.size = size;
		this.parent = parent;
	}

	get used(): number {
		return this.slots.filter((s) => s.users.length > 0).length;
	}

	// ---- slots -----------------------------------------------------------------------------------

	acquire(f: AnyFire, profile: AnyFireProfile, mayShare: boolean): number {
		const key = `${ids(profile)}|${f.worldSize().toFixed(3)}|${f.intensity.toFixed(2)}`;
		let free = -1;
		const same: number[] = [];
		this.slots.forEach((s, i) => {
			if (!s.users.length) { if (free < 0) free = i; } else if (s.key === key && s.shared) same.push(i);
		});
		const full = free < 0 && this.slots.length >= this.max;
		if ((mayShare && same.length >= VARIANTS) || (full && same.length)) {
			same.sort((a, b) => this.slots[a]!.users.length - this.slots[b]!.users.length);
			this.slots[same[0]!]!.users.push(f);
			return same[0]!;
		}
		if (full) return -1;
		if (free < 0) free = this.slots.push(new Slot()) - 1;
		Object.assign(this.slots[free]!, { users: [f], key, shared: mayShare, fresh: true, emission: 0, soot: 0, params: null });
		return free;
	}

	release(i: number, f: AnyFire): void {
		const s = this.slots[i];
		if (s) s.users = s.users.filter((u) => u !== f);
	}

	slot(i: number): Slot {
		return this.slots[i]!;
	}

	/** The first user of a slot feeds its parameters; the others only look at it. */
	isOwner(i: number, f: AnyFire): boolean {
		return this.slots[i]!.users[0] === f;
	}

	userIndex(i: number, f: AnyFire): number {
		return this.slots[i]!.users.indexOf(f);
	}

	// ---- picture ----------------------------------------------------------------------------------

	/** Points the pictures to the texture in use: it changes when more fires need more layers. */
	private look(): boolean {
		const { gas, version } = this.sim;
		if (gas && this.gasVersion !== version) {
			this.gasVersion = version;
			if (this.gas) this.gas.value = wrapTexture(gas);
			else this.gas = texture(wrapTexture(gas));
		}
		return gas !== null;
	}

	/** One batch per profile. Null until there is something to draw. */
	batch(p: AnyFireProfile, linear: (c: readonly number[]) => Vector3): Batch | null {
		if (!this.look()) return null;
		let b = this.batches.get(p);
		if (!b) {
			b = new Batch(p, this.gas);
			this.batches.set(p, b);
			this.parent.add(b.mesh);
		}
		if (b.version !== p.version) b.dress(p, linear);
		return b;
	}

	// ---- once per frame -----------------------------------------------------------------------------

	flush(steps: number, sweeps: number, camera: Camera): void {
		let top = 0;
		this.slots.forEach((s, i) => { if (s.users.length) top = i + 1; });
		if (top > 0 && steps > 0) {
			if (this.data.length < top * CARD.floats) this.data = new Float32Array(top * 2 * CARD.floats);
			const fresh: number[] = [];
			this.data.fill(0, 0, top * CARD.floats);
			for (let i = 0; i < top; i++) {
				const s = this.slots[i]!;
				if (!s.users.length || !s.params) continue;
				if (s.fresh) {
					s.fresh = false;
					fresh.push(i);
				}
				this.data.set(s.params, i * CARD.floats);
			}
			this.sim.step(this.data, top, steps, fresh, sweeps, this.max, (stats) => this.report(stats));
			this.look();
		}
		for (const b of this.batches.values()) b.flush(camera);
	}

	private report(f: Float32Array): void {
		this.slots.forEach((s, i) => {
			if (i * 4 + 3 >= f.length) return;
			s.emission = f[i * 4]!;
			if (s.emission > 1e-7) s.centre = [f[i * 4 + 1]! / s.emission, f[i * 4 + 2]! / s.emission];
			s.soot = f[i * 4 + 3]!;
		});
	}

	dispose(): void {
		for (const b of this.batches.values()) b.dispose();
		this.batches.clear();
		this.slots.length = 0;
		this.sim.dispose();
	}
}

const numbers = new WeakMap<AnyFireProfile, number>();
let last = 0;
function ids(p: AnyFireProfile): number {
	let n = numbers.get(p);
	if (n === undefined) numbers.set(p, n = ++last);
	return n;
}
