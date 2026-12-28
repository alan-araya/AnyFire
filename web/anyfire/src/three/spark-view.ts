// All the sparks of the scene, in one draw call.
import { AdditiveBlending, DoubleSide, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial, type Object3D, PlaneGeometry } from 'three/webgpu';
import { cameraPosition, cameraProjectionMatrix, cameraViewMatrix, float, instanceIndex, ivec2, positionGeometry, screenSize, select, texture, textureLoad, uv, varying, vec4 } from 'three/tsl';
import { SPARKS_PER_ROW, type SparkPool } from '../core/sparks.js';
import { draw, wrapTexture, type Node } from './tsl.js';

export class SparkView {
	readonly pool: SparkPool;
	readonly mesh: Mesh<InstancedBufferGeometry, MeshBasicNodeMaterial>;

	constructor(pool: SparkPool, parent: Object3D) {
		this.pool = pool;
		const plane = new PlaneGeometry(1, 1);
		const g = new InstancedBufferGeometry();
		g.index = plane.index;
		g.setAttribute('position', plane.getAttribute('position'));
		g.setAttribute('uv', plane.getAttribute('uv'));
		g.instanceCount = 0;
		const material = new MeshBasicNodeMaterial({ side: DoubleSide, transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false });
		material.name = 'AnyFire sparks';
		const picture: Node = texture(wrapTexture(pool.picture));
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
		this.mesh.visible = false;
		this.mesh.renderOrder = 1;
		parent.add(this.mesh);
	}

	/** `warm`: draw it even if there is nothing to see, so that its program is ready. */
	update(warm: boolean): void {
		this.mesh.geometry.instanceCount = Math.max(this.pool.top, warm ? 1 : 0);
		this.mesh.visible = this.pool.top > 0 || warm;
	}

	dispose(): void {
		this.mesh.removeFromParent();
		this.mesh.geometry.dispose();
		this.mesh.material.dispose();
	}
}
