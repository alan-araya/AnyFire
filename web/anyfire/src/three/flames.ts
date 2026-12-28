// What a fire shows where there is no WebGPU: a few quads that face the camera, with a flame drawn
// from noise in each (anyfire_noise_flame.gdshaderinc of the Godot addon), or a ball of puffs for a
// blast. Nothing is simulated, so it has no smoke of its own and flows around nothing; the profile,
// the light, the sparks and the sound are the same. It mirrors AnyFireFallback of the addon.
import { BufferGeometry, DoubleSide, Float32BufferAttribute, Mesh, MeshBasicNodeMaterial, type Object3D, Sphere, type Texture, Vector2, Vector3 } from 'three/webgpu';
import { attribute, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, cameraWorldMatrix, modelWorldMatrix, positionGeometry, texture, varying, vec2, vec4 } from 'three/tsl';
import type { BurnSpots } from '../core/burn-spots.js';
import { AnyFireProfile, T_MAX } from '../core/profile.js';
import type { AnyFire } from './any-fire.js';
import { BALL_LIFE, Blast, MAX_LUMPS } from './blast.js';
import { discard } from './registry.js';
import type { AnyFireServer } from './server.js';
import { Transform } from './transform.js';
import { draw, type Node, perObject, perObjectTexture, rampTexture } from './tsl.js';

/** Half width of the emitter that the ball of puffs was made for (that of the profile `explosion`). */
const BALL_EMITTER = 2.1;
const NO_BLAST = { sparks: 0, dirt: 0, pieces: 0, chunks: 0, dust: 0, spray: 0, flash: 0 };

const looks = () => ({
	tMax: { value: T_MAX }, brightness: { value: 2.2 }, holdHue: { value: 0.18 }, smokeColor: { value: new Vector3(0.02, 0.02, 0.02) }, ambient: { value: new Vector3(0.3, 0.3, 0.3) },
	peak: { value: 1.15 }, smoky: { value: 0 }, reaction: { value: new Vector3() }, gas: { value: 0 }, size: { value: new Vector2(0.4, 1) }, below: { value: 0.04 }, foot: { value: 0.5 },
	head: { value: 0.16 }, opening: { value: 0 }, pace: { value: 1 }, strength: { value: 1 }, clock: { value: 0 }, axis: { value: new Vector3(0, 1, 0) }, uneven: { value: 0 }, varied: { value: 0 },
});
const views = new WeakMap<Object3D, NoiseFlames>();

let shared: MeshBasicNodeMaterial | null = null;
/** One for all of them: a fire that is lit in the middle of a game has nothing to compile. */
function material(): MeshBasicNodeMaterial {
	if (shared) return shared;
	const first = looks();
	const u: Record<string, Node> = {};
	for (const k of Object.keys(first) as (keyof typeof first)[]) u[k] = perObject(first[k].value, (o) => views.get(o)?.u[k].value);
	const uneven = u['uneven'].greaterThan(0.5);
	// where the flame stands, and its luck
	const spot: Node = attribute('spot', 'vec4');
	const p: Node = positionGeometry.xy;
	const at = (modelWorldMatrix as Node).mul(vec4(spot.xyz, 1)).xyz;
	const world = draw('noiseFlameCorner', { ...u, uneven, p, at, dice: spot.w, share: attribute('power', 'float'), camera: cameraPosition, cameraRight: (cameraWorldMatrix as Node).element(0).xyz });
	const m = shared = new MeshBasicNodeMaterial({ side: DoubleSide, transparent: true, depthWrite: false, fog: false });
	m.name = 'AnyFire flames';
	m.vertexNode = (cameraProjectionMatrix as Node).mul((cameraViewMatrix as Node).mul(vec4(world, 1)));
	const flame = draw('noiseFlame', {
		...u, p: varying(vec2(p)), dice: varying(spot.w), ramp: perObjectTexture(texture(rampTexture(AnyFireProfile.from('campfire'))), (o) => views.get(o)?.ramp),
	}).toVar();
	m.colorNode = flame.rgb;
	m.opacityNode = flame.a;
	return m;
}

/** One quad per flame. */
function quads(at: readonly Vector3[]): BufferGeometry {
	const n = at.length;
	const corner = new Float32Array(n * 12);
	const spot = new Float32Array(n * 16);
	const index: number[] = [];
	at.forEach((a, i) => {
		const luck = (i * 0.618034 + 0.13) % 1;
		corner.set([-1, 1, 0, 1, 1, 0, 1, 0, 0, -1, 0, 0], i * 12);
		for (let c = 0; c < 4; c++) spot.set([a.x, a.y, a.z, luck], i * 16 + c * 4);
		index.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
	});
	const g = new BufferGeometry();
	g.setAttribute('position', new Float32BufferAttribute(corner, 3));
	g.setAttribute('spot', new Float32BufferAttribute(spot, 4));
	g.setAttribute('power', new Float32BufferAttribute(new Float32Array(n * 4).fill(1), 1));
	g.setIndex(index);
	return g;
}

/** What a fire knows about itself this frame. */
export interface FireNow {
	age: number;
	strength: number;
	/** How far its jet reaches (m). */
	jet: number;
	/** The air that goes past it (m/s). */
	past: Vector3;
	delta: number;
	seed: number;
	/** Where it is, without its scale. */
	place: Transform;
}

const frame = new Transform();
const v = new Vector3();

export class NoiseFlames {
	/** Light given off and where it comes from (world), as the simulation would report them. */
	emission = 0;
	readonly centre = new Vector3();
	/** @internal */
	readonly u = looks();
	/** @internal */
	ramp: Texture = rampTexture(AnyFireProfile.from('campfire'));

	private readonly mesh: Mesh<BufferGeometry, MeshBasicNodeMaterial>;
	private readonly parent: Object3D;
	private profile: AnyFireProfile | null = null;
	private version = -1;
	/** Half width and length of a flame at size 1 (m). */
	private readonly half = new Vector2(1, 1);
	/** Laid out over a burning object. */
	private spots: BurnSpots | null = null;
	private ball: Blast | null = null;
	private ballClock = 0;
	private ballScale = 1;
	private lastAge = Infinity;

	constructor(parent: Object3D) {
		this.parent = parent;
		this.mesh = new Mesh(new BufferGeometry(), material());
		this.mesh.name = 'AnyFire flames';
		this.mesh.matrixAutoUpdate = false;
		this.mesh.visible = false;
		this.mesh.raycast = () => {};
		views.set(this.mesh, this);
		parent.add(this.mesh);
	}

	private layOut(p: AnyFireProfile, server: AnyFireServer): void {
		this.profile = p;
		this.version = p.version;
		this.ball?.dispose();
		this.ball = null;
		this.ramp = rampTexture(p);
		if (p.duration > 0 && !p.turnsWithNode && (p.shape === 'blast' || p.radialVelocity > 4)) {
			this.lastAge = Infinity;
			this.mesh.visible = false;
			this.ball = new Blast({ ...NO_BLAST, ball: MAX_LUMPS }, p, new Vector3(), server.assets, this.parent);
			return;
		}
		const { u, half, spots } = this;
		const [ex, ey, ez] = p.emitterSize;
		let tall = (p.cardHeight > 0 ? p.cardHeight : p.volumeSize[1]) * 0.62;
		let at = [new Vector3()];
		let foot = 0.3;
		let head = 0.16;
		let below = 0.05;
		half.set(Math.max(ex * 2.6, tall * 0.24), tall);
		if (p.shape === 'jet') {
			half.set(p.jetLength * 0.17, p.jetLength);
			foot = 0.1;
			below = 0;
		} else if (p.turnsWithNode && Math.hypot(...p.velocity) > 1) {
			tall = p.volumeSize[2] * 0.8;
			half.set(ex * 2.6, tall);
			foot = 0.6;
			head = 0.3;
			below = 0;
		} else if (p.turnsWithNode) {
			// a comet: round in front, a tail behind
			tall = p.volumeSize[2] * 0.7;
			half.set(ex * 2.6, tall);
			foot = 0.7;
			head = (ex * 1.9) / tall;
			below = head;
		} else if (p.shape === 'ports' || p.shape === 'ring') {
			const ports = p.shape === 'ports';
			const n = ports ? p.ports : Math.min(Math.max(Math.round((Math.PI * 2 * ex) / Math.max(ey * 5, ex * 0.35)), 6), 24);
			at = Array.from({ length: n }, (_, i) => new Vector3(Math.cos((Math.PI * 2 * i) / n), 0, Math.sin((Math.PI * 2 * i) / n)).multiplyScalar(ex));
			half.x = ((Math.PI * 2 * ex) / n) * (ports ? 0.5 : 1.1);
			if (ports) half.y = ex * 0.5;
			foot = 0.7;
		} else if (p.shape === 'box') {
			const n = Math.min(Math.max(Math.ceil(ex / Math.max(ez * 1.3, 0.01)), 1), 9);
			at = Array.from({ length: n }, (_, i) => new Vector3((((i + 0.5) / n) * 2 - 1) * ex, 0, (((i * 0.618) % 1) - 0.5) * ez));
			half.x = (ex / n) * 2.6;
			foot = 0.6;
		} else if (spots) {
			// in metres: these flames stand on the spots that burn
			at = spots.at.map((a) => new Vector3(...a));
			half.set(spots.gap * 1.15, spots.gap * 3.4);
			foot = 0.62;
			below = 0.1;
		} else {
			foot = Math.min(Math.max((ex * 1.7) / half.x, 0.2), 0.75);
			if (ex > 0.1) {
				// a wide fire is made of several flames
				at = [[0, 0.1], [0.55, 0.3], [-0.5, 0.25], [0.05, -0.55]].map(([x, z]) => new Vector3(x, 0, z).multiplyScalar(ex));
				foot *= 0.8;
			}
		}
		this.mesh.geometry.dispose();
		const g = this.mesh.geometry = quads(at);
		g.boundingSphere = new Sphere(new Vector3(), (Math.max(0, ...at.map((a) => a.length())) + half.length() * 1.2) * 1.5);
		u.brightness.value = p.brightness;
		u.holdHue.value = p.holdHue;
		u.smokeColor.value.copy(server._linear(p.smokeColor));
		u.peak.value = Math.min(Math.max(p.temperature * 1.5, 1.05), 1.6);
		u.smoky.value = p.fuel <= 0 && p.temperature < 0.3 ? 1 : 0;
		u.reaction.value.copy(server._linear(p.reactionColor));
		u.gas.value = Math.min(Math.max(p.reactionLight / 20 - 0.1, 0), 1);
		u.foot.value = foot;
		u.head.value = head;
		u.below.value = below;
		u.opening.value = p.shape === 'jet' ? 1 : 0;
		u.uneven.value = spots ? 1 : 0;
		u.varied.value = p.shape === 'box' ? 1 : 0;
	}

	/** Follows its fire for a frame. False when there is nothing left to see. */
	follow(f: AnyFire, server: AnyFireServer, now: FireNow): boolean {
		const spots = f._field?.spots() ?? null;
		if (f._field && !spots) return f.emitting;
		if (this.profile !== f.profile || this.version !== f.profile.version || spots !== this.spots) {
			this.spots = spots;
			this.layOut(f.profile, server);
		}
		if (this.ball) return this.followBlast(f, server, now);
		const { u, mesh, centre } = this;
		const p = this.profile!;
		const { place, strength, seed } = now;
		const s = f.worldSize();
		const [ex, , ez] = p.emitterSize;
		const size = u.size.value.copy(this.half).multiplyScalar(s);
		const axis = u.axis.value.set(0, 1, 0).addScaledVector(now.past, 0.22 / Math.sqrt(s)).normalize();
		let pace = 1.5 / Math.sqrt(Math.max(size.y, 0.001));
		const flow = Math.hypot(...p.velocity);
		if (p.shape === 'jet') {
			axis.copy(place.z).negate();
			size.set(now.jet * 0.17, now.jet);
			pace = (flow / Math.max(p.jetLength, 0.1)) * 0.6;
			this.emission = now.jet * now.jet * 0.02 * strength;
		} else if (p.turnsWithNode) {
			if (flow > 1) place.turn(v.set(...p.velocity), axis).normalize();
			else axis.copy(place.z);
			pace = Math.max(flow * 0.35, 4) / size.y;
			this.emission = (ex * s) ** 2 * size.y * 1.4 * strength;
		} else if (spots) {
			size.copy(this.half);
			pace = 1.5 / Math.sqrt(size.y);
			const power = mesh.geometry.getAttribute('power');
			spots.flame.forEach((x, i) => { for (let c = 0; c < 4; c++) power.setX(i * 4 + c, x); });
			power.needsUpdate = true;
			this.emission = 1.2 * (spots.gap * 0.5) ** 2 * size.y * spots.burning * spots.at.length * strength;
		} else {
			size.y *= (0.55 + 0.45 * Math.min(Math.max(strength, 0), 1)) * Math.min(Math.max(0.75 + strength * 0.25, 1), 1.4);
			const wide = Math.max(ex, 0.001) * Math.max(p.shape === 'box' ? ez : ex, 0.001);
			this.emission = 1.5 * wide * size.y * s * s * strength;
			if (p.shape === 'ports') this.emission *= 0.02;
		}
		// the flicker of a real one, in two rhythms
		const { time } = server;
		this.emission *= 0.88 + 0.09 * Math.sin(time * 11 + seed * 40) + 0.05 * Math.sin(time * 27 + seed * 90);
		centre.copy(place.o).addScaledVector(axis, size.y * (p.duration <= 0 ? 0.25 : 0));
		if (spots) {
			f._field!.spotsFrame(frame).toMatrix(mesh.matrix);
			f._field!.sparkFrame(frame);
			centre.copy(frame.o).y += size.y * 0.3;
		} else frame.copy(place).stretch(v.setScalar(s)).toMatrix(mesh.matrix);
		mesh.matrixWorldNeedsUpdate = true;
		u.pace.value = pace;
		u.clock.value = time + seed * 100;
		u.strength.value = strength;
		u.ambient.value.copy(server.ambient).addScalar(0.04);
		mesh.visible = strength > 0.01;
		return f.emitting || strength > 0;
	}

	/** A blast: only its ball, its light and how long it lasts. */
	private followBlast(f: AnyFire, server: AnyFireServer, now: FireNow): boolean {
		const ball = this.ball!;
		const at = now.place.o;
		if (now.age < this.lastAge) {
			this.ballClock = 0;
			this.ballScale = (f.worldSize() * Math.max(this.profile!.emitterSize[0], 0.01)) / BALL_EMITTER;
			ball.start(at, this.ballScale, f.floorEnabled ? -f.floorOffset : Infinity, server.windAt(at, v), server.ambient.clone().addScalar(0.04));
		}
		this.lastAge = now.age;
		this.ballClock += now.delta;
		ball.show(this.ballClock, at, v.setFromMatrixColumn(server.camera.matrixWorld, 2).negate(), server.timeScale);
		const t = this.ballClock / Math.sqrt(this.ballScale);
		this.centre.copy(at).y += (0.5 + 3.3 * Math.min(t, 2.4)) * this.ballScale;
		// the light that the simulation of an explosion gives off
		const x = Math.min(Math.max((t - 0.02) / 0.33, 0), 1);
		this.emission = 200 * this.ballScale ** 3 * x * x * (3 - 2 * x) * Math.exp(-Math.max(t - 0.42, 0) * 2.8);
		return t < BALL_LIFE;
	}

	hide(): void {
		this.mesh.visible = false;
		this.ball?.hide();
	}

	dispose(): void {
		discard(this.mesh);
		this.mesh.geometry.dispose();
		this.ball?.dispose();
		this.ball = null;
	}
}
