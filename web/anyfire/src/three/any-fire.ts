import { type Box3, type Object3DEventMap, MathUtils, Matrix4, Object3D, Vector3 } from 'three';
import { CARD, SPARKS, VOLUME } from '../generated/layout.js';
import { ANY_FIRE_DEFAULTS, type AnyFireProps } from '../generated/nodes.js';
import { AnyFireProfile, T_MAX, type ProfileSource } from '../core/profile.js';
import { PROFILES, type ProfileName } from '../generated/profiles.js';
import type { BurnSpots } from '../core/burn-spots.js';
import type { Int3 } from '../core/gpu.js';
import type { SparkRange } from '../core/sparks.js';
import { type Batch, CardPicture, type Slot } from './cards.js';
import { NoiseFlames } from './flames.js';
import { FireLight } from './lights.js';
import { FireSound, fromDb } from './sounds.js';
import { copyProps, type Joined, register, visible } from './registry.js';
import type { AnyFireServer, Quality } from './server.js';
import { Transform } from './transform.js';
import type { VolumeView } from './volume-view.js';

/** A torch gives off about 0.004 units of emission: with this, its light has energy ~1. */
const LIGHT_UNIT = 250;
/** A 2D flame mixes with less air than a 3D one, so it would come out taller: cool it faster. */
const CARD_COOLING = 1.4;
/** The box moves this many seconds of wind downwind, so a leaning flame still fits in it. */
const WIND_ROOM = 0.3;
/** Seconds between two moves of the light of a fire that stays put: with shadows, and seen as a card. */
const SHADOW_STEP = 0.05;
const CARD_STEP = 0.12;
/** About how long a parcel of gas keeps burning (s at size 1). */
const FLAME_LIFE = 0.3;

export const DETAIL_SCALE: Record<Quality, number> = { low: 0.5, medium: 0.75, high: 1, ultra: 1.35 };
const SHAPES = ['none', 'ellipsoid', 'box', 'cylinder', 'ring', 'jet', 'ports', 'blast'] as const;

const clamp = MathUtils.clamp;
const lerp = MathUtils.lerp;
const smoothstep = (x: number) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };
/** Share of the way covered in `dt` seconds at a given rate. */
const settle = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

/** What feeds an AnyFire that belongs to an object on fire (see AnyFireBurnable). */
export interface BurnField {
	texture(): GPUTexture | null;
	/** World → uvw of the field. */
	worldToField(): Transform;
	sparkFrame(out: Transform): Transform;
	sparkExtents(): Vector3;
	sparkStrength(): number;
	nearestFlame(point: Vector3, out: Vector3): Vector3;
	/** The flames without WebGPU, and the frame their positions are in. */
	spots(): BurnSpots | null;
	spotsFrame(out: Transform): Transform;
}

export interface AnyFireEvents extends Object3DEventMap {
	/** The fire was lit (`play()`, or `emitting` turned on). */
	started: object;
	/** The emitter stopped (`stop()`, or the end of the profile's `duration`). Gas may still be there. */
	stopped: object;
	/** Nothing is left: no flame, no smoke. */
	finished: object;
}

const TMP = { a: new Vector3(), b: new Vector3(), c: new Vector3(), d: new Vector3(), e: new Vector3(), size: new Vector3() };
const UP = new Vector3(0, 1, 0);
const FLAT = new Transform();
const relative = new Transform();
const inverse = new Transform();
const local = new Transform();
const params = new Float32Array(VOLUME.floats);
const sparkParams = new Float32Array(SPARKS.floats);
const matrix = new Matrix4();

/** Cells and box of a profile at a size and quality. */
export function cellsFor(p: AnyFireProfile, scale: number, quality: Quality, extra = 1): { cells: Int3; cell: number; size: Vector3 } {
	const box = new Vector3(...p.volumeSize).max(TMP.a.setScalar(0.01)).multiplyScalar(scale);
	const longest = Math.max(box.x, box.y, box.z);
	const n = clamp(p.detail * DETAIL_SCALE[quality] * extra, 16, 320);
	const cell = longest / n;
	// multiples of 8: velocity at half resolution, light at a quarter
	const c = (x: number) => Math.max(Math.ceil(x / cell / 8 - 0.01), 2) * 8;
	const cells: Int3 = [c(box.x), c(box.y), c(box.z)];
	return { cells, cell, size: new Vector3(...cells).multiplyScalar(cell) };
}

// (the properties come from the Godot addon: see generated/nodes.ts)
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export interface AnyFire extends Omit<AnyFireProps, 'profile' | 'emitting'> {}

/**
 * Simulated fire. Add it to the scene and it burns. Move it and the flame trails behind.
 *
 *     scene.add(new AnyFire('torch'));
 *     scene.add(new AnyFire({ profile: 'campfire', size: 1.5, floorEnabled: true }));
 *
 * Two ways of burning, same profile:
 * - `volume`: a real 3D fluid simulation, ray marched. Right from any angle, lights its smoke and
 *   flows around AnyFireCollider nodes. For the fires the player looks at.
 * - `card`: a real 2D fluid simulation on a quad that faces the camera. Dozens of them cost less
 *   than one volume. For torches, candles and everything far away.
 * - `auto`: volume when near, card when far, with a cross-fade (`volumeDistance` and the server's
 *   `maxVolumes` decide).
 *
 * It burns in the scene of an AnyFireServer, which has to be updated once per frame.
 */
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export class AnyFire extends Object3D<AnyFireEvents> implements Joined {
	readonly isAnyFire = true;

	/** @internal */
	_server: AnyFireServer | null = null;
	/** @internal Set by the server for AUTO fires. */
	_wantsVolume = false;
	/** @internal Set by the server (see maxShadows). */
	_castsShadow = false;
	/** @internal The object that feeds this fire. */
	_field: BurnField | null = null;
	/** @internal */
	_view: VolumeView | null = null;
	/** @internal */
	readonly _lights: FireLight[] = [];
	/** @internal Corner and axes of the box, last step. */
	readonly _frame = new Transform();
	/** @internal */
	_frameReady = false;
	/** @internal */
	readonly _boxSize = new Vector3(1, 1, 1);

	private _profile: AnyFireProfile;
	private _profileSeen = -1;
	private _emitting = true;
	private _dirty = true;
	private _fitted = 0;
	private _fittedFor = '';
	private _fittedAt: Quality | null = null;
	private _age = 0;
	private _strength = 0;
	private _done = false;
	private _quiet = 0;
	private _seed = Math.random();

	// volume
	private _volumeAlpha = 0;
	private _volumeAge = 0;
	private _cells: Int3 = [0, 0, 0];
	/** What it would have with all the room it wants, and the share of the detail that it got. */
	private _wanted: Int3 = [0, 0, 0];
	private _share = 1;
	private _cell = 0.02;
	private _fullCell = 0.02;
	private readonly _fullSize = new Vector3(1, 1, 1);
	private _beforeCell = 0.02;
	private _boxClock = 0;
	private readonly _lag = new Vector3();
	private _owed = 0;

	// card
	/** @internal Its slot (see Cards). -1: none. */
	_card = -1;
	private _cardAlpha = 0;
	private _cardAge = 0;
	/** How much of the flame of others is its own: it went out, and there was no room for a copy (see Cards.part). */
	private _cardShare = 1;
	/** -1: its picture is turned over. */
	private _flip = 1;
	private _cardWalk: [number, number] = [0, 0];
	private _cardSoft: [number, number] = [0, 0];
	private _cardAt: [number, number] = [0, 0];
	private _cardReady = false;
	private readonly _picture = new CardPicture();
	private _batch: Batch | null = null;

	/** Stands in for both without WebGPU. */
	private _flames: NoiseFlames | null = null;

	// sound
	/** @internal */
	readonly _sound = new FireSound();
	private _loudness = 0;
	private _meanEmission = 0;
	private readonly _voicePitch = 0.97 + Math.random() * 0.06;

	// sparks
	private _sparks: SparkRange | null = null;
	private _sparkSize = 0;
	private _sparkColors: { key: string; data: Float32Array } | null = null;

	// parts
	private readonly _targets: { at: Vector3; energy: number }[] = [];
	private _lightWait = Math.random() * SHADOW_STEP;
	private readonly _turnNumber = Math.floor(Math.random() * 3);
	private _rested = 0;
	private _shadowLight = 0;
	private readonly _place = new Transform();
	private readonly _lastPos = new Vector3();
	private readonly _velocity = new Vector3();
	private readonly _drift = new Vector3();
	private _hasLast = false;
	private _emission = 0;
	private _brightest = 0;
	private _soot = 0;
	private _jet = 0;
	private _free = 0;

	constructor(options: ProfileName | AnyFireProfile | Partial<AnyFireProps> = {}) {
		super();
		const o: Partial<AnyFireProps> = typeof options === 'string' || options instanceof AnyFireProfile ? { profile: options } : options;
		const { profile, emitting, ...rest } = { ...structuredCloneProps(ANY_FIRE_DEFAULTS), ...o };
		Object.assign(this, rest);
		this._emitting = emitting;
		this._profile = AnyFireProfile.from((profile as ProfileSource | null) ?? 'campfire');
		this.name = 'AnyFire';
		register(this);
	}

	// ---- what games use --------------------------------------------------------------------------

	/** Which kind of fire this is: a profile, the name of a built-in one, or its fields. */
	get profile(): AnyFireProfile { return this._profile; }
	set profile(v: ProfileSource) {
		this._profile = AnyFireProfile.from(v);
		this._dirty = true;
	}

	/** Lit or not. Turning it off lets the flame die out by itself. */
	get emitting(): boolean { return this._emitting; }
	set emitting(v: boolean) {
		if (v === this._emitting) return;
		this._emitting = v;
		if (v) {
			this._age = 0;
			this._done = false;
		}
		if (this._server) this.dispatchEvent({ type: v ? 'started' : 'stopped' });
	}

	/** Lights the fire again from the start: explosions, bursts, re-lighting a torch. */
	play(): void {
		this._age = 0;
		this._quiet = 0;
		this._done = false;
		if (this._emitting) this.dispatchEvent({ type: 'started' });
		else this.emitting = true;
	}

	/** Stops feeding it. The flame and the smoke die out on their own; see the `finished` event. */
	stop(): void {
		this.emitting = false;
	}

	/** Puts it out at once, smoke included. */
	extinguish(): void {
		this.emitting = false;
		this._strength = 0;
		this._releaseVolume();
		this._releaseCard();
		this._finish();
	}

	/** Throws the simulation away and starts over (also applies a new quality). */
	restart(): void {
		this._releaseVolume();
		this._releaseCard();
		this._dirty = true;
		this.play();
	}

	isBurning(): boolean {
		return this._emitting || this._emission > 1e-6;
	}

	/** Total light given off right now (arbitrary unit, the same for every fire). */
	emission(): number {
		return this._emission;
	}

	/** Distance at which a character starts to feel the heat, from the size of the flame (m). */
	heatRadius(): number {
		return Math.sqrt(Math.max(this._emission, 0)) * 1.6;
	}

	/** Middle of the flame (world space). */
	heatCentre(out = new Vector3()): Vector3 {
		return this._targets.length ? out.copy(this._targets[0]!.at) : out.setFromMatrixPosition(this.matrixWorld);
	}

	/** Where the end of the jet is (world space); the same as heatCentre() for other flames. */
	heatEnd(out = new Vector3()): Vector3 {
		if (this._profile.shape !== 'jet') return this.heatCentre(out);
		return out.copy(this._place.o).addScaledVector(this._place.z, -this._jet);
	}

	/** Where the flame starts (world space): the node, or the middle of what burns of an object. */
	rootOfFlame(out = new Vector3()): Vector3 {
		return this._field ? out.copy(this._field.sparkFrame(local).o) : out.setFromMatrixPosition(this.matrixWorld);
	}

	/** The same, at the point of a wide emitter (a carpet of fire, a burning fence) closest to `point`. */
	nearestFlame(point: Vector3, out = new Vector3()): Vector3 {
		if (this._field) return this._field.nearestFlame(point, out);
		const p = this._profile;
		if (p.shape === 'none' || p.shape === 'jet') return this.rootOfFlame(out);
		const [x, y, z] = p.emitterSize;
		const e = p.shape === 'box' ? TMP.a.set(x, y, z) : TMP.a.set(x, 0, p.shape === 'ellipsoid' ? z : x);
		// (a flame is about as wide as a small emitter already)
		e.multiplyScalar(this.size).subScalar(this.heatRadius() * 0.5).max(TMP.b.setScalar(0));
		return out.copy(point).applyMatrix4(matrix.copy(this.matrixWorld).invert()).clamp(TMP.b.copy(e).negate(), e).applyMatrix4(this.matrixWorld);
	}

	/** @internal The box of gas around it, in the world (null: it is not burning in 3D). */
	_gasBox(out: Box3): Box3 | null {
		if (!this._view || !this._frameReady) return null;
		local.copy(this._frame).stretch(this._boxSize);
		out.min.set(0, 0, 0);
		out.max.set(1, 1, 1);
		return out.applyMatrix4(local.toMatrix(matrix));
	}

	/** Something hot is there right now (more than the last glow of a dying fire). */
	isHot(): boolean {
		return this._emission > this._brightest * 0.04 && this._emission > 1e-7;
	}

	/** `size` times the scale of the node. */
	worldSize(): number {
		const e = this.matrixWorld.elements;
		return this.size * Math.hypot(e[0]!, e[1]!, e[2]!);
	}

	/** Distance to the camera (m). */
	viewDistance(): number {
		return this._server ? this._server.eye.distanceTo(TMP.d.setFromMatrixPosition(this.matrixWorld)) : 0;
	}

	/** "volume", "card", "volume+card" while cross-fading, or "asleep". */
	representation(): 'volume' | 'card' | 'volume+card' | 'asleep' {
		if (this._view) return this._card >= 0 ? 'volume+card' : 'volume';
		return this._card >= 0 ? 'card' : 'asleep';
	}

	// ---- for the server ----------------------------------------------------------------------------

	/** @internal */
	_enter(server: AnyFireServer): void {
		this._server = server;
		server._join(this);
		this._hasLast = false;
		this._frameReady = false;
		this._cardReady = false;
		this._dirty = true;
	}

	/** @internal */
	_leave(): void {
		this._vanish();
		this._flames?.dispose();
		this._flames = null;
		this._server?._part(this);
		this._server = null;
	}

	/** Out of the scene, hidden, or scaled down to nothing: it is not seen, heard or felt. */
	private _vanish(): void {
		this._releaseVolume();
		this._releaseCard();
		if (this._server) this._dropSparks(this._server);
		this._hide();
		this._emission = 0;
	}

	/** @internal The same flame would do for both. `moving`: even if they are on the move. */
	_burnsLike(o: AnyFire, moving = false): boolean {
		return o === this || (this._profile === o._profile && this._emitting === o._emitting && this.intensity === o.intensity && this.smokeEnabled === o.smokeEnabled && this.windScale === o.windScale
			&& this.seed === o.seed && Math.abs(this.worldSize() - o.worldSize()) < 0.01 * o.worldSize() && (moving || (this._still && o._still)));
	}

	private get _still(): boolean {
		return this._velocity.lengthSq() < 1e-6;
	}

	/** A card that burns steadily far away, in its place, is looked after one frame in three. */
	private _mayRest(server: AnyFireServer): boolean {
		return (server.frames + this._turnNumber) % 3 !== 0 && !this._view && this._card >= 0 && this._emitting && this._age > 1 && !this._dirty && !this._wantsVolume
			&& this._profileSeen === this._profile.version && TMP.a.setFromMatrixPosition(this.matrixWorld).distanceToSquared(this._lastPos) < 1e-10
			&& !server.cards!.isOwner(this._card, this) && this.viewDistance() > this.volumeDistance * this.worldSize() * 1.5;
	}

	/** @internal Called once per frame with the number of fixed steps to simulate. */
	_advance(server: AnyFireServer, steps: number, dt: number, delta: number): void {
		// (whoever heard that another fire went out may have taken this one away)
		if (this._server !== server) return;
		this.updateWorldMatrix(true, false);
		if (this._mayRest(server)) {
			this._rested += delta;
			this._age += steps * dt;
			if (steps > 0) this._stepSparks(server, steps * dt);
			return;
		}
		delta += this._rested;
		this._rested = 0;
		if (this.seed !== 0) this._seed = MathUtils.euclideanModulo(this.seed * 0.6180339887, 1);

		// it may grow or shrink with what carries it, down to nothing (an object that pops up)
		const s = this.worldSize();
		if (s <= 0 || this.matrixWorld.determinant() === 0) {
			this._vanish();
			this._hasLast = false;
			return;
		}
		const p = this._profile;
		const fit = `${this.detailScale}|${this.lightEnabled}`;
		// (what burns in 3D keeps its cells when the quality changes: see AnyFireServer.quality)
		if (this._dirty || Math.abs(s - this._fitted) > this._fitted * 0.03 || this._profileSeen !== p.version || this._fittedFor !== fit || (this._fittedAt !== server.quality && !this._view)) {
			this._dirty = false;
			this._profileSeen = p.version;
			this._fittedFor = fit;
			this._fittedAt = server.quality;
			this._refresh(server);
		}
		this._place.rotationOf(this.matrixWorld);

		// ---- envelope of the emitter
		const k = 1 / Math.sqrt(s);             // small fires are quick, big ones slow
		if (this._emitting) {
			this._age += steps * dt;
			const up = p.attack <= 0 ? 1 : clamp((this._age * k) / p.attack, 0, 1);
			this._strength = up * this.intensity;
			if (p.duration > 0 && this._age * k >= p.duration) {
				this.emitting = false;
				if (this._server !== server) return;
			}
		} else this._strength = p.release <= 0 ? 0 : Math.max(0, this._strength - (steps * dt * k) / p.release);

		// ---- movement of the node
		const pos = this._place.o;
		if (!this._hasLast || pos.distanceTo(this._lastPos) > Math.max(p.volumeSize[0], p.volumeSize[2]) * s * 0.9) {
			this._lastPos.copy(pos);       // first frame, or a teleport: no trail across the map
			this._velocity.set(0, 0, 0);
			this._hasLast = true;
			this._frameReady = false;
			this._cardReady = false;
		}
		if (steps > 0) this._velocity.subVectors(pos, this._lastPos).divideScalar(steps * dt);
		const past = this._wind(server, TMP.a).sub(this._velocity);
		this._drift.lerp(past, settle(past.lengthSq() > this._drift.lengthSq() ? 30 : 6, delta));

		if (!this._emitting && this._strength <= 0 && this._age <= 0) this._done = true;      // not lit yet: nothing to simulate, and no end to announce
		const over = !this._emitting && this._strength <= 0;
		if (!visible(this)) {
			this._vanish();
			this._lastPos.copy(pos);
			if (over) this._finish();
			return;
		}
		if (this._done && over) {
			// (its last sparks are still in the air)
			if (this._sparks && steps > 0) this._stepSparks(server, steps * dt);
			this._lastPos.copy(pos);
			return;
		}

		if (server.fallback) {
			this._showFlames(server, steps * dt, delta);
			if (steps > 0) this._lastPos.copy(pos);
			return;
		}

		// ---- which representation
		let awake = true;
		if (p.duration <= 0 && !this._field) awake = this.viewDistance() < this.sleepDistance && (this._age < 0.5 || this._onScreen(server));
		const hasCard = p.cardHeight > 0 && !this._field;
		const volume = this.mode === 'card' && hasCard ? false : this._wantsVolume || this.mode === 'volume' || !hasCard;
		if (awake) {
			this._crossFade(server, volume, delta);
			if (this._view && steps > 0) this._stepVolume(server, steps, dt);
			if (this._card >= 0) this._stepCard(server, steps, dt);
		}
		this._draw(server, awake);
		this._updateParts(delta);
		this._updateSound(delta);
		if (steps > 0) this._stepSparks(server, steps * dt);
		if (steps > 0) this._lastPos.copy(pos);

		// ---- is it over?
		if (!this._emitting && this._strength <= 0) {
			const out = this._cardShare <= 0 || (this._emission < 1e-6 * s ** 3 + 1e-9 && this._soot < 2e-4 * s ** 3);
			this._quiet = out || !awake ? this._quiet + delta : 0;
			// asleep its gas stands still and would never be gone: a few seconds, and nobody will miss it
			if (this._quiet > (out ? 0.4 : 3)) {
				this._releaseVolume();
				this._releaseCard();
				this._finish();
			}
		}
	}

	/** No WebGPU here: flames drawn from noise instead of simulated. */
	private _showFlames(server: AnyFireServer, dt: number, delta: number): void {
		const flames = this._flames ??= new NoiseFlames(server.root);
		if (this._profile.shape === 'jet') this._reachJet(server, dt);
		const alive = flames.follow(this, server, { age: this._age, strength: this._strength, jet: this._jet, past: this._drift, delta, seed: this._seed, place: this._place });
		this._emission = flames.emission;
		const t = this._target(0);
		t.at.copy(flames.centre);
		t.energy = this._emission;
		this._targets.length = 1;
		this._updateParts(delta);
		this._updateSound(delta);
		if (dt > 0) this._stepSparks(server, dt);
		if (!alive) this._finish();
	}

	private _finish(): void {
		if (this._done) return;
		this._done = true;
		this._emission = 0;
		this._soot = 0;
		this._hide();
		this.dispatchEvent({ type: 'finished' });
		if (this.freeWhenFinished) this.removeFromParent();
	}

	private _crossFade(server: AnyFireServer, volume: boolean, delta: number): void {
		if (volume) {
			if (!this._view) {
				// (an explosion cannot wait)
				this._view = server._acquire(this._cells, this._profile.duration > 0);
				if (!this._view) {
					// by then there may be less room: it measures again
					this._dirty = true;
					return;
				}
				this._dress(server);
				this._volumeAge = 0;
				this._volumeAlpha = this._card < 0 ? 1 : 0;
				this._frameReady = false;
				this._boxClock = 0;
			}
		} else if (this._card < 0) {
			this._card = server.cards!.acquire(this, this.shareCards && this._profile.duration <= 0 && this._still);
			this._cardAge = 0;
			this._cardAlpha = this._view ? 0 : 1;
			this._cardReady = false;
			// those that share a flame alternate its side
			this._flip = this._card >= 0 && server.cards!.slot(this._card).users.length % 2 === 0 ? -1 : 1;
		}
		if (this._view) this._volumeAge += delta;
		if (this._card >= 0) this._cardAge += delta;
		if (this._view && this._card >= 0) {
			// the newcomer warms up unseen before the other one fades out; smoke alone takes longer to rise
			const warm = (volume ? this._volumeAge : this._cardAge) > (this._profile.fuel > 0 ? 0.7 : 5) * Math.max(Math.sqrt(this.worldSize()), 1);
			if (warm) {
				const d = delta / 0.45;
				this._volumeAlpha = clamp(this._volumeAlpha + (volume ? d : -d), 0, 1);
				this._cardAlpha = clamp(this._cardAlpha + (volume ? -d : d), 0, 1);
				if (volume && this._cardAlpha <= 0) this._releaseCard();
				else if (!volume && this._volumeAlpha <= 0) this._releaseVolume();
			}
		} else this._volumeAlpha = this._cardAlpha = 1;
	}

	private _releaseVolume(): void {
		if (this._view) this._server?._release(this._view);
		this._view = null;
	}

	private _releaseCard(): void {
		if (this._card >= 0) this._server?.cards?.release(this._card, this);
		this._card = -1;
		this._cardShare = 1;
		this._batch?.pictures.delete(this._picture);
		this._batch = null;
	}

	// ---- 3D -------------------------------------------------------------------------------------------

	private _stepVolume(server: AnyFireServer, steps: number, dt: number): void {
		const p = this._profile;
		// only smoke left: half the steps, twice as long
		if (!this._emitting && this._strength <= 0 && !this._field && this._volumeAge > 1 && this._emission < this._brightest * 0.01) {
			this._owed += steps;
			if (this._owed < 2) return;
			dt *= this._owed;
			steps = 1;
			this._owed = 0;
		}
		this._brightest = Math.max(this._brightest, this._emission);
		if (p.shape === 'jet') this._reachJet(server, steps * dt);
		const s = this.worldSize();
		// (a stream that hits something splashes there)
		if (this._strength > 0) this._free = p.shape === 'jet' ? clamp((this._jet / (p.jetLength * s)) * 4 - 3, 0, 1) : 1;
		const turn = p.turnsWithNode;
		const pos = this._place.o;
		const basis = turn ? this._place : FLAT;
		const blow = this._wind(server, new Vector3());
		const at = new Vector3();
		const before = new Vector3();
		const want = new Vector3();
		const now = new Transform();
		const view = this._view!;
		for (let i = 0; i < steps; i++) {
			const a = (i + 1) / steps;
			at.lerpVectors(this._lastPos, pos, a);
			before.lerpVectors(this._lastPos, pos, i / steps);
			this._boxClock += dt;
			const share = p.boxShare(this._boxClock * this._k());
			const opening = share < 1 || this._cell < this._fullCell;
			this._cell = this._fullCell * share;
			const size = this._boxSize.copy(this._fullSize).multiplyScalar(share);
			// the box hangs back, to keep the trail of a moving fire inside, and makes room downwind
			want.set(0, 0, 0);
			if (!turn) {
				want.copy(this._velocity).multiplyScalar(-0.12).addScaledVector(blow, WIND_ROOM).clamp(TMP.a.copy(size).multiplyScalar(-0.32), TMP.b.copy(size).multiplyScalar(0.32));
				if (this.floorEnabled) want.y = 0;
			}
			this._lag.lerp(want, settle(6, dt));
			now.x.copy(basis.x);
			now.y.copy(basis.y);
			now.z.copy(basis.z);
			const corner = now.o;
			now.turn(TMP.a.set(...p.volumeAnchor).multiply(size), corner).negate().add(at).add(this._lag);
			corner.y -= this.roomBelow * share;
			// the floor of the box is the floor of the scene
			if (this.floorEnabled && !turn) corner.y = Math.max(corner.y, pos.y + this.floorOffset);
			if (!opening && (!this._frameReady || now.sameTurn(this._frame))) {
				// whole velocity cells: moving the box then costs no blur at all
				const q = this._cell * 2;
				now.back(corner, TMP.a).divideScalar(q).round().multiplyScalar(q);
				now.turn(TMP.a, corner);
				if (this.floorEnabled && !turn) corner.y = Math.max(corner.y, pos.y + this.floorOffset - q * 0.5);
			}
			if (!this._frameReady) {
				this._frame.copy(now);
				this._frameReady = true;
				this._beforeCell = this._cell;
				this._lag.copy(want);
			}
			this._pack(server, now, at, before, s, dt, a, this._age - (steps - 1 - i) * dt, blow);
			const last = i === steps - 1;
			const slabs = last ? (this.lightEnabled || !this._emitting ? p.lightCount : 1) : 0;
			const seen = last ? new Transform().copy(now) : now;
			view.volume.step(params, {
				iterations: server.sweeps, last, sun: server.sun.light.lengthSq() > 1e-6, slabs, field: this._field?.texture() ?? null,
				report: (stats) => { if (this._view === view) this._readStats(stats, seen); },
			});
			this._frame.copy(now);
			this._beforeCell = this._cell;
		}
	}

	/** The stream grows at the speed of its droplets, up to its reach or to what it hits. */
	private _reachJet(server: AnyFireServer, dt: number): void {
		const p = this._profile;
		const s = this.worldSize();
		const speed = Math.max(Math.hypot(...p.velocity) * Math.sqrt(s), 0.1);
		let limit = p.jetLength * s;
		const from = this._place.o;
		const dir = new Vector3().copy(this._place.z).negate();
		const fall = (p.jetFall * 0.5) / (speed * speed);
		const near = this.useColliders ? server.collidersNear(TMP.c.copy(from).addScaledVector(dir, limit * 0.5), limit * 0.5) : [];
		// along the arc, in a few straight pieces
		const a = new Vector3().copy(from);
		const b = new Vector3();
		let walked = 0;
		const pieces = 6;
		for (let i = 0; i < pieces; i++) {
			const d = (limit * (i + 1)) / pieces;
			b.copy(from).addScaledVector(dir, d);
			b.y -= fall * d * d;
			let stop = Infinity;
			if (this.jetMask !== 0) stop = server.physics.raycast(a, b, this.jetMask)?.distance ?? Infinity;
			for (const c of near) stop = Math.min(stop, c.rayDistance(a, b));
			if (stop < Infinity) {
				limit = Math.min(limit, walked + stop + this._cell * 2);
				break;
			}
			walked = d;
			a.copy(b);
		}
		this._jet = this._strength > 0 ? Math.min(this._jet + speed * dt, limit) : 0;
	}

	/** Fills `params` as the Params block of vol_common.glslinc. */
	private _pack(server: AnyFireServer, now: Transform, at: Vector3, before: Vector3, s: number, dt: number, when: number, lit: number, blow: Vector3): void {
		const p = this._profile;
		const V = VOLUME;
		const d = params;
		const size = this._boxSize;
		const k = 1 / Math.sqrt(s);
		const v = new Vector3();
		const put = (i: number, x: number, y: number, z: number, w: number) => { d[i] = x; d[i + 1] = y; d[i + 2] = z; d[i + 3] = w; };
		d.fill(0);
		const cell = this._cell;
		put(V.size, size.x, size.y, size.z, cell);
		put(V.time, dt, server.time + when * dt, this._seed, this._beforeCell / cell);
		relative.multiply(inverse.invert(this._frame), now).rows(d, V.prevX);
		now.back(UP, v);
		let ground = this.floorEnabled ? this._place.o.y + this.floorOffset - now.o.y : -1000;
		if (ground < cell * -4) ground = -1000;      // too far down to matter: the bottom of the box stays open
		put(V.up, v.x, v.y, v.z, ground);
		now.back(blow, v);
		put(V.wind, v.x, v.y, v.z, p.drag * k);
		put(V.motion, p.buoyancy, p.smokeWeight, p.turbulence, p.vorticity * k);
		put(V.motion2, p.sway, p.swaySpeed * k, p.expansion, 0);
		put(V.noise, p.eddySize * s, p.eddySpeed * k, p.fineSwirl, p.border);
		put(V.burn, p.burnRate * k, p.heat, p.cooling * k, p.radiation * k);
		put(V.smoke, this.smokeEnabled ? p.smokeYield : 0, p.smokeFade * k, T_MAX, this.smokeEnabled ? p.dirtySmoke : 0);
		const thrown = this._place.turn(TMP.a.set(...p.velocity), new Vector3()).divideScalar(k);
		const e = now.back(TMP.b.subVectors(at, now.o), new Vector3());
		// the emitter fills the path it travelled, or the distance its jet covers in one step
		const sweep = now.back(TMP.b.subVectors(before, at), new Vector3());
		if (p.turnsWithNode && p.push > 0.5 && p.shape !== 'jet' && thrown.length() * dt > sweep.length()) now.back(TMP.b.copy(thrown).multiplyScalar(dt), sweep);
		const es = TMP.c.set(...p.emitterSize).multiplyScalar(s);
		let swell = 0;
		let lumps = p.noiseScale * s;
		let soft = p.softness * s;
		if (p.shape === 'blast') {
			const [ball, rate] = p.swell(lit * k);
			es.multiplyScalar(ball);
			swell = this._emitting ? rate * k : 0;
			// it moves as a whole while it swells
			e.add(now.back(TMP.b.copy(thrown).multiplyScalar(Math.min(lit, p.duration / k)), v));
			// (these two are relative to the ball)
			lumps = p.noiseScale / Math.max(p.emitterSize[0], 0.001);
			soft = p.softness / Math.max(p.emitterSize[0], 0.001);
		}
		put(V.emShape, SHAPES.indexOf(p.shape), es.x, es.y, es.z);
		put(V.emPos, e.x, e.y, e.z, p.shape !== 'none' ? this._strength : 0);
		// rows: box axes → axes of the node
		const er = local;
		this._place.back(now.x, er.x);
		this._place.back(now.y, er.y);
		this._place.back(now.z, er.z);
		er.o.set(p.coreHeat, 0, 0);
		er.rows(d, V.emX);
		now.back(TMP.b.copy(thrown).addScaledVector(this._velocity, p.inheritVelocity), v);
		put(V.emVel, v.x, v.y, v.z, p.push);
		put(V.emGas, p.fuel, p.temperature, p.soot, p.radialVelocity / k);
		put(V.emNoise, p.noiseAmount, lumps, p.noiseSpeed / k, soft);
		put(V.emSweep, sweep.x, sweep.y, sweep.z, swell);
		put(V.emJet, this._jet, p.jetOpening, (p.jetFall * 0.5) / Math.max(thrown.lengthSq(), 0.01), p.ports);
		if (this._field) {
			relative.multiply(this._field.worldToField(), now).rows(d, V.fieldX);
			put(V.field, 1, p.fuel, p.temperature, p.soot);
		} else {
			relative.identity().rows(d, V.fieldX);
		}
		now.back(server.sun.direction, v);
		put(V.sun, v.x, v.y, v.z, (p.smokeDensity / s) * 0.9);
		let count = 0;
		if (this.useColliders) {
			inverse.invert(now);
			for (const c of server.collidersNear(now.point(TMP.b.copy(size).multiplyScalar(0.5), new Vector3()), size.length() * 0.5)) c._pack(inverse, d, V.collider + count++ * 20);
		}
		put(V.misc, count, p.lightCount, size.z > size.x ? 2 : 0, p.smokeDensity / s);
	}

	private _readStats(stats: Float32Array, frame: Transform): void {
		let total = 0;
		let soot = 0;
		for (let k = 0; k < this._profile.lightCount; k++) {
			const e = stats[k * 8]!;
			total += e;
			soot += stats[k * 8 + 4]!;
			const t = this._target(k);
			t.energy = e > 1e-7 ? e : 0;
			if (e > 1e-7) frame.point(TMP.a.set(stats[k * 8 + 1]!, stats[k * 8 + 2]!, stats[k * 8 + 3]!).divideScalar(e), t.at);
			else t.at.copy(this._place.o);
		}
		this._targets.length = this._profile.lightCount;
		this._emission = total;
		this._soot = soot;
	}

	private _target(k: number): { at: Vector3; energy: number } {
		return (this._targets[k] ??= { at: new Vector3(), energy: 0 });
	}

	// ---- 2D -------------------------------------------------------------------------------------------

	private _cardRight(server: AnyFireServer, out: Vector3): Vector3 {
		out.crossVectors(UP, TMP.d.subVectors(server.eye, this._place.o));
		return out.lengthSq() > 1e-6 ? out.normalize() : out.copy(server.right);
	}

	private _stepCard(server: AnyFireServer, steps: number, dt: number): void {
		const cards = server.cards!;
		const slot = cards.slot(this._card);
		if (!cards.isOwner(this._card, this)) cards.uneven ||= !this._burnsLike(slot.users[0]!);
		else if (steps > 0) this._packCard(server, slot, steps, dt);
		const s = this.worldSize();
		const depth = this._profile.cardDepth;
		this._cardShare = this._emitting || !slot.users.some((f) => f._emitting) ? 1 : this._strength / Math.max(this.intensity, 1e-3);
		this._emission = slot.emission * depth * s * 0.5 * this._cardShare;
		this._soot = slot.soot * depth * s;
		const t = this._target(0);
		this._targets.length = 1;
		t.at.copy(this._place.o);
		t.energy = 0;
		if (slot.emission > 1e-7) {
			const [ox, oy] = this._cardOffset(server);
			t.at.addScaledVector(this._cardRight(server, TMP.a), (slot.centre[0] + ox) * this._mirror(server));
			t.at.y += slot.centre[1] + oy;
			t.energy = this._emission;
		}
	}

	/**
	 * Fires that share a card alternate its side, except in the wind: there they all lean the same way,
	 * that of the one that feeds it.
	 */
	private _mirror(server: AnyFireServer): number {
		const slot = server.cards!.slot(this._card);
		if (server.windy) return slot.flip;
		if (slot.users[0] === this) slot.flip = this._flip;
		return this._flip;
	}

	private _cardSize(server: AnyFireServer): [number, number] {
		const h = this._profile.cardHeight * this.worldSize();
		const [w, t] = server.cards!.size;
		return [(h * w) / t, h];
	}

	/** Bottom left corner of the card, relative to the node (card axes, m). */
	private _cardOffset(server: AnyFireServer): [number, number] {
		const [w, h] = this._cardSize(server);
		const { lag } = server.cards!.slot(this._card);
		return [w * -0.5 + lag[0], -h * this._profile.cardAnchor + lag[1]];
	}

	private _wind(server: AnyFireServer, out: Vector3): Vector3 {
		return server.windAt(this._place.o, out).multiplyScalar(this._profile.windInfluence * this.windScale);
	}

	/** Fills the block of a slot as struct Card of card_common.glslinc. */
	private _packCard(server: AnyFireServer, slot: Slot, steps: number, dt: number): void {
		const p = this._profile;
		const s = this.worldSize();
		const k = 1 / Math.sqrt(s);
		const size = this._cardSize(server);
		const cell = size[1] / server.cards!.size[1];
		const right = this._cardRight(server, new Vector3()).multiplyScalar(this._mirror(server));
		const flat = (v: Vector3): [number, number] => [v.dot(right), v.y];
		const moved = flat(TMP.a.subVectors(this._place.o, this._lastPos));
		const speed = flat(this._velocity);
		const wind = flat(this._wind(server, TMP.a));
		const shift: [number, number] = [0, 0];
		// (it may take over the flame of another one: it starts from where that one was)
		const snapped: [number, number] = [...slot.lag];
		if (this._cardReady) {
			// the card hangs back while the fire moves, and moves by whole cells (no blur)
			const soft = settle(6, dt * steps);
			for (const i of [0, 1] as const) {
				const want = clamp(speed[i] * -0.1 + wind[i] * WIND_ROOM, size[i] * -0.3, size[i] * 0.3);
				this._cardWalk[i] += moved[i];
				this._cardSoft[i] = lerp(this._cardSoft[i], want, soft);
				snapped[i] = Math.round((this._cardWalk[i] + this._cardSoft[i]) / cell) * cell;
				shift[i] = (snapped[i] - this._cardAt[i]) / steps;
			}
		} else {
			this._cardReady = true;
			this._cardSoft = [...snapped];
			this._cardWalk = [0, 0];
		}
		this._cardAt = snapped;
		slot.lag = [snapped[0] - this._cardWalk[0], snapped[1] - this._cardWalk[1]];
		const off = this._cardOffset(server);
		const ev = flat(this._place.turn(TMP.a.set(...p.velocity), TMP.b).divideScalar(k).addScaledVector(this._velocity, p.inheritVelocity));
		const [ex, ey, ez] = p.emitterSize;
		// seen from the side: a box, a cylinder and the crown of a burner are a row of flames, a ring is two
		const shape = p.shape === 'ring' ? 2 : p.shape === 'box' || p.shape === 'cylinder' || p.shape === 'ports' ? 1 : 0;
		const half = p.shape === 'cylinder' || p.shape === 'ring' || p.shape === 'ports' ? ex : (ex + ez) * 0.5;
		const d = slot.params ??= new Float32Array(CARD.floats);
		const put = (i: number, x: number, y: number, z: number, w: number) => { d[i] = x; d[i + 1] = y; d[i + 2] = z; d[i + 3] = w; };
		put(CARD.size, size[0], size[1], cell, 1);
		put(CARD.time, dt, server.time, this._seed, this._strength);
		put(CARD.frame, shift[0], shift[1], wind[0], wind[1]);
		put(CARD.motion, p.buoyancy, p.smokeWeight, p.turbulence, p.vorticity * k);
		put(CARD.motion2, p.sway, p.swaySpeed * k, p.expansion, p.drag * k);
		put(CARD.noise, p.eddySize * s, p.eddySpeed * k, p.fineSwirl, p.border);
		put(CARD.burn, p.burnRate * k, p.heat, p.cooling * k * CARD_COOLING, p.radiation * k);
		put(CARD.smoke, this.smokeEnabled ? p.smokeYield : 0, p.smokeFade * k * CARD_COOLING, T_MAX, this.smokeEnabled ? p.dirtySmoke : 0);
		put(CARD.emPos, -off[0], -off[1], half * s, ey * s);
		put(CARD.emVel, ev[0], ev[1], p.push, p.radialVelocity / k);
		put(CARD.emGas, p.fuel, p.temperature, p.soot, p.softness * s);
		put(CARD.emNoise, p.noiseAmount, p.noiseScale * s, p.noiseSpeed / k, shape);
		put(CARD.emSweep, -moved[0] / steps, -moved[1] / steps, 0, 0);
	}

	// ---- drawing ---------------------------------------------------------------------------------------

	private _k(): number {
		return 1 / Math.sqrt(this.worldSize());
	}

	private _refresh(server: AnyFireServer): void {
		const p = this._profile;
		const s = this.worldSize();
		let c = cellsFor(p, s, server.quality, this.detailScale);
		// (what it already has stays its own, however crowded the scene is by now)
		if (!this._view || this._wanted.some((x, i) => x !== c.cells[i])) this._share = server._detailFor(c.cells, this._view);
		this._wanted = c.cells;
		if (this._share < 1) c = cellsFor(p, s, server.quality, this.detailScale * this._share);
		if (this._view && this._cells.some((x, i) => x !== c.cells[i])) this._releaseVolume();
		const share = p.boxShare(this._boxClock * this._k());
		if (this._frameReady) {
			// the gas inside grows with the box: keep it around the emitter, not around the corner
			TMP.a.copy(c.size).multiplyScalar(share).sub(this._boxSize).multiply(TMP.b.set(...p.volumeAnchor));
			this._frame.o.sub(this._frame.turn(TMP.a, TMP.b));
		}
		this._fullCell = c.cell;
		this._fullSize.copy(c.size);
		this._fitted = s;
		this._cells = c.cells;
		this._cell = c.cell * share;
		this._boxSize.copy(c.size).multiplyScalar(share);
		this._beforeCell = this._cell;
		const want = this.lightEnabled && p.lightEnergy > 0 ? p.lightCount : 0;
		while (this._lights.length > want) server.lights.release(this._lights.pop()!);
		while (this._lights.length < want) this._lights.push(new FireLight());
		for (const l of this._lights) {
			l.color.copy(server._color(p.lightColor));
			l.range = p.lightRange * s;
			l.decay = p.lightFalloff;
			l.size = p.lightRadius * s;
		}
		if (this._view) this._dress(server);
	}

	private _dress(server: AnyFireServer): void {
		this._view!.dress(this._profile, this.worldSize(), server.viewSteps, server._linear);
	}

	private _draw(server: AnyFireServer, awake: boolean): void {
		const p = this._profile;
		const s = this.worldSize();
		const view = this._view;
		if (view) {
			const { u, mesh } = view;
			mesh.visible = this._frameReady;
			local.copy(this._frame).stretch(this._boxSize);
			this._frame.point(TMP.a.copy(this._boxSize).multiplyScalar(0.5), local.o);
			local.toMatrix(mesh.matrix);
			mesh.matrixWorldNeedsUpdate = true;
			u.boxSize.value.copy(this._boxSize);
			u.cell.value = this._cell;
			u.nearFade.value = this._boxSize.length() * 0.06;
			u.opacity.value = smoothstep(this._volumeAlpha);
			u.stepScale.value = server.viewStep;
			u.dither.value = (server.frames * 0.618034) % 1;
			const way = this._frame.back(this._drift, TMP.a);
			// a jet arrives there alight as well
			if (p.turnsWithNode) way.addScaledVector(TMP.b.set(...p.velocity), Math.sqrt(s) * this._free);
			this._trail(way, this._boxSize, u.trail.value);
			this._frame.back(server.sun.direction, u.sunDirection.value);
			u.sunLight.value.copy(server.sun.light);
			u.ambient.value.copy(server.ambient);
			u.soften.value = clamp((this._cellPixels(server) - 2) / 2.5, 0, 1);
		}
		if (this._card >= 0) {
			const slot = server.cards!.slot(this._card);
			const batch = server.cards!.batch(p, server._linear);
			if (batch !== this._batch) {
				this._batch?.pictures.delete(this._picture);
				batch?.pictures.add(this._picture);
				this._batch = batch;
			}
			const size = this._cardSize(server);
			const c = this._picture;
			c.visible = awake && slot.params !== null;
			c.at.copy(this._place.o);
			c.slot = this._card;
			c.mirror = this._mirror(server);
			c.opacity = smoothstep(this._cardAlpha) * this._cardShare;
			c.scale = s;
			c.size = size;
			c.offset = this._cardOffset(server);
			c.centre = slot.centre;
			c.glow = (slot.emission / (s * s)) * 12;
			const t = this._trail(TMP.a.set(this._drift.dot(this._cardRight(server, TMP.b)) * c.mirror, this._drift.y, 0), TMP.b.set(size[0], size[1], 1), TMP.c);
			c.trail = [t.x, t.y];
			if (batch) {
				batch.u.sunLight.value.copy(server.sun.light);
				batch.u.ambient.value.copy(server.ambient);
				batch.u.reveal.value = server.showCards ? 1 : 0;
			}
		}
	}

	/** Share of the way to the wall that the gas covers while it still burns, per axis of the box. */
	private _trail(way: Vector3, room: Vector3, out: Vector3): Vector3 {
		return out.copy(way).multiplyScalar(FLAME_LIFE * 2 * Math.sqrt(this.worldSize())).divide(room).clampLength(0, 1);
	}

	private _onScreen(server: AnyFireServer): boolean {
		const reach = Math.max(this._fullSize.length(), this._profile.cardHeight * this.worldSize());
		TMP.a.copy(this._place.o).y += this._fullSize.y * (0.5 - this._profile.volumeAnchor[1]);
		return server._sees(TMP.a, reach * 0.8);
	}

	/** @internal Samples the ray march of this fire would take with steps of one cell, counting empty space. */
	_viewWork(server: AnyFireServer): number {
		if (!this._view || !this._view.mesh.visible || !this._onScreen(server)) return 0;
		const px = this._cellPixels(server);
		const [w, h] = server.pixels;
		const area = Math.min(Math.max(this._cells[0], this._cells[2]) * px, w) * Math.min(this._cells[1] * px, h);
		return area * (this._cells[0] + this._cells[2]) * 0.5;
	}

	/** Size of one gas cell on the screen (pixels). */
	private _cellPixels(server: AnyFireServer): number {
		const d = Math.max(this.viewDistance() - this._boxSize.length() * 0.25, server.near);
		return this._cell * server.pixelsPerMetre(d);
	}

	/** @internal Its lights are the ones that may cast shadows, if anyone's may. */
	get _wantsShadow(): boolean {
		return this.lightEnabled && this.shadowEnabled && this._profile.lightShadow && this.isBurning();
	}

	private _updateParts(delta: number): void {
		const s = this.worldSize();
		const p = this._profile;
		// a shadow map is redrawn whenever its light moves: the light of a fire that stays put moves
		// a few times a second (its brightness still flickers every frame)
		this._lightWait += delta;
		const pace = this._castsShadow ? SHADOW_STEP : this._view ? 0 : CARD_STEP;
		const still = this._place.o.distanceToSquared(this._lastPos) < 1e-10;
		const moves = this._lightWait >= pace || !still;
		// of a fire with several lights only the strongest casts shadows
		this._shadowLight = Math.min(this._shadowLight, Math.max(this._lights.length - 1, 0));
		this._targets.forEach((t, i) => { if (i < this._lights.length && t.energy > (this._targets[this._shadowLight]?.energy ?? 0) * 1.8) this._shadowLight = i; });
		this._lights.forEach((l, i) => {
			let energy = 0;
			l.moved = false;
			l.shadow = this._castsShadow && i === this._shadowLight;
			const t = this._targets[i];
			if (t) {
				energy = (p.lightEnergy * t.energy * LIGHT_UNIT) / s;
				// soft ceiling, shared by the lights of a large fire
				const top = p.lightMax / this._lights.length;
				energy = top * (1 - Math.exp(-energy / top)) * this.lightScale;
				if (l.energy <= 0.001) {
					l.position.copy(t.at);
					l.moved = true;
				} else if (moves) {
					l.position.lerp(t.at, settle(14, this._lightWait)).addScaledVector(TMP.a.subVectors(this._place.o, this._lastPos), 0.6);
					l.moved = true;
				}
			}
			// fast up (a flash is a flash), a little softer down
			l.energy = lerp(l.energy, energy, settle(energy > l.energy ? 60 : 22, delta));
		});
		if (moves) this._lightWait = 0;
	}

	/** The loop follows the flame: it swells and sinks a little with the light the fire gives. */
	private _updateSound(delta: number): void {
		const v = this._sound;
		if (v.source !== this.loopSound) {
			this._server?.sounds.silence(v);
			v.source = this.loopSound;
		}
		if (v.source === null) return;
		const p = this._profile;
		const loud = clamp(this._field ? this._field.sparkStrength() : this._strength, 0, 1);
		this._loudness = lerp(this._loudness, loud, settle(loud > this._loudness ? 9 : 5, delta));
		this._meanEmission = lerp(this._meanEmission, this._emission, settle(0.7, delta));
		if (this._loudness < 0.01 && loud < 0.01) {
			v.volume = 0;
			return;
		}
		const reach = Math.max(...p.volumeSize) * this.worldSize();
		// full level up to about one flame away, gone at some fifteen
		v.near = clamp(0.9 + reach * 0.8, 1, 14);
		v.far = v.near * 15;
		// two equal fires side by side must not play in unison
		v.pitch = this.soundPitch * this._voicePitch;
		v.position.copy(this._place.o);
		const swell = this._meanEmission > 0 ? clamp(this._emission / Math.max(this._meanEmission, 1e-9), 0.4, 2) : 1;
		v.volume = fromDb(this.soundDb + 6 * (Math.sqrt(swell) - 1)) * this._loudness;
	}

	/** What the sparks of this fire have to know (see kernels/sparks.glsl). */
	private _stepSparks(server: AnyFireServer, dt: number): void {
		const p = this._profile;
		const pool = server.sparks!;
		const on = this._field ? this._field.sparkStrength() : this._strength;
		const fed = this.sparksEnabled && p.sparks > 0 && on > 0.02;
		const amount = Math.max(1, Math.floor(p.sparks * p.sparkLife));
		if (this._sparks && (this._sparkSize !== amount || !this.sparksEnabled)) this._dropSparks(server);
		if (!this._sparks) {
			if (!fed) return;
			this._sparks = pool.take(amount);
			this._sparkSize = amount;
			if (!this._sparks) return;
		}
		const r = this._sparks;
		// the last ones are still in the air for a while
		r.idle = fed ? 0 : r.idle + dt;
		if (r.idle > p.sparkLife * 1.05) {
			this._dropSparks(server);
			return;
		}
		const S = SPARKS;
		const d = sparkParams;
		const put = (i: number, x: number, y: number, z: number, w: number) => { d[i] = x; d[i + 1] = y; d[i + 2] = z; d[i + 3] = w; };
		const s = this.worldSize();
		const k = 1 / Math.sqrt(s);
		const blast = p.shape === 'blast';
		const was = r.phase;
		r.phase += dt / p.sparkLife;
		if (r.phase >= 1) {
			r.phase %= 1;
			r.cycle = (r.cycle + 1) % 65536;
		}
		const frame = local;
		const extents = TMP.a.set(...p.emitterSize).multiplyScalar(s);
		if (this._field) {
			this._field.sparkFrame(frame);
			extents.copy(this._field.sparkExtents());
		} else {
			frame.copy(this._place);
			if (blast) {
				// they come out of the ball as it swells, not from where it has yet to get
				frame.o.add(this._place.turn(TMP.b.set(...p.velocity), TMP.c).multiplyScalar(Math.min(this._age, p.duration / k) / k));
				extents.multiplyScalar(p.swell(this._age * k)[0]);
			}
		}
		const carry = this._view && this._frameReady ? 1 : 0;
		put(S.clock, dt, server.time, was, r.phase);
		put(S.range, r.count, r.first, r.cycle, 0);
		put(S.birth, fed ? clamp(on, 0, 1) : 0, blast ? 1 : 0, blast && this.floorEnabled ? this._place.o.y + this.floorOffset : -1e6, p.sparkLife);
		put(S.motion, p.sparkSpeed / k, p.sparkGravity, ((blast ? p.emitterSize[0] / Math.max(p.duration, 0.05) : p.radialVelocity) / k) * 0.5, p.eddySize * s);
		put(S.extents, extents.x, extents.y, extents.z, carry);
		const burst = TMP.b.set(0, 0, 0);
		if (p.turnsWithNode) frame.turn(TMP.c.set(...p.velocity).multiplyScalar(0.8 / k), burst);
		put(S.burst, burst.x, burst.y, burst.z, p.sparkSize * s);
		const wind = server.windAt(this._place.o, TMP.b);
		put(S.wind, wind.x, wind.y, wind.z, p.duration > 0 && p.duration < 0.5 ? 0.9 : 0);
		frame.rows(d, S.frameX);
		if (carry) {
			relative.copy(this._frame).stretch(this._boxSize);
			inverse.invert(relative).rows(d, S.boxX);
			this._frame.rows(d, S.turnX);
		}
		const key = `${p.lutKey}|${p.sparkGlow}`;
		if (this._sparkColors?.key !== key) {
			const data = new Float32Array(32);
			for (let i = 0; i < 8; i++) data.set(p.ramp(lerp(0.35, 1.15, i / 7)).map((c) => c * p.sparkGlow), i * 4);
			this._sparkColors = { key, data };
		}
		d.set(this._sparkColors.data, S.colors);
		pool.run(r, d, carry ? this._view!.volume.velocity : null);
	}

	private _dropSparks(server: AnyFireServer): void {
		if (this._sparks) server.sparks?.give(this._sparks);
		this._sparks = null;
	}

	private _hide(): void {
		for (const l of this._lights) {
			l.energy = 0;
			this._server?.lights.release(l);
		}
		this._picture.visible = false;
		this._flames?.hide();
		this._loudness = 0;
		this._sound.volume = 0;
		this._server?.sounds.silence(this._sound);
	}

	/** Lets go of everything it uses. Removing it from the scene is enough for that. */
	override dispose(): void {
		this.removeFromParent();
		if (this._server) this._leave();
	}

	override copy(source: this, recursive?: boolean): this {
		super.copy(source, recursive);
		copyProps(this, source, ANY_FIRE_DEFAULTS);
		return this;
	}
}

/** The names of the built-in profiles. */
export const profileNames = Object.keys(PROFILES) as ProfileName[];

function structuredCloneProps<T extends object>(o: T): T {
	return { ...o };
}
