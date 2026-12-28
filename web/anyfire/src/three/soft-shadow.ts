// The shadows of a flame. A flame is a wide source: the nearer to it what throws the shadow, and the
// further what receives it, the softer the edge. The usual filter of three.js blurs by a fixed number
// of texels, with five samples; this one looks for what is in the way, and blurs by as much as a
// flame of this size would.
//
// A blur this wide would darken the ground by itself: seen from a low flame, two points of the floor
// next to each other are at very different distances. So each sample is compared with where its own
// ray meets the plane of the surface, and no more than a hair of bias is needed.
import { abs, cross, cubeTexture, dot, float, Fn, fract, If, interleavedGradientNoise, Loop, max, mix, normalize, normalWorldGeometry, reference, renderGroup, screenCoordinate, sqrt, vec2, vec3, vogelDiskSample } from 'three/tsl';
import type { Node } from './tsl.js';

const NARROWEST = 0.004;
/** Where what throws the shadow is taken to be, when nobody looks for it. */
const HALFWAY = 0.62;
/** What stands closer to the surface than this (share of the way from the flame) is touching it. */
const CLOSE = 0.86;
/** Samples of an edge that is sharp anyway. */
const FEW = 4;

/**
 * `shadow.radius` holds the radius of the flame, in metres. `probes`: rays that look for what is in the
 * way. Without them every shadow is about as soft as one half way: a third of the cost, for slow GPUs.
 */
export const flameShadow = (samples: number, probes = 6): Node => (Fn as Node)(({ depthTexture, bd3D, distance, shadow }: Record<string, Node>) => {
	const of = (name: string, type: string, from: Node): Node => (reference(name, type as never, from) as Node).setGroup(renderGroup);
	const near = of('near', 'float', shadow.camera);
	const far = of('far', 'float', shadow.camera);
	const range = far.sub(near);
	const a = far.div(range).toConst();
	const b = near.mul(far).div(range).toConst();
	const n: Node = normalWorldGeometry;
	const plane = (dot(n, bd3D) as Node).mul(distance).toConst();
	const way: Node = abs(bd3D);
	const side: Node = (normalize(cross(bd3D, way.x.greaterThan(way.z).select(vec3(0, 1, 0), vec3(1, 0, 0)))) as Node).toConst();
	const up: Node = (cross(bd3D, side) as Node).toConst();
	const noise: Node = (interleavedGradientNoise(screenCoordinate.xy) as Node).toConst();
	const turn = noise.mul(6.28318530718).toConst();
	// 1 where nothing is closer to the flame than this share of the way to the surface
	const free = (at: Node, spread: Node, share: Node | number): Node => {
		const to = bd3D.add(side.mul(at.x).add(up.mul(at.y)).mul(spread)).toConst();
		const facing: Node = (dot(n, to) as Node).toConst();
		const meets = (abs(facing) as Node).greaterThan(0.01).select(plane.div(facing), distance).clamp(distance.mul(0.3), distance.mul(3));
		const t: Node = (abs(to) as Node).toConst();
		const depth = (max(t.x, t.y, t.z) as Node).mul(meets.mul(share).sub(0.002));
		return (cubeTexture(depthTexture, to) as Node).compare(a.sub(b.div(depth)));
	};
	// How many of a few rays to the flame are blocked, and how far from it. The map can only be asked
	// whether something is closer than a given distance: each ray asks about a different one, and the
	// share of them that says yes tells the average.
	const flame = of('radius', 'float', shadow).mul(0.8).div(distance).max(NARROWEST).toConst();
	// (no wider than this many samples can hide)
	const limit = samples * 0.011;
	const slack = () => {
		const facing: Node = (abs(dot(n, bd3D)) as Node).max(0.1).toConst();
		const slope = (sqrt((float(1) as Node).sub(facing.mul(facing))) as Node).div(facing);
		return (float(0.997) as Node).sub(slope.div(of('mapSize', 'vec2', shadow).x));
	};
	const lit = (float(1) as Node).toVar();
	/** Share of the flame that is in sight, looking for what is in the way inside a disc. */
	const gather = (count: number, spread: Node): Node => {
		const sum = (float(0) as Node).toVar();
		(Loop as Node)(count, ({ i }: { i: Node }) => { sum.addAssign(free((vogelDiskSample as Node)(i, count, turn), spread, 0.996)); });
		return sum.div(count);
	};
	const look = (): void => {
		if (!probes) {
			lit.assign(gather(samples, (flame.mul((1 - HALFWAY) / HALFWAY).clamp(NARROWEST, limit) as Node).toConst()));
			return;
		}
		const blocked = (float(0) as Node).toVar();
		(Loop as Node)(probes, ({ i }: { i: Node }) => { blocked.addAssign((float(1) as Node).sub(free((vogelDiskSample as Node)(i, probes, turn), flame, CLOSE))); });
		// (three.js draws the back faces into the shadow map: at the foot of an object the samples that
		// fall a little short of it miss them, and light would leak in. The one in the middle does not. It
		// needs some slack where the light only grazes the surface: there one texel covers a long stretch.)
		const middle = (free(vec2(0, 0), float(0), slack()) as Node).toConst();
		// Right behind an object the shadow is sharp: nothing was found but what touches the surface.
		const open = blocked.div(probes).mul(2.5).min(1).toConst();
		(If as Node)(blocked.greaterThan(0), () => {
			const early = (float(0) as Node).toVar();
			(Loop as Node)(probes, ({ i }: { i: Node }) => {
				early.addAssign((float(1) as Node).sub(free((vogelDiskSample as Node)(i, probes, turn), flame, (fract((float(i) as Node).mul(0.618034).add(noise)) as Node).mul(CLOSE))));
			});
			const where = (float(1) as Node).sub(early.div(blocked.max(0.001))).mul(CLOSE).clamp(0.12, CLOSE).toConst();
			const wide = flame.mul((float(1) as Node).sub(where).div(where)).clamp(NARROWEST, limit);
			lit.assign(gather(samples, (mix(float(NARROWEST), wide, open) as Node).toConst()));
		}).Else(() => { lit.assign(gather(FEW, float(NARROWEST))); });
		lit.mulAssign(mix(middle, float(1), open));
	};
	// (out of the reach of the light there is nothing to see, and what turns its back on it is in its own shadow)
	(If as Node)((dot(n, bd3D) as Node).greaterThan(0.5), () => { lit.assign(0); }).ElseIf(distance.lessThan(far), look);
	return lit;
});
