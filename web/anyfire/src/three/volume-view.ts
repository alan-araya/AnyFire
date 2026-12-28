// The picture of a simulated box: a ray march inside a plain box mesh, reading the textures of the
// solver directly. Being an ordinary transparent material, it works with any camera and any light.
//
// All the boxes share one material: what is particular to each is read when it is drawn. A fire that
// is lit in the middle of a game has no shader to wait for.
import { BackSide, BoxGeometry, Mesh, MeshBasicNodeMaterial, type Object3D, type Texture, Vector3 } from 'three/webgpu';
import {
	cameraPosition, cameraProjectionMatrix, cameraWorldMatrix, modelWorldMatrixInverse, positionGeometry, positionView, screenCoordinate, select, texture, texture3D,
	uniform, varying, vec4,
} from 'three/tsl';
import type { Volume } from '../core/volume.js';
import { AnyFireProfile, T_MAX } from '../core/profile.js';
import { draw, noVolume, premultiplied, rampTexture, sceneViewZ, wrapTexture, type Node } from './tsl.js';

const box = new BoxGeometry(1, 1, 1);
const views = new WeakMap<Object3D, VolumeView>();

const looks = () => ({
	boxSize: { value: new Vector3(1, 1, 1) }, cell: { value: 0.02 }, tMax: { value: T_MAX }, brightness: { value: 2.2 }, flameDensity: { value: 16 }, smokeDensity: { value: 6 },
	smokeColor: { value: new Vector3(0.02, 0.02, 0.02) }, smokeGlow: { value: 1 }, holdHue: { value: 0.18 }, reaction: { value: new Vector3() },
	sunDirection: { value: new Vector3(0, 1, 0) }, sunLight: { value: new Vector3() }, ambient: { value: new Vector3(0.01, 0.01, 0.01) }, maxSteps: { value: 96 },
	stepScale: { value: 1 }, soften: { value: 0 }, dither: { value: 0 }, nearFade: { value: 0.1 }, trail: { value: new Vector3() }, opacity: { value: 1 },
});

let shared: MeshBasicNodeMaterial | null = null;
function material(): MeshBasicNodeMaterial {
	if (shared) return shared;
	const first = looks();
	const u: Record<string, Node> = {};
	for (const k of Object.keys(first) as (keyof typeof first)[]) {
		u[k] = (uniform as Node)(first[k].value, k === 'maxSteps' ? 'int' : undefined).onObjectUpdate(({ object }: { object: Object3D }) => views.get(object)?.u[k].value);
	}
	const of = (node: Node, name: keyof VolumeView['textures']): Node => node.onObjectUpdate(({ object }: { object: Object3D }) => views.get(object)?.textures[name]);
	const volume = (name: keyof VolumeView['textures']) => of(texture3D(noVolume() as never), name);
	const size: Node = u['boxSize'];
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
		gas: volume('gas'), lightField: volume('light'), blocks: volume('blocks'), shade: volume('shade'), ramp: of(texture(rampTexture(AnyFireProfile.from('campfire'))), 'ramp'),
	});
	const m = new MeshBasicNodeMaterial({ side: BackSide, depthTest: false });
	premultiplied(m);
	m.colorNode = flame.mul(u['opacity']);
	m.name = 'AnyFire volume';
	return shared = m;
}

export class VolumeView {
	readonly volume: Volume;
	readonly mesh: Mesh<BoxGeometry, MeshBasicNodeMaterial>;
	readonly u = looks();
	/** @internal */
	readonly textures: { gas: Texture; light: Texture; blocks: Texture; shade: Texture; ramp: Texture };

	constructor(volume: Volume) {
		this.volume = volume;
		this.textures = {
			gas: wrapTexture(volume.gas), light: wrapTexture(volume.light), blocks: wrapTexture(volume.blocks), shade: wrapTexture(volume.shade), ramp: rampTexture(AnyFireProfile.from('campfire')),
		};
		this.mesh = new Mesh(box, material());
		this.mesh.name = 'AnyFire volume';
		this.mesh.matrixAutoUpdate = false;
		this.mesh.visible = false;
		views.set(this.mesh, this);
	}

	/** What a profile says about the look. `s`: size of the fire. */
	dress(p: AnyFireProfile, s: number, steps: number, linear: (c: readonly number[]) => Vector3): void {
		const { u } = this;
		this.textures.ramp = rampTexture(p);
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
	}
}
