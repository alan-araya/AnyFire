// The lights of the fires. three.js builds the number of lights into every material: a light that
// comes or goes makes all of them compile again. So the fires never create lights of their own.
// They describe the ones they would like, and a pool that never shrinks lends them to those that
// matter most for what the camera sees.
//
// With `renderer.lighting = new ClusteredLighting()` (three/addons) the number of lights does not
// matter any more, and every fire gets its own.
import { flameShadow } from './soft-shadow.js';
import { type Camera, Color, Lighting, type Object3D, PointLight, Vector3, type WebGPURenderer } from 'three/webgpu';

/** The light a fire would like to have. */
export class FireLight {
	readonly position = new Vector3();
	readonly color = new Color(1, 0.56, 0.24);
	/** Energy in the unit of Godot: intensity / π. */
	energy = 0;
	range = 8;
	decay = 1.3;
	/** Radius of the flame: how soft its shadows are (m). */
	size = 0.08;
	/** It would like to cast shadows. */
	shadow = false;
	/** It moved since the last frame. */
	moved = false;
	/** @internal */
	lamp: PointLight | null = null;
	/** @internal Fades in when it gets a lamp: nothing pops. */
	presence = 0;
	/** @internal A flash cannot wait: it comes in at once. */
	sudden = false;
	/** @internal */
	rank = 0;
}

const eye = new Vector3();
const ahead = new Vector3();
const to = new Vector3();

/** How much of what the camera sees this light may change. */
function weigh(l: FireLight, spread: number, flat: boolean): number {
	to.subVectors(l.position, eye);
	const depth = to.dot(ahead);
	const aside = Math.sqrt(Math.max(to.lengthSq() - depth * depth, 0));
	const near = Math.max(depth, 0);
	// from the light to the nearest thing in the picture that it could shine on
	const miss = Math.hypot(Math.max(aside - spread * (flat ? 1 : near), 0), Math.max(-depth, 0));
	return l.energy * Math.max(1 - miss / l.range, 0) ** 2 * (l.range / Math.max(near, l.range * 0.4)) ** 2;
}

export class LightPool {
	/** Most lights without shadows at the same time. */
	max = 8;
	/** Most lights with shadows at the same time. */
	maxShadows = 2;
	/** Side of each of the six faces of a shadow map (pixels). */
	mapSize = 512;

	/** @internal Samples of each soft shadow, and rays that measure how soft it is. */
	samples = 16;
	/** @internal */
	probes = 6;
	private filter: unknown = null;
	/** @internal The depth buffer is neither logarithmic nor reversed. */
	plainDepth = true;

	private readonly parent: Object3D;
	private readonly plain: PointLight[] = [];
	private readonly shadowed: PointLight[] = [];

	constructor(parent: Object3D) {
		this.parent = parent;
	}

	private add(shadow: boolean): PointLight {
		const l = new PointLight(0xffffff, 0, 1);
		l.name = shadow ? 'AnyFire light with shadows' : 'AnyFire light';
		if (shadow) {
			l.castShadow = true;
			l.shadow.mapSize.set(this.mapSize, this.mapSize);
			// (the filter reads the plain depth of three.js: with another kind the usual one stays)
			if (this.plainDepth) {
				l.shadow.normalBias = 0.004;
				(l.shadow as unknown as { filterNode: unknown }).filterNode = this.filter ??= flameShadow(this.samples, this.probes);
			} else {
				l.shadow.bias = -0.001;
				l.shadow.normalBias = 0.01;
			}
			l.shadow.autoUpdate = false;
			l.shadow.needsUpdate = true;
		}
		(shadow ? this.shadowed : this.plain).push(l);
		this.parent.add(l);
		return l;
	}

	/**
	 * Makes room for this many lights. In steps: each time there are more than ever, every lit
	 * material of the scene compiles again.
	 */
	reserve(plain: number, shadows: number, free = false): void {
		const grow = (pool: PointLight[], want: number, shadow: boolean) => {
			if (want <= pool.length) return;
			const step = free && !shadow ? want : Math.min(2 ** Math.ceil(Math.log2(want)), shadow ? this.maxShadows : this.max);
			while (pool.length < step) this.add(shadow);
		};
		grow(this.plain, free ? plain : Math.min(plain, this.max), false);
		grow(this.shadowed, Math.min(shadows, this.maxShadows), true);
	}

	/**
	 * Once per frame, with the lights of every fire. `room`: how many lights the scene may come to
	 * need, and how many of them with shadows. The materials compile once, before the first picture.
	 */
	update(wanted: readonly FireLight[], room: readonly [number, number], camera: Camera, renderer: WebGPURenderer, delta: number): void {
		// (any lighting other than the default one takes the lights from a buffer)
		const free = (renderer.lighting as object).constructor !== Lighting;
		eye.setFromMatrixPosition(camera.matrixWorld);
		ahead.setFromMatrixColumn(camera.matrixWorld, 2).negate().normalize();
		const lens = camera.projectionMatrix.elements;
		const spread = Math.hypot(1 / lens[0]!, 1 / lens[5]!);
		const shadows = Math.min(room[1], this.maxShadows);
		this.reserve(room[0] - shadows, shadows, free);
		const lit: FireLight[] = [];
		for (const l of wanted) {
			if (l.energy <= 0.001) { this.release(l); continue; }
			// (the ones that already have a lamp keep it at a tie)
			l.rank = weigh(l, spread, lens[15]! > 0.5) * (l.lamp ? 1.4 : 1);
			lit.push(l);
		}
		lit.sort((a, b) => b.rank - a.rank);
		this.share(lit.filter((l) => l.shadow), this.shadowed, this.maxShadows, true);
		this.share(lit.filter((l) => !l.shadow), this.plain, free ? Infinity : this.max, false);

		const used = new Set<PointLight>();
		for (const l of wanted) {
			const { lamp } = l;
			if (!lamp) continue;
			used.add(lamp);
			l.presence = l.sudden ? 1 : Math.min(1, l.presence + delta * 6);
			lamp.color.copy(l.color);
			lamp.intensity = l.energy * Math.PI * l.presence;
			lamp.distance = l.range;
			lamp.decay = l.decay;
			if (!lamp.position.equals(l.position)) lamp.position.copy(l.position);
			if (lamp.castShadow) {
				const { shadow } = lamp;
				if (l.moved) shadow.needsUpdate = true;
				// what is right next to the flame (the cage of a torch) would throw a giant shadow, and
				// a real flame is as wide as it: nothing of it is left on the wall
				const near = Math.max(l.size * 2.6, 0.01);
				if (shadow.camera.near !== near || shadow.camera.far !== l.range) {
					shadow.camera.near = near;
					shadow.camera.far = l.range;
					shadow.camera.updateProjectionMatrix();
					shadow.needsUpdate = true;
				}
				shadow.radius = this.plainDepth ? l.size : 3;
			}
		}
		for (const lamp of [...this.plain, ...this.shadowed]) {
			if (!used.has(lamp)) lamp.intensity = 0;
			if (free && !lamp.castShadow) lamp.visible = used.has(lamp);
		}
	}

	private share(list: FireLight[], pool: PointLight[], max: number, shadow: boolean): void {
		const chosen = list.slice(0, max);
		const keep = new Set(chosen);
		const taken = new Set<PointLight>();
		for (const l of list) if (l.lamp && !keep.has(l)) this.release(l);
		for (const l of chosen) {
			// (between a lamp with shadows and one without, its light goes on)
			if (l.lamp && l.lamp.castShadow !== shadow) l.lamp = null;
			if (l.lamp) taken.add(l.lamp);
		}
		const idle = pool.filter((p) => !taken.has(p));
		for (const l of chosen) {
			if (l.lamp) continue;
			const lamp = idle.pop() ?? this.add(shadow);
			l.lamp = lamp;
			lamp.position.copy(l.position);
			if (shadow) lamp.shadow.needsUpdate = true;
		}
	}

	release(l: FireLight): void {
		l.lamp = null;
		l.presence = 0;
	}

	/** Lights ready to be lent. */
	get size(): number {
		return this.plain.length + this.shadowed.length;
	}

	dispose(): void {
		for (const l of [...this.plain, ...this.shadowed]) {
			l.removeFromParent();
			l.dispose();
		}
		this.plain.length = this.shadowed.length = 0;
	}
}
