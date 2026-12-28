// The two pieces of an explosion that change what is already in the picture: the burn mark on the
// ground and the pressure wave. Every explosion shares their materials.
import { BackSide, BoxGeometry, Mesh, MeshBasicNodeMaterial, type Object3D, SphereGeometry, type Texture } from 'three/webgpu';
import {
	cameraProjectionMatrix, cameraProjectionMatrixInverse, cameraViewMatrix, cameraWorldMatrix, getViewPosition, modelWorldMatrix, modelWorldMatrixInverse, normalView, positionViewDirection, screenSize, screenUV,
	texture, vec2, vec4, viewportDepthTexture, viewportSharedTexture,
} from 'three/tsl';
import { AnyFireProfile, T_MAX } from '../core/profile.js';
import type { Assets } from './assets.js';
import { draw, type Node, perObject, perObjectTexture, premultiplied, rampTexture } from './tsl.js';

interface Burn { opacity: number; heat: number; ramp: Texture }
const burns = new WeakMap<Object3D, Burn>();
const waves = new WeakMap<Object3D, { strength: number }>();
const box = new BoxGeometry(1, 1, 1);
const ball = new SphereGeometry(1, 64, 32);
let scorch: MeshBasicNodeMaterial | null = null;
let shock: MeshBasicNodeMaterial | null = null;

/** It is projected on whatever solid surface is inside its box, by depth, and only darkens it. */
function scorchMaterial(assets: Assets): MeshBasicNodeMaterial {
	if (scorch) return scorch;
	const m = scorch = new MeshBasicNodeMaterial({ side: BackSide, depthTest: false });
	premultiplied(m);
	m.name = 'AnyFire scorch';
	const picture = assets.picture('pictures/scorch.webp', false, false);
	const behind: Node = (getViewPosition(screenUV, (viewportDepthTexture(screenUV) as Node).r, cameraProjectionMatrixInverse) as Node).toVar();
	const n: Node = behind.dFdx().cross(behind.dFdy()).normalize();
	const world: Node = (cameraWorldMatrix as Node).mul(vec4(behind, 1));
	const p: Node = (modelWorldMatrixInverse as Node).mul(world).xyz;
	const up: Node = (cameraViewMatrix as Node).mul(vec4((modelWorldMatrix as Node).element(1).xyz.normalize(), 0)).xyz;
	const wide: Node = (modelWorldMatrix as Node).element(0).xyz.length();
	// the size of the pixel on the ground, not the derivatives: these jump at the outline of things
	const pixel: Node = behind.z.mul(-2).div((screenSize as Node).y.mul((cameraProjectionMatrix as Node).element(1).y));
	m.colorNode = draw('scorchLook', {
		p, level: n.dot(up), texels: pixel.mul(512).div(wide), mark: texture(picture), glow: 5, tMax: T_MAX,
		opacity: perObject(0, (o) => burns.get(o)?.opacity ?? 0), heat: perObject(0, (o) => burns.get(o)?.heat ?? 0),
		ramp: perObjectTexture(texture(rampTexture(AnyFireProfile.from('explosion'))), (o) => burns.get(o)?.ramp),
	});
	return m;
}

/** A sphere that bends the picture behind it at its rim. */
function shockMaterial(): MeshBasicNodeMaterial {
	if (shock) return shock;
	const m = shock = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false });
	m.name = 'AnyFire shockwave';
	const s = draw('shockLook', { normal: normalView, view: positionViewDirection, strength: perObject(0, (o) => waves.get(o)?.strength ?? 0) }).toVar();
	const bent: Node = viewportSharedTexture((screenUV as Node).sub(s.xy.mul(vec2(1, -1))));
	m.colorNode = vec4(bent.rgb.mul(s.z.add(1)), s.w);
	return m;
}

export class Scorch extends Mesh<BoxGeometry, MeshBasicNodeMaterial> {
	readonly burn: Burn;

	constructor(assets: Assets, ramp: Texture) {
		super(box, scorchMaterial(assets));
		this.name = 'AnyFire scorch';
		this.burn = { opacity: 0, heat: 0, ramp };
		this.visible = false;
		// under every flame and every puff
		this.renderOrder = -10;
		this.raycast = () => {};
		burns.set(this, this.burn);
	}
}

export class Shockwave extends Mesh<SphereGeometry, MeshBasicNodeMaterial> {
	readonly wave = { strength: 0 };

	constructor() {
		super(ball, shockMaterial());
		this.name = 'AnyFire shockwave';
		this.visible = false;
		this.raycast = () => {};
		waves.set(this, this.wave);
	}
}
