// The picture of a simulated box: a ray march inside a plain box mesh, reading the textures of the
// solver directly. Being an ordinary transparent material, it works with any camera and any light.
import { BackSide, BoxGeometry, Mesh, MeshBasicNodeMaterial, Vector3 } from 'three/webgpu';
import {
	cameraPosition, cameraProjectionMatrix, cameraWorldMatrix, modelWorldMatrixInverse, positionGeometry, positionView, screenCoordinate, select, texture, texture3D,
	uniform, varying, vec4,
} from 'three/tsl';
import type { Volume } from '../core/volume.js';
import { AnyFireProfile, T_MAX } from '../core/profile.js';
import { draw, premultiplied, rampTexture, sceneViewZ, wrapTexture, type Node } from './tsl.js';

const box = new BoxGeometry(1, 1, 1);

export class VolumeView {
	readonly volume: Volume;
	readonly mesh: Mesh<BoxGeometry, MeshBasicNodeMaterial>;
	readonly u = {
		boxSize: uniform(new Vector3(1, 1, 1)), cell: uniform(0.02), tMax: uniform(T_MAX), brightness: uniform(2.2), flameDensity: uniform(16), smokeDensity: uniform(6),
		smokeColor: uniform(new Vector3(0.02, 0.02, 0.02)), smokeGlow: uniform(1), holdHue: uniform(0.18), reaction: uniform(new Vector3()),
		sunDirection: uniform(new Vector3(0, 1, 0)), sunLight: uniform(new Vector3()), ambient: uniform(new Vector3(0.01, 0.01, 0.01)), maxSteps: uniform(96, 'int'),
		stepScale: uniform(1), soften: uniform(0), dither: uniform(0), nearFade: uniform(0.1), trail: uniform(new Vector3()), opacity: uniform(1),
	};
	private ramp: Node = texture(rampTexture(AnyFireProfile.from('campfire')));

	constructor(volume: Volume) {
		this.volume = volume;
		const { u } = this;
		const size: Node = u.boxSize;
		// metres, on the axes of the box, from its corner
		const at: Node = (varying(positionGeometry.add(0.5)) as Node).mul(size);
		const inverse: Node = modelWorldMatrixInverse;
		const eye: Node = inverse.mul(vec4(cameraPosition, 1)).xyz.add(0.5).mul(size);
		const way = at.sub(eye);
		const reach = way.length();
		const z = sceneViewZ();
		// an orthographic camera throws parallel rays
		const flat = (cameraProjectionMatrix as Node).element(3).w.greaterThan(0.5);
		const ahead = inverse.mul(vec4((cameraWorldMatrix as Node).element(2).xyz.negate(), 0)).xyz.mul(size).normalize();
		const flame = draw('volumeMarch', {
			...u,
			eye: select(flat, at.sub(ahead.mul(1000)), eye),
			dir: select(flat, ahead, way.div(reach)),
			// same ray: distances scale with the view depth
			tScene: select(flat, positionView.z.sub(z).add(1000), reach.mul(z).div(positionView.z)),
			frag: screenCoordinate.xy,
			gas: texture3D(wrapTexture(volume.gas) as never), lightField: texture3D(wrapTexture(volume.light) as never),
			blocks: texture3D(wrapTexture(volume.blocks) as never), shade: texture3D(wrapTexture(volume.shade) as never), ramp: this.ramp,
		});
		const material = new MeshBasicNodeMaterial({ side: BackSide, depthTest: false });
		premultiplied(material);
		material.colorNode = flame.mul(u.opacity);
		material.name = 'AnyFire volume';
		this.mesh = new Mesh(box, material);
		this.mesh.name = 'AnyFire volume';
		this.mesh.matrixAutoUpdate = false;
		this.mesh.visible = false;
	}

	/** What a profile says about the look. `s`: size of the fire. */
	dress(p: AnyFireProfile, s: number, steps: number, linear: (c: readonly number[]) => Vector3): void {
		const { u } = this;
		this.ramp.value = rampTexture(p);
		u.maxSteps.value = steps;
		u.brightness.value = p.brightness;
		u.flameDensity.value = p.flameDensity / s;
		u.smokeDensity.value = p.smokeDensity / s;
		u.smokeColor.value.copy(linear(p.smokeColor));
		u.smokeGlow.value = p.smokeGlow;
		u.holdHue.value = p.holdHue;
		u.reaction.value.copy(linear(p.reactionColor)).multiplyScalar(p.reactionLight / s);
	}

	dispose(): void {
		this.mesh.removeFromParent();
		this.mesh.material.dispose();
	}
}
