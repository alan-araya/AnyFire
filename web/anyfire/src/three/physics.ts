// three.js has no physics engine. AnyFire needs very little from one: what a jet or a fireball
// hits, where the ground is, and something to push. Give it the solid objects of the scene
// (`server.solids`), or an adapter for the engine that your game uses. There is one ready for
// Rapier: see ../rapier.ts.
import { type Intersection, type Mesh, type Object3D, Raycaster, Vector3 } from 'three';

export interface Hit {
	point: Vector3;
	normal: Vector3;
	/** Metres from the start of the ray. */
	distance: number;
	object: Object3D | null;
	/** The body in the physics engine, if there is one. */
	body?: unknown;
}

export interface PhysicsAdapter {
	/** The first solid between two points. `fixed`: only things that never move (the ground, walls). */
	raycast(from: Vector3, to: Vector3, mask: number, fixed?: boolean): Hit | null;
	/**
	 * Pushes the loose bodies around a point. `impulse`: N·s per kg at the centre, less towards the
	 * edge. Calls `touched` for each object it reaches, with the strength there (0..1).
	 */
	blast?(at: Vector3, radius: number, impulse: number, mask: number, touched: (object: Object3D, power: number) => void): void;
	/**
	 * Throws a piece as a loose body, and calls `gone` when its `life` (s) is over. Without it the
	 * piece follows a simple arc and stops at the ground.
	 */
	throw?(piece: Object3D, velocity: Vector3, spin: Vector3, mass: number, life: number, gone: () => void): void;
}

const ray = new Raycaster();
const way = new Vector3();

/** The meshes in sight that the ray goes through (sprites, lines and points are not solid). */
function cross(o: Object3D, out: Intersection[]): Intersection[] {
	if (!o.visible) return out;
	if ((o as Mesh).isMesh && o.layers.test(ray.layers)) o.raycast(ray, out);
	for (const c of o.children) cross(c, out);
	return out;
}

/** Without a physics engine: rays against the meshes of a list of objects. */
export class SceneSolids implements PhysicsAdapter {
	/** What stops a jet and a fireball. Their children count. */
	list: Object3D[] = [];
	/** Height of a flat floor below everything (null: there is none, besides what is in the list). */
	ground: number | null = null;

	raycast(from: Vector3, to: Vector3, mask: number): Hit | null {
		way.subVectors(to, from);
		let far = way.length();
		if (far < 1e-6) return null;
		way.divideScalar(far);
		let best: Hit | null = null;
		if (this.ground !== null && from.y >= this.ground && to.y < this.ground) {
			far = (this.ground - from.y) / way.y;
			best = { point: from.clone().addScaledVector(way, far), normal: new Vector3(0, 1, 0), distance: far, object: null };
		}
		if (!this.list.length) return best;
		ray.set(from, way);
		ray.far = far;
		ray.layers.mask = mask | 0;
		const hit = this.list.flatMap((o) => cross(o, [])).reduce<Intersection | null>((a, b) => (a && a.distance <= b.distance ? a : b), null);
		if (!hit) return best;
		const normal = new Vector3(0, 1, 0);
		if (hit.normal) normal.copy(hit.normal).transformDirection(hit.object.matrixWorld);
		if (normal.dot(way) > 0) normal.negate();
		return { point: hit.point.clone(), normal, distance: hit.distance, object: hit.object };
	}
}
