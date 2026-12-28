// All the sparks of the scene, in one draw call.
import { AdditiveBlending, DataTexture, DoubleSide, FloatType, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial, type Object3D, PlaneGeometry, RGBAFormat } from 'three/webgpu';
import { cameraPosition, cameraProjectionMatrix, cameraViewMatrix, float, instanceIndex, ivec2, positionGeometry, screenSize, select, texture, textureLoad, uv, varying, vec4 } from 'three/tsl';
import { SPARKS_PER_ROW, type SparkPool } from '../core/sparks.js';
import { CpuSparks } from '../core/sparks-cpu.js';
import { discard } from './registry.js';
import { draw, wrapTexture, type Node } from './tsl.js';

export class SparkView {
	readonly pool: SparkPool | CpuSparks;
	/** The picture of the ones that the CPU moves. */
	private readonly sent: DataTexture | null = null;
	readonly mesh: Mesh<InstancedBufferGeometry, MeshBasicNodeMaterial>;

	constructor(pool: SparkPool | CpuSparks, parent: Object3D) {
		this.pool = pool;
		if (pool instanceof CpuSparks) this.sent = new DataTexture(pool.picture as never, SPARKS_PER_ROW * 4, pool.rows, RGBAFormat, FloatType);
		const plane = new PlaneGeometry(1, 1);
		const g = new InstancedBufferGeometry();
		g.index = plane.index;
		g.setAttribute('position', plane.getAttribute('position'));
		g.setAttribute('uv', plane.getAttribute('uv'));
		g.instanceCount = 0;
		const material = new MeshBasicNodeMaterial({ side: DoubleSide, transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false });
		material.name = 'AnyFire sparks';
		const picture: Node = texture(this.sent ?? wrapTexture((pool as SparkPool).picture));
		const i: Node = (instanceIndex as Node).toInt();
		const at = (k: number): Node => (textureLoad as Node)(picture, ivec2(i.mod(SPARKS_PER_ROW).mul(4).add(k), i.div(SPARKS_PER_ROW)));
		const place = at(0).toVar();
		const motion = at(1).toVar();
		const pixel = (float(1.4) as Node).div((screenSize as Node).y.mul((cameraProjectionMatrix as Node).element(1).y));
		const corner = draw('sparkCorner', {
			corner: positionGeometry.xy, centre: place.xyz, vel: motion.xyz, left: place.w, size: motion.w, camera: cameraPosition, pixel, stretch: float(0.02),
		}).toVar();
		const seen = (cameraProjectionMatrix as Node).mul((cameraViewMatrix as Node).mul(vec4(corner.xyz, 1)));
		// the dead ones go behind the far plane
		material.vertexNode = select(place.w.greaterThan(0), seen, vec4(0, 0, 2, 1)) as never;
		material.colorNode = vec4((varying(at(2).xyz.mul(corner.w)) as Node).mul(draw('sparkShape', { uv: uv() })), 1);
		this.mesh = new Mesh(g, material);
		this.mesh.name = 'AnyFire sparks';
		this.mesh.frustumCulled = false;
		this.mesh.raycast = () => {};
		this.mesh.visible = false;
		this.mesh.renderOrder = 1;
		parent.add(this.mesh);
	}

	/** `warm`: draw it even if there is nothing to see, so that its program is ready. */
	update(warm: boolean): void {
		this.mesh.geometry.instanceCount = Math.max(this.pool.top, warm ? 1 : 0);
		this.mesh.visible = this.pool.top > 0 || warm;
		if (!(this.pool instanceof CpuSparks) || !this.pool.moved) return;
		this.pool.moved = false;
		this.sent!.needsUpdate = true;
	}

	dispose(): void {
		discard(this.mesh);
		this.mesh.geometry.dispose();
		this.mesh.material.dispose();
		this.sent?.dispose();
	}
}
