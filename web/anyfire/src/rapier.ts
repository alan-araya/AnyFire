// Adapter for the Rapier physics engine (@dimforge/rapier3d-compat or @dimforge/rapier3d). Copy it as
// a starting point for any other engine: PhysicsAdapter has three functions, and two are optional.
//
//     import RAPIER from '@dimforge/rapier3d-compat';
//     import { RapierPhysics } from 'anyfire/rapier';
//
//     await RAPIER.init();
//     const physics = new RapierPhysics(RAPIER, new RAPIER.World({ x: 0, y: -9.81, z: 0 }));
//     const server = new AnyFireServer(renderer, scene, camera, { physics });
//     physics.link(crateBody, crate);       // the crate moves with its body
//     ...
//     physics.step(delta);                  // once per frame, before server.update()
import type RAPIER from '@dimforge/rapier3d-compat';
import { Box3, Matrix4, type Object3D, Quaternion, Vector3 } from 'three';
import type { Hit, PhysicsAdapter } from './three/physics.js';

type Engine = typeof RAPIER;
type Body = RAPIER.RigidBody;
type World = RAPIER.World;

interface Link { body: Body; object: Object3D; at: Vector3; turn: Quaternion; until: number; gone?: () => void }

const DT = 1 / 60;
const v = new Vector3();
const q = new Quaternion();
const one = new Vector3(1, 1, 1);
const m = new Matrix4();
const back = new Matrix4();

export class RapierPhysics implements PhysicsAdapter {
	readonly engine: Engine;
	readonly world: World;
	private readonly links = new Map<number, Link>();
	private time = 0;
	private owed = 0;
	private seen = -1;

	constructor(engine: Engine, world: World) {
		this.engine = engine;
		this.world = world;
	}

	/** Ties an object to a body: the object follows it, and whoever hits the body finds the object. */
	link(body: Body, object: Object3D): void {
		const p = body.translation();
		const r = body.rotation();
		this.links.set(body.handle, { body, object, at: new Vector3(p.x, p.y, p.z), turn: new Quaternion(r.x, r.y, r.z, r.w), until: Infinity });
	}

	/** Unties the object of a body, and takes the body out of the world. */
	remove(object: Object3D): void {
		for (const [handle, l] of this.links) {
			if (l.object !== object) continue;
			this.links.delete(handle);
			this.world.removeRigidBody(l.body);
		}
	}

	/**
	 * Moves the world in steps of 1/60 s and takes the objects along, smoothly at any frame rate. If
	 * your game steps the world by itself, call `sync()` instead.
	 */
	step(delta: number): void {
		this.owed = Math.min(this.owed + delta, 0.1);
		while (this.owed >= DT) {
			this.owed -= DT;
			for (const l of this.links.values()) {
				const p = l.body.translation();
				const r = l.body.rotation();
				l.at.set(p.x, p.y, p.z);
				l.turn.set(r.x, r.y, r.z, r.w);
			}
			this.world.timestep = DT;
			this.world.step();
		}
		this.time += delta;
		this.place(this.owed / DT);
	}

	/** Puts the objects where their bodies are. Once per frame, if your game steps the world by itself. */
	sync(): void {
		// (nobody says how much time went by, and the pieces of a barrel are there only for a while)
		const now = performance.now() / 1000;
		if (this.seen >= 0) this.time += Math.min(now - this.seen, 0.1);
		this.seen = now;
		this.place(1);
	}

	/** `ahead`: 0 where they were before the last step, 1 where they are now. */
	private place(ahead: number): void {
		for (const [handle, l] of this.links) {
			if (this.time > l.until) {
				this.links.delete(handle);
				this.world.removeRigidBody(l.body);
				l.gone?.();
				continue;
			}
			if (l.body.isFixed()) continue;
			const p = l.body.translation();
			const r = l.body.rotation();
			m.compose(v.set(p.x, p.y, p.z).lerp(l.at, 1 - ahead), q.set(r.x, r.y, r.z, r.w).slerp(l.turn, 1 - ahead), one);
			const { object } = l;
			if (object.parent) m.premultiply(back.copy(object.parent.matrixWorld).invert());
			m.decompose(object.position, object.quaternion, v);
		}
	}

	raycast(from: Vector3, to: Vector3, mask: number, fixed = false): Hit | null {
		const { engine, world } = this;
		const way = new Vector3().subVectors(to, from);
		const far = way.length();
		if (far < 1e-6) return null;
		way.divideScalar(far);
		const flags = engine.QueryFilterFlags.EXCLUDE_SENSORS | (fixed ? engine.QueryFilterFlags.ONLY_FIXED : 0);
		const hit = world.castRayAndGetNormal(new engine.Ray(from, way), far, true, flags, groups(mask));
		if (!hit) return null;
		const body = hit.collider.parent();
		return {
			point: from.clone().addScaledVector(way, hit.timeOfImpact), normal: new Vector3(hit.normal.x, hit.normal.y, hit.normal.z), distance: hit.timeOfImpact,
			object: (body && this.links.get(body.handle)?.object) ?? null, body,
		};
	}

	blast(at: Vector3, radius: number, impulse: number, mask: number, touched: (object: Object3D, power: number) => void): void {
		const { engine, world } = this;
		const found = new Set<Body>();
		world.intersectionsWithShape(at, { x: 0, y: 0, z: 0, w: 1 }, new engine.Ball(radius), (c) => {
			const b = c.parent();
			if (b?.isDynamic()) found.add(b);
			return true;
		}, engine.QueryFilterFlags.ONLY_DYNAMIC, groups(mask));
		const random = () => (Math.random() - 0.5) * 0.3;
		for (const b of found) {
			const p = b.translation();
			const to = new Vector3(p.x, p.y, p.z).sub(at);
			const k = Math.min(Math.max(1 - to.length() / radius, 0.05), 1);
			// (whoever is told may be gone when it comes back)
			const link = this.links.get(b.handle);
			if (link) touched(link.object, k);
			if (link && this.links.get(b.handle) !== link) continue;
			to.y += 0.8;
			to.normalize().multiplyScalar(impulse * k * b.mass());
			// (a little off its middle: it tumbles)
			b.applyImpulseAtPoint(to, { x: p.x + random(), y: p.y + random(), z: p.z + random() }, true);
		}
	}

	throw(piece: Object3D, velocity: Vector3, spin: Vector3, mass: number, life: number, gone: () => void): void {
		const { engine, world } = this;
		const scale = new Vector3();
		piece.updateWorldMatrix(true, true);
		piece.matrixWorld.decompose(v, q, scale);
		// a box around it, on its own axes
		m.copy(piece.matrixWorld).invert();
		const box = new Box3();
		piece.traverse((o) => {
			const g = (o as { geometry?: { boundingBox: Box3 | null; computeBoundingBox(): void } }).geometry;
			if (!g) return;
			if (!g.boundingBox) g.computeBoundingBox();
			box.union(g.boundingBox!.clone().applyMatrix4(new Matrix4().multiplyMatrices(m, o.matrixWorld)));
		});
		const half = box.getSize(new Vector3()).multiply(scale).multiplyScalar(0.5).max(new Vector3(0.015, 0.015, 0.015));
		const c = box.getCenter(new Vector3()).multiply(scale);
		const body = world.createRigidBody(engine.RigidBodyDesc.dynamic().setTranslation(v.x, v.y, v.z).setRotation(q).setLinvel(velocity.x, velocity.y, velocity.z).setAngvel(spin));
		// (the pieces fly through each other: they only find the solid things of the scene)
		world.createCollider(engine.ColliderDesc.cuboid(half.x, half.y, half.z).setTranslation(c.x, c.y, c.z).setMass(mass).setCollisionGroups(0x8000_7fff), body);
		this.link(body, piece);
		const link = this.links.get(body.handle)!;
		link.until = this.time + life;
		link.gone = gone;
	}
}

/** A mask of layers as Rapier takes it: what the query belongs to, and what it looks for. */
const groups = (mask: number): number | undefined => (mask === 0xffffffff || mask === -1 ? undefined : (((0xffff << 16) | (mask & 0xffff)) >>> 0));
