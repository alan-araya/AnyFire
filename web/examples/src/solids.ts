// A física das cenas de exemplo, no Rapier: os corpos vêm do Godot, com as mesmas formas e massas.
import RAPIER from '@dimforge/rapier3d-compat';
import { type AnyFireExplosiveBarrel, type NodeData } from 'anyfire';
import { RapierPhysics } from 'anyfire/rapier';
import { type Mesh, type Object3D, Quaternion, Vector3 } from 'three/webgpu';
import type { World } from './world.js';

type Shape = { type: string; size?: [number, number, number]; radius?: number; height?: number };

function collider(shape: Shape): RAPIER.ColliderDesc {
	switch (shape.type) {
		case 'BoxShape3D': return RAPIER.ColliderDesc.cuboid(...(shape.size ?? [1, 1, 1]).map((x) => x / 2) as [number, number, number]);
		case 'CylinderShape3D': return RAPIER.ColliderDesc.cylinder((shape.height ?? 2) / 2, shape.radius ?? 0.5);
		// (o chão sem fim do Godot)
		default: return RAPIER.ColliderDesc.cuboid(400, 5, 400).setTranslation(0, -5, 0);
	}
}

export class Solids extends RapierPhysics {
	static async create(): Promise<Solids> {
		await RAPIER.init();
		return new Solids(RAPIER, new RAPIER.World({ x: 0, y: -9.8, z: 0 }));
	}

	/** Um corpo com as formas que o nó do Godot tem. */
	body(object: Object3D, data: NodeData): void {
		object.updateWorldMatrix(true, false);
		const [p, q] = [new Vector3(), new Quaternion()];
		object.matrixWorld.decompose(p, q, new Vector3());
		const loose = data.type !== 'StaticBody3D';
		const body = this.world.createRigidBody((loose ? RAPIER.RigidBodyDesc.dynamic().setLinearDamping(0.1).setAngularDamping(0.1) : RAPIER.RigidBodyDesc.fixed()).setTranslation(p.x, p.y, p.z).setRotation(q));
		for (const c of data.children ?? []) {
			const shape = c.props?.['shape'] as Shape | undefined;
			if (c.type !== 'CollisionShape3D' || !shape) continue;
			const desc = collider(shape);
			if (c.position) desc.setTranslation(...c.position);
			if (loose) desc.setMass((data.props?.['mass'] as number | undefined) ?? 1).setFriction(1);
			this.world.createCollider(desc, body);
		}
		this.link(body, object);
	}

	barrel(b: AnyFireExplosiveBarrel): void {
		this.body(b, { name: 'Barril', type: 'RigidBody3D', props: { mass: 18 }, children: [{ name: 'Forma', type: 'CollisionShape3D', position: [0, 0.44, 0], props: { shape: { type: 'CylinderShape3D', height: 0.88, radius: 0.29 } } }] });
		// quando explode, o corpo vai junto
		b.addEventListener('exploded', () => { this.remove(b); });
	}

	/** Os corpos da cena, e a malha exata do que se mira (`exact`). */
	fill(world: World, exact: Object3D[] = []): void {
		for (const { object, data } of world.bodies) this.body(object, data);
		world.root.traverse((o) => { if ('isAnyFireExplosiveBarrel' in o) this.barrel(o as AnyFireExplosiveBarrel); });
		for (const root of exact) {
			root.updateWorldMatrix(true, true);
			root.traverse((o) => {
				const m = o as Mesh;
				if (!m.isMesh || m.name.startsWith('AnyFire')) return;
				const p = m.geometry.getAttribute('position');
				const at = new Float32Array(p.count * 3);
				const v = new Vector3();
				for (let i = 0; i < p.count; i++) v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld).toArray(at, i * 3);
				const index = m.geometry.index ? Uint32Array.from(m.geometry.index.array) : Uint32Array.from({ length: p.count }, (_, i) => i);
				const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
				this.world.createCollider(RAPIER.ColliderDesc.trimesh(at, index), body);
				this.link(body, m);
			});
		}
	}
}

