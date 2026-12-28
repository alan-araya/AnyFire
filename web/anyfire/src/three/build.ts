// Turns the trees of nodes that come out of Godot (shared/*.json) into objects of three.js.
import { type Object3D, Group, Matrix4, Vector3 } from 'three';
import { PREFABS, type PrefabName } from '../generated/prefabs.js';
import { AnyFire } from './any-fire.js';
import { AnyFireExplosiveBarrel } from './barrel.js';
import { AnyFireBurnable } from './burnable.js';
import { AnyFireCollider } from './collider.js';
import { AnyFireEmbers } from './embers.js';
import { AnyFireExplosion } from './explosion.js';
import { AnyFireProjectile } from './projectile.js';
import type { AnyFireServer } from './server.js';
import type { NodeData } from './types.js';
import { AnyFireWind } from './wind.js';

type Props = Record<string, unknown>;
type Maker = (props: Props, data: NodeData, server: AnyFireServer) => Object3D;

/** The nodes of the package, by the name they have in Godot. */
export const MAKERS: Record<string, Maker> = {
	AnyFire: (p) => new AnyFire(p),
	AnyFireBurnable: (p) => new AnyFireBurnable(p),
	AnyFireCollider: (p) => new AnyFireCollider(p),
	AnyFireWind: (p) => new AnyFireWind(p),
	AnyFireExplosion: (p) => new AnyFireExplosion(p),
	AnyFireProjectile: (p) => new AnyFireProjectile(p),
	AnyFireExplosiveBarrel: (p) => new AnyFireExplosiveBarrel(p),
	// (who they follow is known once the whole tree is there)
	AnyFireEmbers: ({ fire: _f, meshes: _m, ...p }) => new AnyFireEmbers(p),
};

export interface BuildOptions {
	/** URL of a model that is not part of the package. */
	model?: (path: string) => string;
	/** Makes the nodes that the package does not know. Null: a plain group. */
	make?: (data: NodeData, server: AnyFireServer) => Object3D | null | Promise<Object3D | null>;
}

const PROPS = 'addons/anyfire/props/';

function place(o: Object3D, d: NodeData): void {
	if (d.basis) {
		new Matrix4().makeBasis(...(d.basis.map((c) => new Vector3(...c)) as [Vector3, Vector3, Vector3])).decompose(o.position, o.quaternion, o.scale);
	}
	if (d.position) o.position.set(...d.position);
	if (d.quaternion) o.quaternion.set(...d.quaternion);
	if (d.scale) o.scale.set(...d.scale);
}

/** A path like "../Model/Logs", from a node. */
function find(from: Object3D, path: string): Object3D | null {
	let at: Object3D | null = from;
	for (const step of path.split('/')) {
		if (!at) return null;
		if (step === '.' || step === '') continue;
		at = step === '..' ? at.parent : (at.children.find((c) => c.name === step) ?? null);
	}
	return at;
}

async function grow(d: NodeData, server: AnyFireServer, o: BuildOptions, late: (() => void)[]): Promise<Object3D> {
	let node: Object3D | null = null;
	if (d.model) {
		node = await server.assets.model(d.model.startsWith(PROPS) ? 'models/' + d.model.slice(PROPS.length) : (o.model?.(d.model) ?? d.model));
	} else if (d.prefab) node = await grow((PREFABS as Record<string, NodeData>)[d.prefab]!, server, o, late);
	else if (d.type && MAKERS[d.type]) node = MAKERS[d.type]!({ ...d.props }, d, server);
	else node = (await o.make?.(d, server)) ?? null;
	node ??= new Group();
	node.name = d.name;
	if (d.meta) Object.assign(node.userData, d.meta);
	place(node, d);
	// (these two make their own parts)
	const parts = node instanceof AnyFireExplosion || node instanceof AnyFireProjectile ? [] : (d.children ?? []).filter((c) => c.type !== 'CollisionShape3D');
	const made = await Promise.all(parts.map(async (c) => {
		// no type of its own: something inside a model that the scene changes
		if (!c.type && !c.model && !c.prefab && !c.object) {
			const inner = node!.getObjectByName(c.name);
			if (inner && c.props?.['cast_shadow'] === 0) inner.traverse((m) => { m.castShadow = false; });
			return null;
		}
		return grow(c, server, o, late);
	}));
	for (const c of made) if (c) node.add(c);
	if (node instanceof AnyFireEmbers) {
		const embers = node;
		late.push(() => {
			embers.fire = find(embers, String(d.props?.['fire'] ?? '')) as AnyFire | null;
			embers.meshes = ((d.props?.['meshes'] as string[] | undefined) ?? []).map((p) => find(embers, p)).filter((m) => m !== null);
		});
	}
	return node;
}

/** Builds a tree of nodes. The models are loaded once and shared. */
export async function build(data: NodeData, server: AnyFireServer, options: BuildOptions = {}): Promise<Object3D> {
	const late: (() => void)[] = [];
	const root = await grow(data, server, options, late);
	for (const f of late) f();
	return root;
}

/** What `server.prefab()` gives: the object to add to the scene, with its fires at hand. */
export type Prefab<T extends Object3D = Object3D> = T & {
	/** The (first) fire in it. */
	fire: AnyFire;
	fires: AnyFire[];
};

/** The prefabs that are more than a model with a fire. */
export interface PrefabNodes {
	explosion: AnyFireExplosion;
	fireball: AnyFireProjectile;
	explosive_barrel: AnyFireExplosiveBarrel;
}
export type PrefabOf<N extends PrefabName> = Prefab<N extends keyof PrefabNodes ? PrefabNodes[N] : Object3D>;

export async function buildPrefab<N extends PrefabName>(name: N, server: AnyFireServer): Promise<PrefabOf<N>> {
	const data = (PREFABS as Record<string, NodeData>)[name];
	if (!data) throw new Error(`AnyFire: there is no prefab called "${name}". Try ${Object.keys(PREFABS).join(', ')}.`);
	const root = (await build(data, server)) as PrefabOf<N>;
	const fires: AnyFire[] = [];
	root.traverse((n) => { if (n instanceof AnyFire) fires.push(n); });
	(root as { fire?: AnyFire }).fire ??= fires[0]!;
	root.fires = fires;
	return root;
}

export type { PrefabName };
