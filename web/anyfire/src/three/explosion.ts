import { MathUtils, Object3D, type Object3DEventMap, Quaternion, Vector3 } from 'three';
import { AnyFireProfile, type ProfileSource } from '../core/profile.js';
import { ANY_FIRE_EXPLOSION_DEFAULTS, type AnyFireExplosionProps } from '../generated/nodes.js';
import { AnyFire } from './any-fire.js';
import { Blast, BLAST_LIFE, countsOf } from './blast.js';
import type { FireLight } from './lights.js';
import { Scorch, Shockwave } from './marks.js';
import type { Hit } from './physics.js';
import { copyProps, discard, type Joined, register } from './registry.js';
import type { AnyFireServer } from './server.js';
import { rampTexture } from './tsl.js';

const clamp = MathUtils.clamp;
const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const rand = MathUtils.randFloat;
const UP = new Vector3(0, 1, 0);
const SHOCK_TIME = 0.15;
const v = new Vector3();
const w = new Vector3();

export interface AnyFireExplosionEvents extends Object3DEventMap {
	/** The blast has just gone off. */
	exploded: object;
	/**
	 * The fire is over: no flame, no smoke, and nothing burning on the ground. (The burn mark may still
	 * be there.)
	 */
	finished: object;
}

/** Anything in the scene with this method hears about the blasts that reach it. */
export interface BlastListener {
	/** `power`: 0..1, less the further it is. */
	onBlast(from: Vector3, power: number): void;
}

// (the properties come from the Godot addon: see generated/nodes.ts)
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export interface AnyFireExplosion extends AnyFireExplosionProps {}

/**
 * An explosion ready to drop in a game: simulated fireball and smoke, flash, sparks, dirt, burning
 * pieces, dust, shock wave, sound, burn mark, push on the bodies of the physics engine and fire on
 * the AnyFireBurnable around it.
 *
 *     const e = new AnyFireExplosion({ size: 0.8 });
 *     e.position.copy(where);
 *     scene.add(e);
 *
 * It goes off when it enters the scene (`autoplay`) and removes itself when nothing of it is left.
 * Objects with a method `onBlast(from, power)` get a call too.
 */
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export class AnyFireExplosion extends Object3D<AnyFireExplosionEvents> implements Joined {
	readonly isAnyFireExplosion = true;
	/** The simulated fireball. */
	readonly fire: AnyFire;
	/** What is heard: one of these, at random. Null: silence. */
	sounds: string[] | null = ['explosion_1', 'explosion_2', 'explosion_3'];

	/** @internal */
	_server: AnyFireServer | null = null;
	/** @internal */
	_blast: Blast | null = null;

	private clock = -1;
	private burns = false;
	private fireballOver = false;
	private marked = false;
	private mark: Scorch | null = null;
	private shock: Shockwave | null = null;
	/** The fires on the ground: when each is lit and when it goes out. */
	private readonly left = new Map<AnyFire, { from: number; to: number; lit: boolean }>();
	private played = false;
	/** It was taken out of the scene half way. */
	private cut = false;

	constructor(options: Partial<AnyFireExplosionProps> & { profile?: ProfileSource } = {}) {
		super();
		const { profile = 'explosion', ...rest } = options;
		Object.assign(this, { ...ANY_FIRE_EXPLOSION_DEFAULTS, dustColor: [...ANY_FIRE_EXPLOSION_DEFAULTS.dustColor] }, rest);
		this.name = 'AnyFireExplosion';
		this.fire = new AnyFire({ profile: AnyFireProfile.from(profile), mode: 'volume', emitting: false, floorEnabled: true, floorOffset: -0.35 });
		this.fire.name = 'Fire';
		this.fire.position.y = 0.35;
		this.fire.addEventListener('finished', () => { this.fireballOver = true; });
		this.add(this.fire);
		register(this);
	}

	/** Goes off. It can be called again: the explosion starts over. */
	explode(): void {
		const server = this._server;
		if (!server) {
			// it is not part of the scene yet: it goes off as soon as it is
			this.autoplay = true;
			this.played = false;
			return;
		}
		this.parts(server);
		this.played = true;
		this.clock = 0;
		this.burns = true;
		this.fireballOver = false;
		const at = this.where();
		const ground = this.ground(server, at);
		const high = ground ? Math.max(at.y - ground.point.y, 0) : Infinity;
		const { size, fire } = this;
		fire.size = size;
		this.settle(at, high);
		fire.restart();
		if (this.sounds) server.sounds.play(this.sounds, at, server.camera, { near: 14, far: 260, pitch: rand(0.92, 1.06) / size ** 0.2 });
		this._blast?.start(at, size, high, server.windAt(at, v), server.ambient);
		this.marked = this.scorch && this.scorchLife > 0 && high < 1.6 * size;
		const mark = this.mark!;
		mark.visible = this.marked;
		if (this.marked) {
			// flat on the ground, turned any way, smaller the higher it goes off
			const wide = 7.6 * size * (1 - (0.35 * high) / size);
			mark.position.copy(ground!.point);
			mark.quaternion.setFromUnitVectors(UP, ground!.normal).multiply(new Quaternion().setFromAxisAngle(UP, Math.random() * Math.PI * 2));
			mark.scale.set(wide, 1.4 * size, wide);
		}
		this.leaveFires(server, at, high);
		this.show(server, 0);
		this.push(server, at);
		this.dispatchEvent({ type: 'exploded' });
	}

	/** Its pieces, the first time it goes off. */
	private parts(server: AnyFireServer): void {
		if (this.mark) return;
		const { profile } = this.fire;
		const ramp = rampTexture(profile);
		this.mark = new Scorch(server.assets, ramp);
		this.shock = new Shockwave();
		server.root.add(this.mark, this.shock);
		if (this.particles <= 0 && this.flash <= 0) return;
		const { x, y, z } = server._linear(this.dustColor);
		this._blast = new Blast(countsOf(this), profile, new Vector3(x, y, z), server.assets, server.root);
	}

	private where(out = new Vector3()): Vector3 {
		this.updateWorldMatrix(true, false);
		return out.setFromMatrixPosition(this.matrixWorld);
	}

	/** What burns on the ground after the fireball: fuel that splashed and pieces that fell. */
	private leaveFires(server: AnyFireServer, at: Vector3, high: number): void {
		for (const f of this.left.keys()) f.dispose();
		this.left.clear();
		const { size } = this;
		if (high > 1.6 * size) return;
		for (let i = 0; i < this.groundFires; i++) {
			// the first one where it went off, the others around
			const a = Math.PI * 2 * (i * 0.382 + Math.random() * 0.2);
			const r = (i === 0 ? 0.3 : rand(1.2, 3.6)) * size;
			const hit = this.ground(server, new Vector3(at.x + Math.cos(a) * r, at.y, at.z + Math.sin(a) * r), 1, 2.5);
			if (!hit || hit.normal.y < 0.6) continue;
			const f = new AnyFire({
				profile: 'ground_fire', mode: 'card', size: size * (i === 0 ? 1.15 : rand(0.4, 0.85)), emitting: false, shareCards: false, smokeEnabled: false, shadowEnabled: false,
				// lights are what costs: two are enough
				sparksEnabled: i === 0, lightEnabled: i < 2, lightScale: 3, freeWhenFinished: true,
			});
			f.rotation.y = Math.random() * Math.PI * 2;
			f.position.copy(hit.point);
			f.addEventListener('finished', () => { this.left.delete(f); });
			server.root.add(f);
			this.left.set(f, { from: rand(0.25, 0.7) * Math.sqrt(size), to: this.groundFireLife * (i === 0 ? 1 : rand(0.45, 0.95)), lit: false });
		}
	}

	/** Where the ground is below a point: the first thing that is not a loose body (null: none near). */
	private ground(server: AnyFireServer, from: Vector3, above = 0.3, below = 12): Hit | null {
		return server.physics.raycast(v.copy(from).addScaledVector(UP, above * this.size), w.copy(from).addScaledVector(UP, -below * this.size), this.blastMask, true);
	}

	/** On the ground the blast spreads over it. In mid-air it needs room below, and no floor. */
	private settle(at: Vector3, high: number): void {
		const { fire } = this;
		fire.updateWorldMatrix(true, false);
		const box = fire.profile.volumeSize[1] * fire.worldSize();
		const up = v.setFromMatrixPosition(fire.matrixWorld).y - at.y;
		const below = fire.profile.volumeAnchor[1] * box;
		fire.floorEnabled = high < Infinity;
		fire.floorOffset = high < Infinity ? -(high + up) : 0;
		fire.roomBelow = clamp(high + up - below, 0, box * 0.26);
	}

	/** @internal */
	_tick(server: AnyFireServer, delta: number): void {
		if (this.clock < 0) return;
		this.clock += delta;
		this.show(server, this.clock);
		if (this.burns && this.fireballOver && !this.left.size) this.burnOut();
		const whole = Math.max(this.marked ? this.scorchLife : 0, this._blast ? BLAST_LIFE * Math.sqrt(this.size) : 0);
		if (!this.burns && this.clock > whole) this.end();
	}

	private burnOut(): void {
		this.burns = false;
		this.dispatchEvent({ type: 'finished' });
	}

	private end(): void {
		this.clock = -1;
		this._blast?.hide();
		if (this.freeWhenFinished) this.dispose();
	}

	private show(server: AnyFireServer, t: number): void {
		const { size } = this;
		for (const [f, life] of this.left) {
			const burns = t >= life.from && t < life.to;
			// it dies down before it goes out
			if (burns) f.intensity = clamp((life.to - t) / 1.5, 0.35, 1);
			if (burns !== f.emitting) f.emitting = burns;
			life.lit ||= burns;
			// too short a life to be lit at all: there will be no end to wait for
			if (t < life.to || life.lit) continue;
			this.left.delete(f);
			f.dispose();
		}
		const at = this.where();
		const shock = this.shock!;
		const u = t / (SHOCK_TIME * Math.sqrt(size));
		shock.visible = u < 1;
		if (u < 1) {
			shock.position.copy(at);
			shock.scale.setScalar((0.8 + this.blastRadius * 1.9 * (1 - (1 - u) ** 1.6)) * size);
			shock.wave.strength = (1 - u) ** 2;
		}
		if (this._blast) {
			const middle = this.fire._gasBox(server._box)?.getCenter(new Vector3()) ?? at.clone().addScaledVector(UP, size);
			this._blast.show(t, middle, v.setFromMatrixColumn(server.camera.matrixWorld, 2).negate(), server.timeScale);
		}
		if (!this.marked) return;
		const mark = this.mark!;
		const fade = Math.min(this.scorchLife * 0.3, 5);
		mark.burn.opacity = smooth(0, 0.12, t) * (1 - smooth(this.scorchLife - fade, this.scorchLife, t));
		mark.burn.heat = 1.05 * Math.exp(-t / (9 * Math.sqrt(size)));
		mark.visible = t < this.scorchLife;
	}

	/** Lights what burns, pushes what is loose and tells whoever wants to know. */
	private push(server: AnyFireServer, at: Vector3): void {
		const r = this.blastRadius * this.size;
		if (this.ignites) {
			for (const b of server.burnables) {
				const near = b.nearestPoint(at);
				const d = near.distanceTo(at);
				if (d < r * 0.7) b.ignite(near, r * 0.28 * (1.2 - d / r));
			}
		}
		if (this.impulse <= 0) return;
		const told = new Set<Object3D>([this]);
		const tell = (object: Object3D | null, power: number) => {
			for (let o = object; o; o = o.parent) {
				const listener = o as Object3D & Partial<BlastListener>;
				if (!listener.onBlast) continue;
				if (!told.has(o)) {
					told.add(o);
					listener.onBlast(at.clone(), power);
				}
				return;
			}
		};
		for (const o of server._listeners()) {
			const d = o.getWorldPosition(v).distanceTo(at);
			if (d < r) tell(o, clamp(1 - d / r, 0.05, 1));
		}
		server.physics.blast?.(at, r, this.impulse, this.blastMask, tell);
	}

	/** @internal Lights it would like, besides those of its fires. */
	get _lights(): FireLight[] {
		return this.clock >= 0 && this._blast ? [this._blast.light] : [];
	}

	/** @internal */
	_enter(server: AnyFireServer): void {
		this._server = server;
		server._join(this);
		if (this.autoplay && !this.played) this.explode();
		else if (this.cut) {
			// its pieces are gone: it is over
			this.fire.extinguish();
			if (this.burns) this.burnOut();
			this.end();
		}
		this.cut = false;
	}

	/** @internal */
	_leave(): void {
		for (const f of this.left.keys()) f.dispose();
		this.left.clear();
		if (this.mark) discard(this.mark);
		if (this.shock) discard(this.shock);
		if (this._blast) {
			this._server?.lights.release(this._blast.light);
			this._blast.dispose();
			this._blast = null;
		}
		this.mark = null;
		this.shock = null;
		this.cut = this.clock >= 0;
		this.clock = -1;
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
		copyProps(this, source, ANY_FIRE_EXPLOSION_DEFAULTS);
		this.sounds = source.sounds && [...source.sounds];
		this.fire.copy(source.fire, false);
		this.fire.emitting = false;
		if (recursive) for (const c of source.children) if (c !== source.fire) this.add(c.clone());
		return this;
	}
}
