import { Object3D, type Object3DEventMap, Vector3 } from 'three';
import type { ProfileSource } from '../core/profile.js';
import { ANY_FIRE_PROJECTILE_DEFAULTS, type AnyFireProjectileProps } from '../generated/nodes.js';
import { AnyFire } from './any-fire.js';
import { AnyFireExplosion } from './explosion.js';
import type { Hit } from './physics.js';
import { copyProps, type Joined, register } from './registry.js';
import type { AnyFireServer } from './server.js';

const from = new Vector3();
const to = new Vector3();
const way = new Vector3();

export interface AnyFireProjectileEvents extends Object3DEventMap {
	/** Something was hit. */
	hit: { hit: Hit };
}

// (the properties come from the Godot addon: see generated/nodes.ts)
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export interface AnyFireProjectile extends AnyFireProjectileProps {}

/**
 * A fireball that flies along its -Z, hits, and leaves an explosion.
 *
 *     const f = new AnyFireProjectile();
 *     scene.add(f);
 *     f.launch(hand, direction.multiplyScalar(18));
 */
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export class AnyFireProjectile extends Object3D<AnyFireProjectileEvents> implements Joined {
	readonly isAnyFireProjectile = true;
	/** The ball. */
	readonly fire: AnyFire;
	/** How it moves (m/s). Zero: `speed`, along its -Z. */
	readonly velocity = new Vector3();

	/** @internal */
	_server: AnyFireServer | null = null;
	private age = 0;
	private over = false;

	constructor(options: Partial<AnyFireProjectileProps> & { profile?: ProfileSource } = {}) {
		super();
		const { profile = 'fireball', ...rest } = options;
		Object.assign(this, { ...ANY_FIRE_PROJECTILE_DEFAULTS, impact: 'explosion' }, rest);
		this.name = 'AnyFireProjectile';
		this.fire = new AnyFire({ profile, mode: 'volume', loopSound: 'fireball_loop' });
		this.fire.name = 'Fire';
		this.fire.addEventListener('finished', () => { this.dispose(); });
		this.add(this.fire);
		register(this);
	}

	/** Throws it from a point (world space). */
	launch(start: Vector3, velocity: Vector3): this {
		this.velocity.copy(velocity);
		this.position.copy(start);
		this.parent?.worldToLocal(this.position);
		// (for an object that is not a camera, lookAt points its +Z)
		this.lookAt(way.copy(start).sub(velocity));
		return this;
	}

	/** @internal */
	_tick(server: AnyFireServer, delta: number): void {
		if (this.over || delta <= 0) return;
		this.updateWorldMatrix(true, false);
		if (this.velocity.lengthSq() === 0) this.velocity.setFromMatrixColumn(this.matrixWorld, 2).normalize().multiplyScalar(-this.speed);
		this.age += delta;
		this.velocity.y -= this.fall * delta;
		from.setFromMatrixPosition(this.matrixWorld);
		to.copy(from).addScaledVector(this.velocity, delta);
		const hit = server.physics.raycast(from, way.copy(to).addScaledVector(this.velocity, 0.15 / Math.max(this.velocity.length(), 1e-3)), this.hitMask);
		// the ball keeps the orientation of the launch: the simulated box does not have to turn
		this.position.copy(hit ? hit.point : to);
		this.parent?.worldToLocal(this.position);
		if (hit) this.land(server, hit);
		else if (this.age > this.life) this.fade();
	}

	private land(server: AnyFireServer, hit: Hit): void {
		this.dispatchEvent({ type: 'hit', hit });
		const at = new Vector3().copy(hit.point).addScaledVector(hit.normal, 0.12);
		const parent = this.parent ?? server.scene;
		const place = (o: Object3D) => {
			if (o instanceof AnyFireExplosion) o.size = this.impactSize;
			o.position.copy(at);
			parent.worldToLocal(o.position);
			parent.add(o);
		};
		if (this.impact === 'explosion') place(new AnyFireExplosion());
		else if (typeof this.impact === 'function') place(this.impact());
		else if (this.impact !== null) void server.prefab(this.impact as never).then(place);
		this.fade();
	}

	private fade(): void {
		this.over = true;
		this.fire.stop();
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

	override dispose(): void {
		this.removeFromParent();
		if (this._server) this._leave();
		this.fire.dispose();
	}

	override copy(source: this, recursive = true): this {
		super.copy(source, false);
		copyProps(this, source, ANY_FIRE_PROJECTILE_DEFAULTS);
		this.velocity.copy(source.velocity);
		this.fire.copy(source.fire, false);
		if (recursive) for (const c of source.children) if (c !== source.fire) this.add(c.clone());
		return this;
	}
}
