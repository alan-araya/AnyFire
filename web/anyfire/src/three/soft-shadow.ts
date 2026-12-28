// The shadows of a flame. A flame is a wide source: the further something is from what throws the
// shadow, the softer its edge. The usual filter of three.js blurs by a fixed number of texels, with
// five samples; this one blurs by the size of the flame, with up to sixteen.
import { abs, cross, cubeTexture, float, Fn, interleavedGradientNoise, Loop, max, normalize, reference, renderGroup, screenCoordinate, vec3, vogelDiskSample } from 'three/tsl';
import type { Node } from './tsl.js';

const NARROWEST = 0.004;

/** `shadow.radius` holds the radius of the flame, in metres. */
export const flameShadow = (samples: number): Node => (Fn as Node)(({ depthTexture, bd3D, distance, shadow }: Record<string, Node>) => {
	const of = (name: string, type: string, from: Node): Node => (reference(name, type as never, from) as Node).setGroup(renderGroup);
	const near = of('near', 'float', shadow.camera);
	const far = of('far', 'float', shadow.camera);
	const range = far.sub(near);
	const a = far.div(range).add(of('bias', 'float', shadow)).toConst();
	const b = near.mul(far).div(range.mul(distance)).toConst();
	const wide = of('radius', 'float', shadow).mul(0.55).div(distance).clamp(NARROWEST, samples * 0.0021).toConst();      // (as wide as the samples can hide)
	const way: Node = abs(bd3D);
	const side: Node = (normalize(cross(bd3D, way.x.greaterThan(way.z).select(vec3(0, 1, 0), vec3(1, 0, 0)))) as Node).toConst();
	const up: Node = (cross(bd3D, side) as Node).toConst();
	const turn = (interleavedGradientNoise(screenCoordinate.xy) as Node).mul(6.28318530718).toConst();
	const lit = (float(0) as Node).toVar();
	(Loop as Node)(samples, ({ i }: { i: Node }) => {
		const at: Node = (vogelDiskSample as Node)(i, samples, turn);
		const to = bd3D.add(side.mul(at.x).add(up.mul(at.y)).mul(wide)).toConst();
		const t: Node = (abs(to) as Node).toConst();
		lit.addAssign((cubeTexture(depthTexture, to) as Node).compare(a.sub(b.div(max(t.x, t.y, t.z)))));
	});
	return lit.div(samples);
});
