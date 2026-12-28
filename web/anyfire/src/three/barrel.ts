import { Box3, MathUtils, type Mesh, Object3D, type Object3DEventMap, Quaternion, Vector3 } from 'three';
import { ANY_FIRE_EXPLOSIVE_BARREL_DEFAULTS, type AnyFireExplosiveBarrelProps } from '../generated/nodes.js';
import { AnyFireExplosion, type BlastListener } from './explosion.js';
import { copyProps, discard, type Joined, register } from './registry.js';
import type { AnyFireServer } from './server.js';

const rand = MathUtils.randFloat;
const v = new Vector3();
const DEBRIS = 'models/explosive_barrel/barrel_debris.glb';
/** Where the pieces have been loaded and shown to the GPU. */
const ready = new WeakSet<AnyFireServer>();

export interface AnyFireExplosiveBarrelEvents extends Object3DEventMap {
	/** It went off, and is no longer in the scene. */
	exploded: { barrel: AnyFireExplosiveBarrel };
}

// (the properties come from the Godot addon: see generated/nodes.ts)
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export interface AnyFireExplosiveBarrel extends AnyFireExplosiveBarrelProps {}

/**
 * Barrel that blows up when hit by a blast, when it has been in the flames for a while, or when you
 * call `explode()`. Leaves torn pieces and lights what is around. With its model:
 *
 *     scene.add(await server.prefab('explosive_barrel'));
 *
 * Anything else may be put in it instead: `new AnyFireExplosiveBarrel().add(model)`. If a physics
 * engine moves it, tell your adapter so (see RapierPhysics.link).
 */
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export class AnyFireExplosiveBarrel extends Object3D<AnyFireExplosiveBarrelEvents> implements Joined, BlastListener {
	readonly isAnyFireExplosiveBarrel = true;

	/** @internal */
	_server: AnyFireServer | null = null;
	private heat = 0;
	private gone = false;
	private clock = 0;

	constructor(options: Partial<AnyFireExplosiveBarrelProps> = {}) {
		super();
		Object.assign(this, { ...ANY_FIRE_EXPLOSIVE_BARREL_DEFAULTS, explosion: 'explosion', debris: 'barrel_debris', chainDelay: [...ANY_FIRE_EXPLOSIVE_BARREL_DEFAULTS.chainDelay] }, options);
		this.name = 'AnyFireExplosiveBarrel';
		register(this);
	}

	/** @internal */
	_tick(server: AnyFireServer, delta: number): void {
		this.clock += delta;
		if (this.gone || this.fuse <= 0 || this.clock < 0.2) return;
		this.updateWorldMatrix(true, false);
		const hot = server.heatAt(v.set(0, 0.45, 0).applyMatrix4(this.matrixWorld));
		this.heat = Math.max(0, this.heat + (hot > 0.55 ? this.clock : -this.clock * 0.5));
		this.clock = 0;
		if (this.heat > this.fuse) this.explode();
	}

	onBlast(_from: Vector3, power: number): void {
		if (power > 0.2 && !this.gone) this._server?._later(rand(...this.chainDelay), () => { this.explode(); });
	}

	explode(): void {
		const { parent, _server: server } = this;
		if (this.gone || !parent || !server) return;
		this.gone = true;
		this.updateWorldMatrix(true, false);
		const at = this.matrixWorld.clone();
		if (this.debris !== null) this.scatter(server, parent);
		if (this.explosion !== null) {
			const place = (e: Object3D) => {
				if (e instanceof AnyFireExplosion) e.size = this.explosionSize;
				parent.worldToLocal(e.position.setFromMatrixPosition(at).add(new Vector3(0, 0.15, 0)));
				parent.add(e);
			};
			if (this.explosion === 'explosion') place(new AnyFireExplosion());
			else if (typeof this.explosion === 'function') place(this.explosion());
			else void server.prefab(this.explosion as never).then(place);
		}
		discard(this);
		this._leave();
		this.dispatchEvent({ type: 'exploded', barrel: this });
	}

	/** Throws the pieces it breaks into. */
	private scatter(server: AnyFireServer, parent: Object3D): void {
		const at = this.matrixWorld.clone();
		const { debris } = this;
		const wait = typeof debris === 'function' ? Promise.resolve(debris()) : server.assets.model(debris === 'barrel_debris' ? DEBRIS : (debris as string));
		void wait.then((pieces) => {
			pieces.updateMatrixWorld(true);
			const list: Mesh[] = [];
			pieces.traverse((o) => { if ((o as Mesh).isMesh) list.push(o as Mesh); });
			const middle = new Vector3(0, 0.35, 0).applyMatrix4(at);
			const strength = Math.sqrt(this.explosionSize);
			const [turn, scale] = [new Quaternion(), new Vector3()];
			at.decompose(new Vector3(), turn, scale);
			parent.updateWorldMatrix(true, false);
			const inside = parent.matrixWorld.clone().invert();
			for (const m of list) {
				// (each piece turns around its own middle)
				const box = new Box3().setFromObject(m);
				const centre = box.getCenter(new Vector3());
				const piece = new Object3D();
				piece.name = m.name;
				const local = m.matrixWorld.clone().setPosition(new Vector3().setFromMatrixPosition(m.matrixWorld).sub(centre));
				m.removeFromParent();
				// (many, small and moving: their shadows cost more than they show)
				m.castShadow = false;
				local.decompose(m.position, m.quaternion, m.scale);
				piece.add(m);
				piece.position.copy(centre).applyMatrix4(at);
				piece.quaternion.copy(turn);
				piece.scale.copy(scale);
				const out = new Vector3().subVectors(piece.position, middle).normalize().add(new Vector3(0, rand(0.4, 1.4), 0));
				const velocity = out.multiplyScalar(rand(4, 11)).add(new Vector3(rand(-1.5, 1.5), 0, rand(-1.5, 1.5))).multiplyScalar(strength);
				const spin = new Vector3(rand(-11, 11), rand(-11, 11), rand(-11, 11));
				piece.applyMatrix4(inside);
				parent.add(piece);
				server._throw(piece, velocity, spin, 2, this.debrisLife * rand(0.7, 1.2));
			}
		});
	}

	/** @internal */
	_enter(server: AnyFireServer): void {
		this._server = server;
		server._join(this);
		if (this.debris === 'barrel_debris' && !ready.has(server)) {
			ready.add(server);
			void server.assets.model(DEBRIS).then((m) => { server._warmUp(m); }, () => { ready.delete(server); });
		}
	}

	/** @internal */
	_leave(): void {
		this._server?._part(this);
		this._server = null;
	}

	override dispose(): void {
		this.removeFromParent();
		if (this._server) this._leave();
	}

	override copy(source: this, recursive?: boolean): this {
		super.copy(source, recursive);
		copyProps(this, source, ANY_FIRE_EXPLOSIVE_BARREL_DEFAULTS);
		return this;
	}
}
