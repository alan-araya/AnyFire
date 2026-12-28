import { Object3D, Vector3 } from 'three';
import { ANY_FIRE_COLLIDER_DEFAULTS, type AnyFireColliderProps } from '../generated/nodes.js';
import { copyProps, type Joined, register, visible } from './registry.js';
import type { AnyFireServer } from './server.js';
import { Transform } from './transform.js';

const q = new Vector3();
const p = new Vector3();
const place = new Transform();
const turned = new Transform();

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export interface AnyFireCollider extends AnyFireColliderProps {}

/**
 * A solid the fire flows around: sphere, box or capsule. Put it inside a character, a wall, a
 * pot... Each 3D fire takes the 8 nearest ones. (The 2D version ignores them.)
 */
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export class AnyFireCollider extends Object3D implements Joined {
	/** @internal */
	_server: AnyFireServer | null = null;

	constructor(options: Partial<AnyFireColliderProps> = {}) {
		super();
		Object.assign(this, { ...ANY_FIRE_COLLIDER_DEFAULTS, size: [...ANY_FIRE_COLLIDER_DEFAULTS.size] }, options);
		this.name = 'AnyFireCollider';
		register(this);
	}

	/** @internal */
	_enter(server: AnyFireServer): void {
		this._server = server;
		server._join(this);
	}

	/** @internal */
	_leave(): void {
		this._server?._part(this);
		this._server = null;
	}

	private get _k(): number {
		const e = this.matrixWorld.elements;
		return Math.hypot(e[0]!, e[1]!, e[2]!);
	}

	/** Radius of a sphere that contains it. */
	reach(): number {
		const [x, y, z] = this.size;
		return (this.shape === 'box' ? Math.hypot(x, y, z) * 0.5 : this.radius + (this.shape === 'capsule' ? y * 0.5 : 0)) * this._k;
	}

	/** @internal */
	_touches(centre: Vector3, radius: number): boolean {
		this.updateWorldMatrix(true, false);
		const reach = this.reach();
		return reach > 0 && p.setFromMatrixPosition(this.matrixWorld).distanceTo(centre) < radius + reach && visible(this);
	}

	/** Distance from a point (world space) to its surface; negative inside. */
	distanceTo(point: Vector3): number {
		const s = this._k;
		place.rotationOf(this.matrixWorld);
		place.back(p.subVectors(point, place.o), q).divideScalar(s);
		const [x, y, z] = this.size;
		if (this.shape === 'box') {
			const a = Math.abs(q.x) - x * 0.5;
			const b = Math.abs(q.y) - y * 0.5;
			const c = Math.abs(q.z) - z * 0.5;
			return (Math.hypot(Math.max(a, 0), Math.max(b, 0), Math.max(c, 0)) + Math.min(Math.max(a, b, c), 0)) * s;
		}
		if (this.shape === 'capsule') {
			const h = Math.max(y * 0.5 - this.radius, 0);
			q.y -= Math.min(Math.max(q.y, -h), h);
		}
		return (q.length() - this.radius) * s;
	}

	/** Distance along the segment a → b to where it enters the solid (Infinity: it misses). */
	rayDistance(a: Vector3, b: Vector3): number {
		const length = a.distanceTo(b);
		const at = new Vector3();
		let t = 0;
		for (let i = 0; i < 24; i++) {
			const d = this.distanceTo(at.lerpVectors(a, b, t / Math.max(length, 1e-5)));
			if (d < 0.01) return t;
			t += d;
			if (t > length) break;
		}
		return Infinity;
	}

	/** @internal Five vec4, as in vol_common.glslinc. `toBox` takes the world to the axes of the fire's box. */
	_pack(toBox: Transform, out: Float32Array, at: number): void {
		const s = this._k;
		place.rotationOf(this.matrixWorld);
		turned.multiply(toBox, place);
		const [x, y, z] = this.size;
		let half = y * 0.5 * s;
		if (this.shape === 'capsule') half = Math.max(half - this.radius * s, 0);
		out.set([turned.o.x, turned.o.y, turned.o.z, ['sphere', 'box', 'capsule'].indexOf(this.shape), x * 0.5 * s, half, z * 0.5 * s, this.radius * s,
			// rows: box axes → collider axes
			turned.x.x, turned.x.y, turned.x.z, 0,
			turned.y.x, turned.y.y, turned.y.z, 0,
			turned.z.x, turned.z.y, turned.z.z, 0], at);
	}

	override copy(source: this, recursive?: boolean): this {
		super.copy(source, recursive);
		copyProps(this, source, ANY_FIRE_COLLIDER_DEFAULTS);
		return this;
	}
}
