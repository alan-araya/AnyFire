import { AdditiveBlending, type Material, Mesh, MeshBasicNodeMaterial, Object3D, Vector3 } from 'three/webgpu';
import { positionWorld, uniform, vec4 } from 'three/tsl';
import { ANY_FIRE_EMBERS_DEFAULTS, type AnyFireEmbersProps } from '../generated/nodes.js';
import { toLinear } from '../core/profile.js';
import type { AnyFire } from './any-fire.js';
import { copyProps, discard, type Joined, register } from './registry.js';
import type { AnyFireServer } from './server.js';
import { draw, type Node } from './tsl.js';

const GLOW = 'AnyFire embers';

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export interface AnyFireEmbers extends Omit<AnyFireEmbersProps, 'fire'> {
	/** The fire it follows. */
	fire: AnyFire | null;
}

/**
 * Makes meshes glow with a fire: coals, burnt logs, runes, the wax of a candle. Each mesh is drawn
 * once more, adding light, whatever its own material is; the glow comes up with the fire and cools
 * down slowly when it goes out.
 *
 *     scene.add(new AnyFireEmbers({ fire, meshes: [logs, ash], energy: 5 }));
 */
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export class AnyFireEmbers extends Object3D implements Joined {
	/** @internal */
	_server: AnyFireServer | null = null;

	private readonly u = {
		energy: uniform(4), strength: uniform(0), noiseSize: uniform(0.05), noiseAmount: uniform(1), coverage: uniform(0.5), speed: uniform(0.5), centre: uniform(new Vector3()), falloff: uniform(0),
	};
	private readonly tint = uniform(new Vector3());
	private readonly clock = uniform(0);
	private readonly material: MeshBasicNodeMaterial;
	private readonly layers3d: Mesh[] = [];
	private heat = 0;

	constructor(options: Partial<Omit<AnyFireEmbersProps, 'fire'>> & { fire?: AnyFire | null } = {}) {
		super();
		Object.assign(this, { ...ANY_FIRE_EMBERS_DEFAULTS, meshes: [] }, options);
		this.name = 'AnyFireEmbers';
		const m = this.material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false });
		m.name = 'AnyFire embers';
		m.polygonOffset = true;
		m.polygonOffsetFactor = m.polygonOffsetUnits = -1;
		m.colorNode = vec4((this.tint as Node).mul(draw('emberGlow', { ...this.u, at: positionWorld, time: this.clock })), 1);
		register(this);
	}

	/** @internal */
	_enter(server: AnyFireServer): void {
		this._server = server;
		server._join(this);
		const list: Mesh[] = [];
		for (const o of this.meshes) o.traverse((m) => { if ((m as Mesh).isMesh && m.name !== GLOW) list.push(m as Mesh); });
		for (const m of list) {
			// the same geometry again, on top of the mesh, following it wherever it goes
			const glow = new Mesh(m.geometry, this.material as unknown as Material);
			glow.name = GLOW;
			glow.raycast = () => {};
			m.add(glow);
			this.layers3d.push(glow);
		}
	}

	/** @internal */
	_leave(): void {
		for (const m of this.layers3d) discard(m);
		this.layers3d.length = 0;
		this._server?._part(this);
		this._server = null;
	}

	/** @internal */
	_tick(server: AnyFireServer, delta: number): void {
		const { fire, u } = this;
		if (!fire) return;
		const want = fire.emitting ? Math.min(Math.max(fire.intensity, 0), 1) : 0;
		this.heat += (want - this.heat) * (1 - Math.exp(-delta * (want > this.heat ? 1.5 : 2.5 / this.coolTime)));
		for (const m of this.layers3d) m.visible = this.heat > 0.002;
		if (this.heat <= 0.002) return;
		const [r, g, b] = this.color;
		this.tint.value.set(toLinear(r), toLinear(g), toLinear(b));
		this.clock.value = server.time;
		u.strength.value = this.heat;
		for (const k of ['energy', 'noiseSize', 'noiseAmount', 'coverage', 'speed', 'falloff'] as const) u[k].value = this[k];
		if (this.falloff > 0) u.centre.value.setFromMatrixPosition(fire.matrixWorld);
	}

	override dispose(): void {
		this.removeFromParent();
		if (this._server) this._leave();
		this.material.dispose();
	}

	/** (It follows the same fire and the same meshes: point the copy at others.) */
	override copy(source: this, recursive?: boolean): this {
		super.copy(source, recursive);
		copyProps(this, source, ANY_FIRE_EMBERS_DEFAULTS);
		return this;
	}
}
