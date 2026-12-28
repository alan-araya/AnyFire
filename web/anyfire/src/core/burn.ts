// The burn field of an object: how heat spreads over its surface and what is left of it. It mirrors
// the grid and the GPU half of AnyFireBurnable of the Godot addon.
import { BURN } from '../generated/layout.js';
import { Gpu, type Int3, type Pass, type Resource } from './gpu.js';

/** Requests (light here, put out there) that one step takes. */
export const MAX_REQUESTS = 8;
/** Cells with less surface than this do not count as surface when something looks for it. */
const SOME = 2;

/** The surface of an object, sampled into cells. Everything is in the space of the object. */
export class BurnGrid {
	readonly cells: Int3;
	readonly cell: number;
	/** Corner of the grid. */
	readonly min: Int3;
	readonly size: Int3;
	/** How much of the object there is in each cell (0..255). */
	surface = new Uint8Array(0);
	private readonly acc: Float32Array;

	/** `min`, `max`: box of the object. `detail`: cells along its longest side. */
	constructor(min: Int3, max: Int3, detail: number) {
		const cell = this.cell = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2], 0.001) / detail;
		const room = cell * 1.5;
		this.min = [min[0] - room, min[1] - room, min[2] - room];
		const n = (i: 0 | 1 | 2) => Math.max(Math.ceil(Math.fround((max[i] - min[i] + room * 2) / cell)), 4);
		this.cells = [n(0), n(1), n(2)];
		this.size = [this.cells[0] * cell, this.cells[1] * cell, this.cells[2] * cell];
		this.acc = new Float32Array(this.cells[0] * this.cells[1] * this.cells[2]);
	}

	/**
	 * Walks every triangle in steps smaller than a cell and adds its area to the cells it crosses.
	 * `at`: positions, three numbers per vertex. `index`: null when the vertices come in order.
	 */
	add(at: Float32Array, index: ArrayLike<number> | null): void {
		const { acc, cell } = this;
		const [ox, oy, oz] = this.min;
		const nx = this.cells[0];
		const nxy = nx * this.cells[1];
		const inv = 1 / cell;
		const count = index ? index.length : at.length / 3;
		for (let t = 0; t + 2 < count; t += 3) {
			const i = (index ? index[t]! : t) * 3;
			const j = (index ? index[t + 1]! : t + 1) * 3;
			const k = (index ? index[t + 2]! : t + 2) * 3;
			const ax = (at[i]! - ox) * inv;
			const ay = (at[i + 1]! - oy) * inv;
			const az = (at[i + 2]! - oz) * inv;
			const bx = (at[j]! - ox) * inv - ax;
			const by = (at[j + 1]! - oy) * inv - ay;
			const bz = (at[j + 2]! - oz) * inv - az;
			const cx = (at[k]! - ox) * inv - ax;
			const cy = (at[k + 1]! - oy) * inv - ay;
			const cz = (at[k + 2]! - oz) * inv - az;
			const side = Math.max(Math.hypot(bx, by, bz), Math.hypot(cx, cy, cz), Math.hypot(bx - cx, by - cy, bz - cz));
			const steps = Math.min(Math.max(Math.ceil(side * 1.4), 1), 64);
			const area = (Math.hypot(by * cz - bz * cy, bz * cx - bx * cz, bx * cy - by * cx) * 0.5) / (steps * steps);
			for (let a = 0; a < steps; a++) {
				for (let b = 0; b < steps; b++) {
					let u = (a + 0.5) / steps;
					let w = (b + 0.5) / steps;
					if (u + w > 1) {
						u = 1 - u;
						w = 1 - w;
					}
					const q = Math.trunc(ax + bx * u + cx * w) + Math.trunc(ay + by * u + cy * w) * nx + Math.trunc(az + bz * u + cz * w) * nxy;
					if (q >= 0 && q < acc.length) acc[q]! += area;
				}
			}
		}
	}

	/** To be called when everything has been added. False: there is nothing to burn. */
	finish(): boolean {
		this.surface = Uint8Array.from(this.acc, (a) => Math.min(Math.max(Math.trunc(a * 255), a > 0 ? 1 : 0), 255));
		return this.surface.some((s) => s >= SOME);
	}

	private solid(x: number, y: number, z: number): boolean {
		return this.surface[x + (y + z * this.cells[1]) * this.cells[0]]! >= SOME;
	}

	/** Middle of the surface cell closest to a point, no more than `within` cells away. */
	nearest(point: Int3, within = Infinity): Int3 | null {
		const { cells, cell, min } = this;
		const g = [0, 1, 2].map((i) => (point[i]! - min[i]!) / cell) as [number, number, number];
		const c = g.map((v, i) => Math.min(Math.max(Math.floor(v), 0), cells[i]! - 1)) as [number, number, number];
		const far = Math.max(...cells);
		// growing shells around the cell; one more after the first hit, for the corners
		let stop = Math.ceil(Math.min(within + 1, far));
		let best: [number, number, number] | null = null;
		let bestD = Infinity;
		for (let r = 0; r < far && r <= stop; r++) {
			const lo = c.map((v) => Math.max(v - r, 0));
			const hi = c.map((v, i) => Math.min(v + r, cells[i]! - 1));
			for (let z = lo[2]!; z <= hi[2]!; z++) {
				for (let y = lo[1]!; y <= hi[1]!; y++) {
					// inside the shell only its two ends count
					const whole = Math.abs(z - c[2]) === r || Math.abs(y - c[1]) === r;
					for (let x = whole ? lo[0]! : c[0] - r; x <= (whole ? hi[0]! : c[0] + r); x += whole ? 1 : Math.max(2 * r, 1)) {
						if (x < 0 || x >= cells[0] || !this.solid(x, y, z)) continue;
						const d = (x + 0.5 - g[0]) ** 2 + (y + 0.5 - g[1]) ** 2 + (z + 0.5 - g[2]) ** 2;
						if (d >= bestD) continue;
						bestD = d;
						best = [x, y, z];
						stop = Math.min(stop, r + 1);
					}
				}
			}
		}
		return best && [min[0] + (best[0] + 0.5) * cell, min[1] + (best[1] + 0.5) * cell, min[2] + (best[2] + 0.5) * cell];
	}

	/**
	 * Share of the way from one point to another where a flame ends: it runs along the object, or
	 * stops where it hits it, but does not come out on the other side.
	 */
	stops(from: Int3, to: Int3): number {
		const { cells, cell, min } = this;
		const a = [0, 1, 2].map((i) => (from[i]! - min[i]!) / cell);
		const b = [0, 1, 2].map((i) => (to[i]! - min[i]!) / cell);
		const n = Math.max(Math.ceil(Math.min(Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!), 160)), 1);
		let last = -1;
		for (let i = 0; i <= n; i++) {
			const [x, y, z] = a.map((v, k) => Math.floor(v + ((b[k]! - v) * i) / n)) as [number, number, number];
			if (x >= 0 && y >= 0 && z >= 0 && x < cells[0] && y < cells[1] && z < cells[2] && this.solid(x, y, z)) last = i;
			else if (last >= 0) return last / n;
		}
		return 1;
	}
}

export interface BurnReport {
	/** Share of the surface in flames, and share of it that is gone. */
	burning: number;
	consumed: number;
	/** Middle of the flames, 0..1 in the grid (null: there are none). */
	centre: Int3 | null;
}

export class BurnSim {
	/** r heat (1: catches fire) · g burning · b consumed · a surface. */
	readonly field: GPUTexture;
	readonly gpu: Gpu;
	private readonly cells: Int3;
	private readonly surface: GPUTexture;
	private readonly next: GPUTexture;
	private readonly none: GPUTexture;
	private readonly stats: GPUBuffer;
	private readonly count: Pass;
	private pass: Pass | null = null;
	private bound: (GPUTexture | null)[] = [];
	private pending = false;
	private epoch = 0;

	constructor(gpu: Gpu, grid: BurnGrid) {
		this.gpu = gpu;
		const [x, y, z] = this.cells = grid.cells;
		this.surface = gpu.device.createTexture({ label: 'anyfire surface', size: [x, y, z], dimension: '3d', format: 'r8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
		gpu.device.queue.writeTexture({ texture: this.surface }, grid.surface as Uint8Array<ArrayBuffer>, { bytesPerRow: x, rowsPerImage: y }, [x, y, z]);
		this.field = gpu.texture(this.cells, 'rgba16float', 'burn');
		this.next = gpu.texture(this.cells, 'rgba16float', 'burn next');
		this.none = gpu.texture([4, 4, 4], 'rgba16float', 'no gas');
		this.stats = gpu.storage(8, 'burn stats');
		this.count = gpu.pass('burn_stats', [gpu.tex(this.field), { buffer: this.stats }], [1, 1, 1]);
	}

	/**
	 * One step. `params` is laid out as BURN (generated/layout.ts). `gases`: that of its own flames and
	 * those of up to two other fires that touch the object.
	 */
	step(params: Float32Array, gases: readonly (GPUTexture | null)[], report: (r: BurnReport) => void): void {
		const { gpu } = this;
		if (!this.pass || gases.some((g, i) => g !== this.bound[i])) {
			this.bound = [...gases];
			const [own, a, b] = [0, 1, 2].map((i): Resource => gpu.tex(gases[i] ?? this.none));
			this.pass = gpu.pass('burn_step', [{ block: BURN.floats }, gpu.tex(this.field), gpu.tex(this.surface), own!, gpu.wrap(gpu.noise), a!, b!, { texture: this.next }], Gpu.groups(this.cells));
		}
		gpu.run(this.pass, gpu.params(params));
		gpu.copy(this.next, this.field, this.cells);
		if (this.pending) return;
		this.pending = true;
		gpu.run(this.count);
		const { epoch } = this;
		gpu.read(this.stats, 32, (s) => {
			this.pending = false;
			if (epoch !== this.epoch) return;
			const total = Math.max(s[0]!, 1e-6);
			const burning = s[1]! / total;
			report({ burning: burning < 0.0002 ? 0 : burning, consumed: s[2]! / total, centre: s[1]! > 1e-5 ? [s[4]! / s[1]!, s[5]! / s[1]!, s[6]! / s[1]!] : null });
		});
	}

	/** Back to new. */
	clear(): void {
		this.epoch++;
		this.pending = false;
		this.gpu.clear(this.field);
	}

	dispose(): void {
		this.epoch++;
		// (a step that uses them may be recorded and not sent yet)
		if (this.gpu.alive) this.gpu.submit();
		for (const t of [this.field, this.next, this.none, this.surface]) t.destroy();
		this.stats.destroy();
	}
}
