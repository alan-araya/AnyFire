// Every AnyFire node is known from the moment it is created, without holding on to it: adding it to
// the scene is all it takes to burn, and removing it (or whatever carries it) is all it takes to
// put it away.
import type { Mesh, Object3D } from 'three';
import type { AnyFireServer } from './server.js';

export interface Joined extends Object3D {
	/** @internal The server of the scene it is in. */
	_server: AnyFireServer | null;
	/** @internal It has just become part of the scene. */
	_enter(server: AnyFireServer): void;
	/** @internal It is no longer part of it. */
	_leave(): void;
}

const nodes = new Set<WeakRef<Joined>>();
const gone = new FinalizationRegistry<WeakRef<Joined>>((ref) => nodes.delete(ref));

export function register(node: Joined): void {
	const ref = new WeakRef(node);
	nodes.add(ref);
	gone.register(node, ref);
}

/** Calls `_enter` and `_leave` on the nodes that came or went since the last time. */
export function settle(server: AnyFireServer): void {
	for (const ref of nodes) {
		const node = ref.deref();
		if (!node || (node._server !== null && node._server !== server)) continue;
		let top: Object3D = node;
		while (top.parent) top = top.parent;
		const here = top === server.scene;
		if (here && node._server === null) node._enter(server);
		else if (!here && node._server === server) node._leave();
	}
}

export function leaveAll(server: AnyFireServer): void {
	for (const ref of nodes) {
		const node = ref.deref();
		if (node?._server === server) node._leave();
	}
}

/** The node and everything above it are visible. */
export function visible(node: Object3D): boolean {
	for (let n: Object3D | null = node; n; n = n.parent) if (!n.visible) return false;
	return true;
}

/**
 * Takes an object out of the scene for good: a torch that burned out, a crate that is gone. three.js keeps
 * what it prepared to draw a mesh until the mesh says goodbye, and a long game would pile it up. Geometry,
 * materials and textures stay: other objects may be using them.
 */
export function discard(o: Object3D): void {
	o.removeFromParent();
	o.traverse((m) => { if ((m as Mesh).isMesh) (m as Mesh).dispose(); });
}

/** What `clone()` has to take along, besides what three.js copies. */
export function copyProps<T extends object>(to: T, from: T, names: object): void {
	for (const k of Object.keys(names) as (keyof T)[]) {
		const v = from[k];
		to[k] = Array.isArray(v) ? [...v] as T[keyof T] : v;
	}
}
