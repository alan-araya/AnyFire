// What an explosion throws around its fire: sparks, dirt, broken pieces, burning chunks with their
// tails, dust and the flash. Internal: AnyFireExplosion creates it and tells it the time. Where nothing
// can be simulated, NoiseFlames creates one too, with nothing but a fireball made of puffs.
//
// Each layer is one mesh whose vertex shader works out where every piece is from the age of the
// blast (the functions come from the Godot addon: anyfire_blast*.gdshaderinc). Nothing is simulated
// on the CPU, it can start at any moment and it follows slow motion. Every explosion shares the
// materials: a new one has nothing to compile.
import {
	AdditiveBlending, BufferGeometry, DoubleSide, DynamicDrawUsage, Float32BufferAttribute, LightingModel, type LightingModelDirectInput, MathUtils, Mesh, MeshBasicNodeMaterial, MeshLambertNodeMaterial,
	NodeMaterial, type Object3D, type Texture, Vector3,
} from 'three/webgpu';
import {
	attribute, cameraNear, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, cameraWorldMatrix, Fn, If, int, mat4, modelWorldMatrix, normalLocal, positionGeometry, positionView,
	positionViewDirection, screenSize, select, step, texture, transformNormalToView, uint, uv, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { AnyFireProfile, T_MAX, toLinear } from '../core/profile.js';
import type { AnyFireExplosionProps } from '../generated/nodes.js';
import type { Assets } from './assets.js';
import { FireLight } from './lights.js';
import { discard } from './registry.js';
import { draw, type Node, perObject, perObjectTexture, premultiplied, rampTexture, sceneViewZ } from './tsl.js';

const SPRAY = 3;
const TAIL = 44;
/** Seconds (at size 1) until the last piece is gone. */
export const BLAST_LIFE = 7.6;
/** The same for the ball of puffs. */
export const BALL_LIFE = 5.8;
/** Lumps of that ball. */
export const MAX_LUMPS = 96;
const FLASH_ENERGY = 90;
const FLASH = 3;
const BALL = 4;
/** Colour of the bits of dirt and of the broken pieces. */
const DIRT = [0.13, 0.11, 0.09].map(toLinear) as [number, number, number];

/** How many of each. */
export interface BlastCounts { sparks: number; dirt: number; pieces: number; chunks: number; dust: number; spray: number; flash: number; ball?: number }

/** How many of each an explosion throws. */
export function countsOf(e: AnyFireExplosionProps): BlastCounts {
	const n = (x: number) => Math.round(x * e.particles);
	return { sparks: n(e.sparks), dirt: n(e.dirt), pieces: n(e.pieces), chunks: n(e.burningPieces), dust: n(e.dust), spray: n(e.dirtSpray), flash: e.flash };
}

interface State {
	age: number;
	seed: number;
	centre: Vector3;
	scale: number;
	ground: number;
	open: number;
	wind: Vector3;
	fireAt: Vector3;
	shutter: number;
	dust: Vector3;
	ambient: Vector3;
	ballRadius: number;
	ramp: Texture;
}
const IDLE = (): State => ({
	age: -1, seed: 0, centre: new Vector3(), scale: 1, ground: -1e6, open: 1, wind: new Vector3(), fireAt: new Vector3(), shutter: 0.02, dust: new Vector3(0.25, 0.2, 0.15), ambient: new Vector3(0.05, 0.05, 0.05), ballRadius: 1,
	ramp: rampTexture(AnyFireProfile.from('explosion')),
});

/** `side`: which half to draw, 1 in front of the fire, -1 behind, 0 both. */
const looks = new WeakMap<Object3D, { state: State; side: number }>();
const still = IDLE();

// ---- materials ------------------------------------------------------------------------------------------

type Kit = Record<string, Node>;
let kit: Kit | null = null;
/** What all the layers read. */
function common(): Kit {
	if (kit) return kit;
	const of = (first: unknown, get: (s: State) => unknown) => perObject(first, (o) => get(looks.get(o)?.state ?? still));
	const world: Node = cameraWorldMatrix;
	return kit = {
		age: of(-1, (s) => s.age), seed: of(0, (s) => s.seed), centre: of(new Vector3(), (s) => s.centre), scale: of(1, (s) => s.scale), ground: of(-1e6, (s) => s.ground), open: of(1, (s) => s.open),
		wind: of(new Vector3(), (s) => s.wind), fireAt: of(new Vector3(), (s) => s.fireAt), shutter: of(0.02, (s) => s.shutter), dustColor: of(new Vector3(), (s) => s.dust), ambient: of(new Vector3(), (s) => s.ambient),
		ballRadius: of(1, (s) => s.ballRadius), side: perObject(0, (o) => looks.get(o)?.side ?? 0),
		ramp: perObjectTexture(texture(still.ramp), (o) => looks.get(o)?.state.ramp), tMax: T_MAX,
		eye: cameraPosition, ahead: world.element(2).xyz.negate(), pixel: (cameraProjectionMatrix as Node).element(1).y.mul((screenSize as Node).y).reciprocal(),
	};
}
const project = (at: Node): Node => (cameraProjectionMatrix as Node).mul((cameraViewMatrix as Node).mul(vec4(at, 1)));
const number = (): Node => (attribute('piece', 'vec2') as Node).x.add(0.5).toUint();
const kind = (): Node => (attribute('piece', 'vec2') as Node).y;
/** The meshes only move, to be sorted against the fire: this undoes it. */
const local = (at: Node): Node => at.sub((modelWorldMatrix as Node).element(3).xyz);

function sparkMaterial(): NodeMaterial {
	const u = common();
	const m = new MeshBasicNodeMaterial({ side: DoubleSide, transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false });
	const s = draw('blastSpark', { ...u, id: number(), corner: (uv() as Node).mul(2).sub(1) }).toVar();
	m.vertexNode = select(s.element(0).w.greaterThan(0), project(s.element(0).xyz), vec4(0, 0, 2, 1)) as never;
	m.colorNode = vec4(draw('blastSparkLight', { ...u, across: varying(s.element(2).xy), heat: varying(s.element(1).xyz), glow: 12 }), 1);
	return m;
}

function debrisMaterial(): NodeMaterial {
	const u = common();
	const m = new MeshLambertNodeMaterial();
	const b = draw('blastPiece', { ...u, n: number(), big: kind().greaterThan(0.5), shape: positionGeometry, normal: normalLocal, color: vec3(...DIRT), stay: 6 }).toVar();
	m.positionNode = local(b.element(0).xyz);
	m.normalNode = (varying((transformNormalToView as Node)(b.element(1).xyz)) as Node).normalize();
	m.colorNode = varying(b.element(2).xyz) as never;
	m.emissiveNode = varying(draw('blastPieceGlow', { ...u, T: b.element(0).w })) as never;
	return m;
}

/** Sends the camera the light that comes into each puff from every side. */
class PuffLight extends LightingModel {
	/** `far`: only the light of the sun. That of the fire would come from inside the ball. */
	constructor(private readonly paint: Node, private readonly inlet: Node, private readonly axisX: Node, private readonly axisY: Node, private readonly far: boolean) {
		super();
	}

	override direct({ lightDirection, lightColor, lightNode, reflectedLight }: LightingModelDirectInput): void {
		const { paint, inlet, axisX, axisY } = this;
		if (this.far && !(lightNode as Node)?.light?.isDirectionalLight) return;
		const lit = draw('puffLit', { l: lightDirection, view: positionViewDirection, inlet, cover: paint.a, axisX, axisY });
		(reflectedLight.directDiffuse as Node).addAssign(paint.rgb.mul(lit).mul(lightColor).div(Math.PI));
	}
}

class PuffMaterial extends NodeMaterial {
	declare emissiveNode: Node;
	private readonly model: () => LightingModel;

	/** `ball`: the fireball of puffs, whose lumps are moved and sorted on the CPU. */
	constructor(picture: Texture, ball = false) {
		super();
		Object.assign(this, { side: DoubleSide });
		premultiplied(this as never);
		this.lights = true;
		const u = common();
		const corner: Node = (uv() as Node).mul(2).sub(1);
		const n = number();
		const what: Node = ball ? uint(BALL) : kind().add(0.5).toUint();
		const same = { ...u, n, kind: what, lump: ball ? attribute('lump', 'vec4') : vec4(0), sprayPuffs: int(SPRAY), tailPuffs: int(TAIL), smokeColor: vec3(0.05) };
		const a = draw('blastPuff', { ...same, part: int(0) }).toVar();
		const b = draw('blastPuff', { ...same, part: int(1) }).toVar();
		const flash = kind().sub(FLASH).abs().lessThan(0.5);
		const axes: Node = cameraWorldMatrix;
		const q = draw('blastQuad', { ...u, place: a.element(0), stretch: a.element(1), roll: b.element(1).x, bright: flash, right: axes.element(0).xyz, up: axes.element(1).xyz }).toVar();
		const middle: Node = q.element(0).xyz;
		const wide: Node = q.element(0).w;
		const at: Node = middle.add(q.element(1).xyz.mul(corner.x).mul(wide).add(q.element(2).xyz.mul(corner.y).mul(q.element(2).w)).mul(step(1e-5, wide)));
		this.positionNode = local(at);
		const clip: Node = project(at).toVar();
		// the flash goes in front of everything: what follows finds out how much of its source is in sight
		const nearest: Node = (cameraProjectionMatrix as Node).mul(vec4(0, 0, (cameraNear as Node).mul(-1.01), 1));
		this.vertexNode = select(flash, vec4(clip.xy, nearest.z.div(nearest.w).mul(clip.w), clip.w), clip) as never;

		const turn = (v: Node): Node => (cameraViewMatrix as Node).mul(vec4(v, 0)).xyz;
		const cut = varying(b.element(0)) as Node;
		const axisX = varying(turn(q.element(1).xyz).mul(b.element(0).z)) as Node;
		const axisY = varying(turn(q.element(2).xyz)) as Node;
		const tone = varying(a.element(2)) as Node;
		const burn = varying(a.element(3)) as Node;
		const extra = varying(vec4(b.element(1).y, b.element(1).z, 0, 0)) as Node;      // how it fades to the rim, strength of the flash
		const here = varying(corner) as Node;
		const source: Node = project(middle);
		const seen = varying(vec4(source.xy.div(source.w).mul(0.5).add(0.5), (cameraViewMatrix as Node).mul(vec4(middle, 1)).z, 0)) as Node;
		const spot = varying(draw('blastPicture', { corner, turnedOver: b.element(0).z, tile: b.element(1).w })) as Node;
		const puff = (texture(picture, spot as never) as Node).bias(cut.w).toVar();

		const painted: Node = (Fn as Node)(() => {
			const out: Node = mat4(vec4(0), vec4(0), vec4(0), vec4(0)).toVar();
			If(extra.y.greaterThan(0), () => {
				const lens: Node = cameraProjectionMatrix;
				const reach = vec2(lens.element(0).x, lens.element(1).y).mul(u['scale']).mul(0.35).div(seen.z.negate());
				const inSight = [[0, 0], [0.8, -0.3], [-0.8, -0.3], [0.3, -1], [-0.3, -0.6]].reduce((sum: Node, [x, y]) => {
					// (the picture of the depth has its first row at the top)
					const p = seen.xy.add(vec2(x!, -y!).mul(reach));
					return sum.add((step as Node)(sceneViewZ(vec2(p.x, p.y.oneMinus())), seen.z.add(u['scale'])).mul(0.2));
				}, vec4(0).x as Node);
				out.assign(mat4(vec4(0), vec4(0), vec4(draw('blastFlash', { corner: here, strength: extra.y, inSight }), 0), vec4(0)));
			}).Else(() => {
				const room = (positionView as Node).z.sub(sceneViewZ());
				out.assign(draw('puffPaint', { ...u, puff, corner: here, rim: extra.x, room, far: (positionView as Node).z.negate(), tone, burn, cut, glow: 2.6 }));
			});
			return out;
		})().toVar();
		const paint: Node = painted.element(0);
		this.colorNode = vec4(0, 0, 0, paint.a);
		this.emissiveNode = painted.element(2).xyz;
		this.model = () => new PuffLight(paint, painted.element(1).xyz, axisX, axisY, ball);
	}

	override setupLightingModel(): LightingModel {
		return this.model();
	}
}

const materials = new Map<string, NodeMaterial>();
function material(name: 'sparks' | 'debris' | 'puffs' | 'ball', assets: Assets): NodeMaterial {
	let m = materials.get(name);
	if (!m) {
		m = name === 'sparks' ? sparkMaterial() : name === 'debris' ? debrisMaterial() : new PuffMaterial(assets.picture('pictures/puffs.webp', false, false), name === 'ball');
		m.name = `AnyFire ${name}`;
		materials.set(name, m);
	}
	return m;
}

// ---- meshes ---------------------------------------------------------------------------------------------

const meshes = new Map<string, BufferGeometry>();

/** Quads at the origin: uv is the corner, `piece` the number of the quad and its kind. */
function quads(counts: readonly number[]): BufferGeometry {
	const key = 'q' + counts.join();
	const old = meshes.get(key);
	if (old) return old;
	const total = counts.reduce((a, b) => a + b, 0);
	const corner = new Float32Array(total * 8);
	const piece = new Float32Array(total * 8);
	const index: number[] = [];
	let n = 0;
	counts.forEach((count, k) => {
		for (let i = 0; i < count; i++, n++) {
			corner.set([0, 0, 1, 0, 1, 1, 0, 1], n * 8);
			piece.set([i, k, i, k, i, k, i, k], n * 8);
			index.push(n * 4, n * 4 + 1, n * 4 + 2, n * 4, n * 4 + 2, n * 4 + 3);
		}
	});
	const g = new BufferGeometry();
	g.setAttribute('position', new Float32BufferAttribute(new Float32Array(total * 12), 3));
	g.setAttribute('uv', new Float32BufferAttribute(corner, 2));
	g.setAttribute('piece', new Float32BufferAttribute(piece, 2));
	g.setIndex(index);
	meshes.set(key, g);
	return g;
}

const TETRA = [[1, 1, 1], [-1, -1, 1], [-1, 1, -1], [1, -1, -1]] as const;
const TETRA_FACES = [[0, 1, 2], [0, 3, 1], [0, 2, 3], [1, 3, 2]] as const;
const BOX_FACES = [[0, 1, 3, 2], [5, 4, 6, 7], [4, 0, 2, 6], [1, 5, 7, 3], [2, 3, 7, 6], [4, 5, 1, 0]] as const;

/** Bits of dirt (crooked tetrahedra) and broken pieces (crooked boxes), flat shaded, about 1 across. */
function solids(bits: number, rocks: number): BufferGeometry {
	const key = `s${bits} ${rocks}`;
	const old = meshes.get(key);
	if (old) return old;
	const rnd = MathUtils.seededRandom;
	rnd(77);
	const range = (a: number, b: number) => a + rnd() * (b - a);
	const at: number[] = [];
	const normal: number[] = [];
	const piece: number[] = [];
	for (let i = 0; i < bits + rocks; i++) {
		const big = i >= bits;
		const flat = new Vector3(range(0.5, 1.3), range(0.25, 1), range(0.5, 1.2));
		const jitter = (p: Vector3, k: number) => p.add(new Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(k)).multiply(flat);
		const points = big
			? Array.from({ length: 8 }, (_, c) => jitter(new Vector3(c & 1 ? 1 : -1, c & 2 ? 1 : -1, c & 4 ? 1 : -1).multiplyScalar(0.6), 0.55))
			: TETRA.map((q) => jitter(new Vector3(...q).multiplyScalar(0.7), 0.7));
		const faces: number[][] = big ? BOX_FACES.flatMap(([a, b, c, d]) => [[a, b, c], [a, c, d]]) : TETRA_FACES.map((f) => [...f]);
		for (const [i0, i1, i2] of faces) {
			let [a, b, c] = [points[i0!]!, points[i1!]!, points[i2!]!];
			const n = new Vector3().subVectors(b, a).cross(new Vector3().subVectors(c, a)).normalize();
			// (every face looks outwards)
			if (n.dot(new Vector3().add(a).add(b).add(c)) < 0) {
				n.negate();
				[b, c] = [c, b];
			}
			for (const p of [a, b, c]) {
				at.push(p.x, p.y, p.z);
				normal.push(n.x, n.y, n.z);
				piece.push(i, big ? 1 : 0);
			}
		}
	}
	const g = new BufferGeometry();
	g.setAttribute('position', new Float32BufferAttribute(at, 3));
	g.setAttribute('normal', new Float32BufferAttribute(normal, 3));
	g.setAttribute('piece', new Float32BufferAttribute(piece, 2));
	meshes.set(key, g);
	return g;
}

// ---- the fireball where nothing is simulated ------------------------------------------------------------------

/** Puffs that roll like the gas of a real one, up through the middle, out at the top and down around it. */
class Ball {
	readonly geometry: BufferGeometry;
	/** Around, along the roll, how deep, place in the stem (0: not in it). */
	private readonly lumps: [number, number, number, number][];

	constructor(count: number) {
		this.lumps = Array.from({ length: count }, (_, i) => [i * 2.39996, Math.random() * Math.PI * 2, Math.sqrt(MathUtils.randFloat(0.1, 1)), i % 5 === 0 ? MathUtils.randFloat(0.05, 1) : 0]);
		this.geometry = quads([count]).clone();
		const a = new Float32BufferAttribute(new Float32Array(count * 16), 4);
		a.setUsage(DynamicDrawUsage);
		this.geometry.setAttribute('lump', a);
	}

	/** Moves them and sorts them, the far ones first. Gives the radius of the ball. */
	roll(age: number, ahead: Vector3): number {
		// radius and height of the simulated one, at size 1 (m)
		const r = 0.8 + 3.2 * (1 - Math.exp(-age * 3.2)) + 0.35 * age;
		const high = 0.9 + 9.5 * (1 - Math.exp(-age * 0.42));
		const ring = r * (0.2 + 0.2 * MathUtils.smoothstep(age, 0.2, 1.2));
		const turn = 2.4 * (1 - Math.exp(-age * 0.8));
		const stem = MathUtils.smoothstep(age, 0.3, 1.2);
		const at = this.lumps.map(([around, along, deep, up], i) => {
			const [cx, cz] = [Math.cos(around), Math.sin(around)];
			let out = ring + r * 0.42 * deep * Math.cos(along - turn);
			let y = high + r * 0.42 * deep * Math.sin(along - turn);
			if (up > 0) {
				out = MathUtils.lerp(out, r * 0.14 * deep, stem);
				y = MathUtils.lerp(y, (high - r * 0.2) * up ** (1 / (0.7 + age * 0.35)), stem);
			}
			return { x: cx * out, y, z: cz * out, i, depth: cx * out * ahead.x + y * ahead.y + cz * out * ahead.z };
		}).sort((a, b) => b.depth - a.depth);
		const a = this.geometry.getAttribute('lump');
		at.forEach((l, n) => { for (let c = 0; c < 4; c++) a.setXYZW(n * 4 + c, l.x, l.y, l.z, l.i); });
		a.needsUpdate = true;
		return r;
	}
}

// ---- one blast --------------------------------------------------------------------------------------------

export class Blast {
	/** The flash of the first instant. */
	readonly light = new FireLight();
	/** @internal */
	readonly state = IDLE();
	/** @internal */
	readonly parts: Mesh[] = [];
	private readonly flash: number;
	private readonly ball: Ball | null = null;

	constructor(n: BlastCounts, profile: AnyFireProfile, dust: Vector3, assets: Assets, parent: Object3D) {
		this.flash = n.flash;
		this.state.ramp = rampTexture(profile);
		this.state.dust.copy(dust);
		const add = (g: BufferGeometry, m: NodeMaterial, side: number) => {
			const mesh = new Mesh(g, m);
			mesh.name = m.name;
			mesh.frustumCulled = false;
			mesh.visible = false;
			mesh.raycast = () => {};
			looks.set(mesh, { state: this.state, side });
			parent.add(mesh);
			this.parts.push(mesh);
		};
		if (n.dirt + n.pieces > 0) add(solids(n.dirt, n.pieces), material('debris', assets), 0);
		// the translucent layers are drawn twice: what is behind the fire, and what is in front of it
		// (first the sparks: the dust covers them)
		if (n.sparks > 0) for (const side of [-1, 1]) add(quads([n.sparks]), material('sparks', assets), side);
		const puffs = [n.dust, n.spray * SPRAY, n.chunks * TAIL, n.flash > 0 ? 1 : 0];
		if (Math.max(...puffs) > 0) for (const side of [-1, 1]) add(quads(puffs), material('puffs', assets), side);
		if (n.ball) add((this.ball = new Ball(n.ball)).geometry, material('ball', assets), 0);
		this.light.color.setRGB(1, 0.71, 0.393);
		this.light.decay = 1.2;
		this.light.size = 0.5;
		this.light.sudden = true;
	}

	/** at: where it goes off. high: metres down to the ground (Infinity: none near). */
	start(at: Vector3, size: number, high: number, wind: Vector3, ambient: Vector3): void {
		const s = this.state;
		const x = MathUtils.clamp((high / size - 0.6) / 1.6, 0, 1);
		s.open = x * x * (3 - 2 * x);
		// in mid-air everything leaves from the middle of the ball, which starts out going up
		s.centre.copy(at).y += 0.9 * s.open * size;
		s.scale = size;
		s.seed = Math.random();
		s.ground = high < Infinity ? -(high + 0.9 * s.open * size) / size : -1e6;
		s.wind.copy(wind).divideScalar(Math.sqrt(size));
		s.ambient.copy(ambient);
		this.light.range = 34 * size;
		this.light.position.copy(s.centre).y += 0.9 * size;
	}

	/** clock: seconds since the blast. middle: the middle of the box of the fire. ahead: where the camera looks. */
	show(clock: number, middle: Vector3, ahead: Vector3, pace: number): void {
		const s = this.state;
		const k = 1 / Math.sqrt(s.scale);
		s.age = clock * k;
		const on = s.age >= 0 && s.age < BLAST_LIFE;
		s.fireAt.copy(s.centre).y += Math.min(0.9 + s.age * 2, 7) * s.scale;
		// the shutter of a film camera, also in slow motion
		s.shutter = 0.021 * k * MathUtils.clamp(pace, 0.02, 1);
		const e = on ? FLASH_ENERGY * this.flash * s.scale * Math.exp(-s.age / 0.055) : 0;
		this.light.energy = e > 0.4 ? e : 0;
		if (on && this.ball) s.ballRadius = this.ball.roll(s.age, ahead);
		for (const p of this.parts) {
			p.visible = on;
			// where it stands decides its turn: before the fire, or after it
			p.position.copy(middle).addScaledVector(ahead, -(looks.get(p)!.side) * 2 * s.scale);
		}
	}

	hide(): void {
		this.light.energy = 0;
		for (const p of this.parts) p.visible = false;
	}

	dispose(): void {
		for (const p of this.parts) discard(p);
		this.parts.length = 0;
		this.ball?.geometry.dispose();
	}
}

