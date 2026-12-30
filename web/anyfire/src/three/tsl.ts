// The bridge between the drawing functions that come from the Godot shaders (generated/draw.ts) and
// the node materials of three.js. The typings of TSL do not follow raw shader code, so this file
// and the materials use loose types.
import {
	CustomBlending, Data3DTexture, DataTexture, DataUtils, ExternalTexture, FloatType, HalfFloatType, LinearFilter, NearestFilter, ClampToEdgeWrapping, OneFactor, OneMinusSrcAlphaFactor, RGBAFormat,
	type MeshBasicNodeMaterial, type Object3D, type Texture,
} from 'three/webgpu';
import { cameraProjectionMatrixInverse, Fn, getViewPosition, glslFn, sampler, screenUV, uniform, viewportDepthTexture, wgslFn } from 'three/tsl';
import { CODE, DRAW, type DrawFunction } from '../generated/draw.js';
import { AnyFireProfile, LUT_SIZE, remember } from '../core/profile.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Node = any;

const camel = (s: string) => s.replace(/_+(\w)/g, (_, c: string) => c.toUpperCase());
const made = { wgsl: new Map<string, Node>(), glsl: new Map<string, Node>() };
function native(language: 'wgsl' | 'glsl', name: string): Node {
	let f = made[language].get(name);
	if (!f) {
		const { [language]: code, calls } = CODE[name]!;
		if (!code) throw new Error(`AnyFire: ${name} needs WebGPU`);
		made[language].set(name, f = (language === 'wgsl' ? wgslFn : glslFn)(code, calls.map((n) => native(language, n))));
	}
	return f;
}

/**
 * Calls one of the drawing functions. `values` has its arguments by name, in camelCase: nodes for
 * numbers and vectors, texture nodes for textures. The language is that of the renderer that asks.
 */
export function draw(name: keyof typeof DRAW, values: Record<string, Node>): Node {
	const f: DrawFunction = DRAW[name];
	const args: Node[] = f.args.map((a) => {
		const v = values[camel(a.name)];
		if (v === undefined) throw new Error(`AnyFire: ${name} needs ${camel(a.name)}`);
		return v;
	});
	return (Fn as Node)((builder: Node) => {
		if (!builder.renderer.backend.isWebGPUBackend) return native('glsl', f.name)(...args);
		return native('wgsl', f.name)(...f.args.flatMap((a, i) => (a.sampler ? [args[i], sampler(args[i])] : [args[i]])));
	})();
}

/**
 * A texture of the solver as a texture of three.js, without copying anything. This is the only
 * place that depends on how three.js treats textures that it did not create.
 */
export function wrapTexture(source: GPUTexture): Texture {
	const t = new ExternalTexture(source as never);
	const layers = source.depthOrArrayLayers;
	const exact = source.format === 'rgba32float';
	const flags = source.dimension === '3d' ? { is3DTexture: true, isData3DTexture: true, wrapR: ClampToEdgeWrapping } : layers > 1 ? { isArrayTexture: true, isDataArrayTexture: true } : {};
	Object.assign(t, flags, {
		format: RGBAFormat, type: exact ? FloatType : HalfFloatType, generateMipmaps: false, minFilter: exact ? NearestFilter : LinearFilter, magFilter: exact ? NearestFilter : LinearFilter,
		wrapS: ClampToEdgeWrapping, wrapT: ClampToEdgeWrapping, image: { width: source.width, height: source.height, depth: layers },
	});
	return t;
}

/**
 * Stands in for a 3D texture that is not there yet. One for each node of a material: three.js takes
 * two nodes with the same texture for the same thing. (And a linear filter: without it there would
 * be no sampler in the shader.)
 */
export function noVolume(): Data3DTexture {
	const t = new Data3DTexture(new Uint16Array(4), 1, 1, 1);
	t.type = HalfFloatType;
	t.minFilter = t.magFilter = LinearFilter;
	t.needsUpdate = true;
	return t;
}

const ramps = new Map<string, DataTexture>();
/** The colour ramp of a profile. Fires with the same colours share it. */
export function rampTexture(p: AnyFireProfile): DataTexture {
	const key = p.lutKey;
	let t = ramps.get(key);
	if (!t) {
		const data = p.lut();
		t = new DataTexture(Uint16Array.from(data, (x) => DataUtils.toHalfFloat(x)), LUT_SIZE, 1, RGBAFormat, HalfFloatType);
		t.minFilter = t.magFilter = LinearFilter;
		t.needsUpdate = true;
		remember(ramps, key, t);
	}
	return t;
}

let depth: Node = null;
/** View-space Z of the opaque scene, behind the pixel or at `uv`. One copy of the depth buffer serves every fire. */
export function sceneViewZ(uv?: Node): Node {
	depth ??= viewportDepthTexture(screenUV);
	return getViewPosition(uv ?? screenUV, (uv ? depth.sample(uv) : depth).r, cameraProjectionMatrixInverse).z;
}

/**
 * A number, vector or matrix that each object has its own of, for a material that many of them share:
 * `get` is called right before the object is drawn.
 */
export function perObject(first: unknown, get: (object: Object3D) => unknown, type?: string): Node {
	return (uniform as Node)(first, type).onObjectUpdate(({ object }: { object: Object3D }) => get(object));
}

/** The same for a texture node. */
export function perObjectTexture(node: Node, get: (object: Object3D) => Texture | undefined): Node {
	return node.onObjectUpdate(({ object }: { object: Object3D }) => get(object));
}

/** Settings of a material that gives light and hides what is behind it: colour already multiplied by opacity. */
export function premultiplied(m: MeshBasicNodeMaterial): void {
	Object.assign(m, {
		transparent: true, depthWrite: false, fog: false, lights: false, toneMapped: true,
		blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor,
	});
}
