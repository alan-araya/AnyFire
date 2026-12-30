// The AgX of three.js washes flames out to cream. This is the one Godot uses (since 4.5): the same
// colour space, with a curve that keeps the orange. It is optional; the fires work with any tone
// mapping.
import { dot, float, mat3, max, min, mix, vec3 } from 'three/tsl';
import type { Node } from './tsl.js';

const CROSSOVER = 0.1841865;

/**
 * Tone mapping for scenes with fire, for the end of a post-processing pipeline. `color`: linear, HDR.
 * Gives the picture ready for the screen (sRGB), so turn the usual conversion off:
 *
 *     const post = new RenderPipeline(renderer);
 *     post.outputColorTransform = false;
 *     post.outputNode = agx(pass(scene, camera));
 *
 * `white`: the brightest value that is not yet white. Defaults are those of Godot.
 */
export function agx(color: unknown, options: { exposure?: Node | number; saturation?: Node | number; white?: number; contrast?: number } = {}): Node {
	const { exposure = 1, saturation = 1, white = 16.29, contrast = 1.25 } = options;
	const inset = mat3(
		vec3(0.54490813676363087053, 0.14044005884001287035, 0.088827411851915368603),
		vec3(0.37377945959812267119, 0.75410959864013760045, 0.17887712465043811023),
		vec3(0.081384976686407536266, 0.10543358536857773485, 0.73224999956948382528));
	const outset = mat3(
		vec3(1.9645509602733325934, -0.29932243390911083839, -0.16436833806080403409),
		vec3(-0.85585845117807513559, 1.3264510741502356555, -0.23822464068860595117),
		vec3(-0.10886710826831608324, -0.027084020983874825605, 1.402665347143271889));
	// a power curve up to middle grey, and from there a shoulder that reaches 1 at `white`
	const shoulder = 1 - CROSSOVER;
	const power = CROSSOVER ** contrast;
	const toe = (1 / CROSSOVER - 1) * power;
	const slope = (contrast * CROSSOVER ** (contrast - 1) * toe) / (power + toe) ** 2;
	const wide = ((white - CROSSOVER) ** 2 / shoulder) * slope;
	const x: Node = (inset as Node).mul(max((color as Node).rgb.mul(exposure), 0)).toVar();
	const s = x.sub(CROSSOVER).toVar();
	const high = s.mul(slope).mul(s.div(wide).add(1)).div(s.mul(slope).div(shoulder).add(1)).add(CROSSOVER);
	const t = x.pow(vec3(contrast)).toVar();
	const curve = (mix as Node)(high, t.div(t.add(toe)), x.lessThan(vec3(CROSSOVER)));
	const c: Node = max((outset as Node).mul(min(curve, 1)), 0).toVar();
	const shown: Node = (mix as Node)(c.pow(vec3(1 / 2.4)).mul(1.055).sub(0.055), c.mul(12.92), c.lessThanEqual(vec3(0.0031308))).toVar();
	const grey = (dot(shown, vec3(1 / 3)) as Node);
	return mix(vec3(grey), shown, float(saturation as number));
}
