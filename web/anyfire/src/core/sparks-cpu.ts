// The same sparks without WebGPU. A few hundred of them are little work for the CPU. It follows
// kernels/sparks.glsl line by line (npm run parity compares them), except that there is no
// simulated air to carry them.
import { SPARKS } from '../generated/layout.js';
import { type SparkRange, Sparks, SPARKS_PER_ROW } from './sparks.js';


// anyfire_spark_motion.gdshaderinc
function hash(n: number): number {
	n = (n << 13) ^ n;
	n = (Math.imul(n, (Math.imul(Math.imul(n, n), 15731) + 789221) | 0) + 1376312589) | 0;
	return (n & 0x7fffffff) / 2147483647;
}
type V3 = [number, number, number];
const luckOf = (n: number): V3 => [hash(n), hash((n + 71) | 0), hash((n + 139) | 0)];

export class CpuSparks extends Sparks {
	/** What the vertex shader reads: see kernels/sparks.glsl. */
	readonly picture: Float32Array;
	readonly rows: number;
	/** Something moved since the picture was last sent to the GPU. */
	moved = true;
	private readonly state: Float32Array;

	constructor(capacity = 4096) {
		super(capacity);
		this.rows = Math.ceil(capacity / SPARKS_PER_ROW);
		this.picture = new Float32Array(SPARKS_PER_ROW * 4 * this.rows * 4);
		this.state = new Float32Array(capacity * 12);
	}

	override run(range: SparkRange, p: Float32Array): void {
		const S = SPARKS;
		const { state, picture } = this;
		const count = p[S.range]!;
		const dt = p[S.clock]!;
		const time = p[S.clock + 1]!;
		const was = p[S.clock + 2]!;
		const is = p[S.clock + 3]!;
		const forget = p[S.range + 3]! > 0.5;
		const cycle = Math.imul(p[S.range + 2]!, 31);
		const strength = p[S.birth]!;
		const ball = p[S.birth + 1]! > 0.5;
		const floor = p[S.birth + 2]!;
		const life = p[S.birth + 3]!;
		const [speed, gravity, radial, eddy] = p.subarray(S.motion, S.motion + 4) as unknown as [number, number, number, number];
		const [wx, wy, wz, bunched] = p.subarray(S.wind, S.wind + 4) as unknown as [number, number, number, number];
		const rows = (r: number, x: number, y: number, z: number) => p[r]! * x + p[r + 1]! * y + p[r + 2]! * z + p[r + 3]!;
		const follow = Math.exp(-(gravity > 1 ? 1.2 : 4) * dt);
		const wide = Math.max(eddy, 0.02);
		const t = time * 2;
		this.moved = true;
		for (let i = 0; i < count; i++) {
			const at = range.first + i;
			const s = at * 12;
			// each spark is born at its own moment of the cycle (rounded as the GPU does, to get the same one)
			const mine = Math.fround(Math.fround(i / count) * Math.fround(1 - bunched));
			const born = is > was ? mine >= was && mine < is : mine >= was || mine < is;
			if (forget) state[s + 9] = 0;
			else if (born) {
				const n = (Math.imul(i, 7919) + cycle) | 0;
				const r = luckOf(n).map((x) => x * 2 - 1) as V3;
				if (ball) {
					const far = Math.max(Math.hypot(...r), 0.6);
					for (const k of [0, 1, 2] as const) r[k] /= far;
				}
				const luck = luckOf((n + 977) | 0);
				const [ex, ey, ez] = [r[0] * p[S.extents]!, r[1] * p[S.extents + 1]!, r[2] * p[S.extents + 2]!];
				const y = rows(S.frameY, ex, ey, ez);
				state[s] = rows(S.frameX, ex, ey, ez);
				state[s + 1] = Math.max(y, 2 * floor - y);
				state[s + 2] = rows(S.frameZ, ex, ey, ez);
				state[s + 3] = 0;
				const out: V3 = [r[0] + 1e-4, r[1] + 0.35 + 1e-4, r[2] + 1e-4];
				const push = (radial * (0.25 + luck[2])) / Math.hypot(...out);
				const burst = 0.3 + luck[2];
				state[s + 4] = r[0] * 0.5 * speed + p[S.burst]! * burst + out[0] * push;
				state[s + 5] = (0.4 + luck[1]) * speed + p[S.burst + 1]! * burst + out[1] * push;
				state[s + 6] = r[2] * 0.5 * speed + p[S.burst + 2]! * burst + out[2] * push;
				state[s + 7] = p[S.burst + 3]! * (0.45 + luck[1] * 0.9);
				state[s + 8] = 0.6 + luck[2] * 0.8;
				state[s + 9] = luck[0] < strength ? 1 : 0;
			} else if (state[s + 9]! > 0.5) {
				const x = state[s]! / wide;
				const y = state[s + 1]! / wide;
				const z = state[s + 2]! / wide;
				// cheap pseudo-curl
				const stir = speed * 0.5 * 0.6;
				const ax = wx + (Math.sin(y * 1.7 + t * 1.3) + Math.cos(z * 2.3 - t)) * stir;
				const ay = wy + Math.sin(z * 1.9 - t * 0.7) * 0.6 * stir + speed * 0.45;
				const az = wz + (Math.sin(x * 2.1 + t * 0.9) + Math.cos(y * 1.3 + t * 1.1)) * stir;
				state[s + 4] = ax + (state[s + 4]! - ax) * follow;
				state[s + 5] = ay + (state[s + 5]! - ay) * follow - gravity * dt;
				state[s + 6] = az + (state[s + 6]! - az) * follow;
				for (let k = 0; k < 3; k++) state[s + k]! += state[s + 4 + k]! * dt;
				state[s + 3]! += dt / life;
				if (state[s + 3]! >= state[s + 8]!) state[s + 9] = 0;
			}
			const left = state[s + 9]! > 0.5 ? Math.min(Math.max(1 - state[s + 3]! / state[s + 8]!, 0), 1) : 0;
			const k = left * 7;
			const low = Math.min(Math.floor(k), 6);
			const c = S.colors + low * 4;
			const d = at * 16;
			picture[d] = state[s]!;
			picture[d + 1] = state[s + 1]!;
			picture[d + 2] = state[s + 2]!;
			picture[d + 3] = left;
			picture[d + 4] = state[s + 4]!;
			picture[d + 5] = state[s + 5]!;
			picture[d + 6] = state[s + 6]!;
			picture[d + 7] = state[s + 7]!;
			for (let q = 0; q < 3; q++) picture[d + 8 + q] = p[c + q]! + (p[c + 4 + q]! - p[c + q]!) * (k - low);
		}
	}
}
