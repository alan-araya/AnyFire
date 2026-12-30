// What an object that burns looks like: its own material, plus char, embers in the cracks and holes
// where nothing is left. Any material of three.js will do.
//
// Each mesh burns in its own field, but a scene may have fifty crates: the nodes read what is
// particular to a mesh when it is drawn, so all of them share one program.
import { type Material, MathUtils, Matrix4, type Mesh, type NodeMaterial, type Object3D, type Texture, Vector3, type WebGPURenderer } from 'three/webgpu';
import { bool, Fn, If, materialColor, materialEmissive, materialMetalness, materialRoughness, mat4, normalLocal, positionGeometry, positionLocal, select, texture3D, varying, vec4, vertexColor } from 'three/tsl';
import { draw, noVolume, perObject, perObjectTexture, type Node } from './tsl.js';

/** The state of an object, shared by its meshes. */
export interface CharState {
	/** False until it first gets hot: nothing is worked out. */
	on: boolean;
	field: Texture;
	/** Size of the field (m). */
	size: Vector3;
	/** 0..1, so that two equal objects do not crack alike. */
	variation: number;
	/** Size of the char cells (m). */
	cell: number;
	/** Seconds, while it burns. */
	clock: number;
}

export const noField: Texture = noVolume();

interface Look { state: CharState; toField: Matrix4 }
const COLD: Look = { state: { on: false, field: noField, size: new Vector3(1, 1, 1), variation: 0, cell: 0.1, clock: 0 }, toField: new Matrix4() };
const looks = new WeakMap<Object3D, Look>();

interface CharNodes { color: Node; rough: Node; metal: Node; glow: Node; mask: Node; position: Node }
const sets = new Map<string, CharNodes>();

type Source = Material & Record<string, Node>;
const OWN = ['colorNode', 'roughnessNode', 'metalnessNode', 'emissiveNode', 'positionNode'] as const;

/** The nodes, for surfaces that vanish or not, and with or without colours in the vertices. */
function nodes(vanish: boolean, source: Source): CharNodes {
	const colours = source.vertexColors;
	const lit = 'roughness' in source;
	// a material with nodes of its own keeps them, and shares nothing
	const own = OWN.some((n) => source[n]);
	const glows = 'emissive' in source;
	const key = `${vanish}|${colours}|${lit}|${glows}|${own ? source.uuid : ''}`;
	const old = sets.get(key);
	if (old) return old;
	const of = (first: unknown, get: (l: Look) => unknown): Node => perObject(first, (o) => get(looks.get(o) ?? COLD));
	const on = of(0, (l) => Number(l.state.on)).greaterThan(0.5);
	const size = of(new Vector3(1, 1, 1), (l) => l.state.size);
	const variation = of(0, (l) => l.state.variation);
	const cell = of(0.1, (l) => l.state.cell);
	const clock = of(0, (l) => l.state.clock);
	const toField = of(new Matrix4(), (l) => l.toField);
	const field = perObjectTexture(texture3D(noField as never), (o) => (looks.get(o) ?? COLD).state.field);
	const place: Node = toField.mul(vec4(positionGeometry, 1)).xyz;
	const here: Node = varying(place);
	const f: Node = field.sample(here).level(0);
	const at: Node = here.mul(size).div(cell).add(variation.mul(61));
	const plain: Node = source['colorNode'] ? vec4(source['colorNode']) : materialColor;
	const base: Node = colours ? plain.mul(vertexColor()) : plain;
	const rough: Node = source['roughnessNode'] ?? (lit ? materialRoughness : 1);
	const metal: Node = source['metalnessNode'] ?? (lit ? materialMetalness : 0);
	const light: Node = source['emissiveNode'] ?? (glows ? materialEmissive : null);
	const place0: Node = source['positionNode'] ?? positionLocal;
	const gone = vanish ? 1 : 0;
	const look: Node = (Fn as Node)(() => {
		const out: Node = mat4(vec4(base.rgb, rough), vec4(0, 0, 0, metal), vec4(0), vec4(0)).toVar();
		If(on, () => { out.assign(draw('charLook', { field: f, at, base: vec4(base.rgb, rough), metal, srgb: bool(false), vanish: gone, emberGlow: 2.6, clock })); });
		return out;
	})().toVar();
	const made: CharNodes = {
		color: vec4(look.element(0).xyz, base.a),
		rough: look.element(0).w,
		metal: look.element(1).w,
		glow: light ? look.element(1).xyz.add(light) : look.element(1).xyz,
		mask: (select as Node)(on, draw('charHole', { field: f, at, vanish: gone }).lessThanEqual(0), bool(true)),
		// leaves shrivel and droop before they go
		position: place0.sub((normalLocal as Node).mul(on.select(field.sample(place).level(0).b.mul(0.04), 0))),
	};
	sets.set(key, made);
	return made;
}

const copies = new WeakMap<Material, Map<boolean, Material>>();
/** What each copy was made from. */
const origins = new WeakMap<Material, Material>();
const plain = (m: Material): Material => origins.get(m) ?? m;

/** A copy of a material that knows how to burn. Meshes with the same material share it. */
function burning(source: Material, vanish: boolean, renderer: WebGPURenderer): Material {
	let both = copies.get(source);
	if (!both) copies.set(source, both = new Map());
	const old = both.get(vanish);
	if (old) return old;
	const library = (renderer as unknown as { library: { fromMaterial(m: Material): NodeMaterial | null } }).library;
	const m = ((source as NodeMaterial).isNodeMaterial ? source.clone() : library.fromMaterial(source)) as (NodeMaterial & Record<string, Node>) | null;
	if (!m) return source;
	// (it copies everything, down to the identity of the original)
	Object.assign(m, { uuid: MathUtils.generateUUID(), name: source.name, _listeners: undefined });
	const n = nodes(vanish, source as Source);
	m.vertexColors = false;
	m.colorNode = n.color;
	if ('roughness' in source) {
		m['roughnessNode'] = n.rough;
		m['metalnessNode'] = n.metal;
	}
	m.emissiveNode = n.glow;
	if (vanish) {
		m.maskNode = n.mask;
		m.positionNode = n.position;
	}
	both.set(vanish, m);
	origins.set(m, source);
	return m;
}

export interface Charred {
	mesh: Mesh;
	before: Material | Material[];
	after: Material | Material[];
}

/** Makes a mesh burn in a field. `toField`: from the mesh to the field (0..1). */
export function char(mesh: Mesh, state: CharState, toField: Matrix4, vanish: boolean, renderer: WebGPURenderer): Charred {
	// (a clone of an object that was burning comes with the materials of the fire)
	const before = Array.isArray(mesh.material) ? mesh.material.map(plain) : plain(mesh.material);
	looks.set(mesh, { state, toField });
	const after = mesh.material = Array.isArray(before) ? before.map((m) => burning(m, vanish, renderer)) : burning(before, vanish, renderer);
	return { mesh, before, after };
}

/** Gives a mesh its own material back, unless somebody gave it another one meanwhile. */
export function unchar({ mesh, before, after }: Charred): void {
	looks.delete(mesh);
	if (mesh.material === after) mesh.material = before;
}

