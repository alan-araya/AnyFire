// One simulated 3D box of fire on the GPU: textures, passes and the step itself. It mirrors
// AnyFireVolume of the Godot addon.
//
// Gas at full resolution, velocity and pressure at half (8x fewer cells), light at a quarter.
// Per step: light → forward advection → MacCormack + combustion → curl → confinement → velocity →
// divergence → pressure (red-black) → projection.

import { VOLUME } from '../generated/layout.js';
import { Gpu, type Int3, type Pass, type Resource } from './gpu.js';

export const MAX_COLLIDERS = 8;
/** Floats of the statistics of one box: 8 per slab, 4 slabs. */
export const STATS_FLOATS = 32;
const GAS = 'rgba16float';

export interface StepOptions {
	/** Sweeps of the pressure solver. */
	iterations: number;
	/** The step that will be drawn: also builds what the ray march needs. */
	last: boolean;
	/** There is a sun: also works out how much of it reaches the smoke. */
	sun: boolean;
	/** Slabs of light statistics to bring back (0: none). */
	slabs: number;
	/** Burn field of the object that feeds this fire. */
	field: GPUTexture | null;
	/** Called with the statistics of this step, a few frames later. */
	report?: (stats: Float32Array) => void;
}

export class Volume {
	readonly gpu: Gpu;
	readonly cells: Int3;
	inUse = false;
	/** What the picture is made from. */
	readonly gas: GPUTexture;
	readonly light: GPUTexture;
	readonly blocks: GPUTexture;
	readonly shade: GPUTexture;
	readonly velocity: GPUTexture;

	private readonly next: GPUTexture;
	private readonly forward: GPUTexture;
	private readonly source: GPUTexture;
	private readonly noField: GPUTexture;
	private readonly rest: GPUTexture[];
	private readonly stats: GPUBuffer;
	private readonly passes: Record<'forward' | 'curl' | 'vortex' | 'move' | 'divergence' | 'pressure' | 'project' | 'spreadA' | 'spreadB' | 'blocks' | 'sun' | 'stats', Pass>;
	private react!: Pass;
	private gather!: Pass;
	private field: GPUTexture | null = null;
	private pending = false;
	private epoch = 0;

	constructor(gpu: Gpu, cells: Int3) {
		this.gpu = gpu;
		this.cells = cells;
		const half: Int3 = [cells[0] / 2, cells[1] / 2, cells[2] / 2];
		const quarter: Int3 = [cells[0] / 4, cells[1] / 4, cells[2] / 4];
		const sixteenth: Int3 = [Math.ceil(cells[0] / 16), Math.ceil(cells[1] / 16), Math.ceil(cells[2] / 16)];
		this.gas = gpu.texture(cells, GAS, 'gas');
		this.forward = gpu.texture(cells, GAS, 'gas forward');
		this.next = gpu.texture(cells, GAS, 'gas next');
		this.velocity = gpu.texture(half, GAS, 'velocity');
		const moved = gpu.texture(half, GAS, 'velocity moved');
		const curl = gpu.texture(half, GAS, 'curl');
		const vortex = gpu.texture(half, GAS, 'vortex');
		const rhs = gpu.texture(half, GAS, 'rhs');
		const pressure = gpu.texture(half, 'r32float', 'pressure');
		this.shade = gpu.texture(half, GAS, 'shade');
		this.source = gpu.texture(quarter, GAS, 'light source');
		this.light = gpu.texture(quarter, GAS, 'light');
		const lightB = gpu.texture(quarter, GAS, 'light b');
		this.blocks = gpu.texture(sixteenth, GAS, 'blocks');
		this.noField = gpu.texture([4, 4, 4], GAS, 'no field');
		this.rest = [moved, curl, vortex, rhs, pressure, lightB];
		this.stats = gpu.storage(STATS_FLOATS, 'stats');

		const block: Resource = { block: VOLUME.floats };
		const t = (x: GPUTexture) => gpu.tex(x);
		const image = (texture: GPUTexture): Resource => ({ texture });
		const gf = Gpu.groups(cells);
		const gh = Gpu.groups(half);
		const gq = Gpu.groups(quarter);
		this.passes = {
			forward: gpu.pass('gas_forward', [block, t(this.gas), t(this.velocity), gpu.wrap(gpu.noise), t(this.light), image(this.forward)], gf),
			curl: gpu.pass('vel_curl', [block, t(this.velocity), image(curl)], gh),
			vortex: gpu.pass('vel_vortex', [block, t(curl), image(vortex)], gh),
			move: gpu.pass('vel_move', [block, t(this.velocity), t(this.gas), gpu.wrap(gpu.noise), t(vortex), image(moved)], gh),
			divergence: gpu.pass('vel_divergence', [block, t(moved), image(rhs), image(pressure)], gh),
			pressure: gpu.pass('vel_pressure', [block, t(rhs), image(pressure)], [Math.ceil(gh[0] / 2), gh[1], gh[2]]),
			project: gpu.pass('vel_project', [block, t(pressure), t(rhs), t(moved), image(this.velocity)], gh),
			spreadA: gpu.pass('light_spread', [t(this.source), t(this.light), image(lightB)], gq),
			spreadB: gpu.pass('light_spread', [t(this.source), t(lightB), image(this.light)], gq),
			blocks: gpu.pass('light_blocks', [block, t(this.light), image(this.blocks)], Gpu.groups(sixteenth)),
			sun: gpu.pass('light_sun', [block, t(this.gas), image(this.shade)], gh),
			stats: gpu.pass('light_stats', [block, t(this.source), { buffer: this.stats }], [1, 1, 1]),
		};
		this.bindField(this.noField);
	}

	/** Cells of the box. */
	get count(): number {
		return this.cells[0] * this.cells[1] * this.cells[2];
	}

	/** Memory it takes (MB). */
	get megabytes(): number {
		const n = this.count;
		return (n * 8 * 3 + (n / 8) * (8 * 6 + 4) + (n / 64) * 24 + (n / 4096) * 8) / 1048576;
	}

	/** The two passes that read the burn field of an object are rebuilt when it changes. */
	private bindField(field: GPUTexture): void {
		if (this.field === field) return;
		this.field = field;
		const { gpu } = this;
		const block: Resource = { block: VOLUME.floats };
		this.react = gpu.pass('gas_react', [block, gpu.tex(this.gas), gpu.tex(this.velocity), gpu.wrap(gpu.noise), gpu.tex(this.light), gpu.tex(this.forward), gpu.tex(field), { texture: this.next }], Gpu.groups(this.cells));
		this.gather = gpu.pass('light_gather', [block, gpu.tex(this.gas), gpu.wrap(gpu.noise), gpu.tex(field), { texture: this.source }],
			Gpu.groups([this.cells[0] / 4, this.cells[1] / 4, this.cells[2] / 4]));
	}

	/** One step. `params` is laid out as VOLUME (generated/layout.ts). */
	step(params: Float32Array, o: StepOptions): void {
		const { gpu, passes: p } = this;
		this.bindField(o.field ?? this.noField);
		const at = gpu.params(params);
		// the light pass also builds the occupancy mask, so it runs first: a new emitter is seen in
		// the same step
		gpu.run(this.gather, at);
		gpu.run(p.spreadA, 0, gpu.push([0]));
		gpu.run(p.spreadB, 0, gpu.push([1]));
		gpu.run(p.forward, at);
		gpu.run(this.react, at);
		gpu.copy(this.next, this.gas, this.cells);
		gpu.run(p.curl, at);
		gpu.run(p.vortex, at);
		gpu.run(p.move, at);
		gpu.run(p.divergence, at);
		gpu.runPressure(p.pressure, at, o.iterations, 1.7);
		gpu.run(p.project, at);
		if (o.last) {
			gpu.run(p.blocks, at);
			if (o.sun) gpu.run(p.sun, at);
		}
		if (o.slabs > 0 && o.report && !this.pending) {
			p.stats.groups[0] = o.slabs;
			gpu.run(p.stats, at);
			this.pending = true;
			const { report } = o;
			const { epoch } = this;
			gpu.read(this.stats, STATS_FLOATS * 4, (data) => {
				this.pending = false;
				if (epoch === this.epoch) report(data);
			});
		}
	}

	/** Empties the box so another fire can use it. */
	reset(): void {
		this.epoch++;
		this.pending = false;
		for (const t of [this.gas, this.velocity, this.light, this.blocks, this.shade, ...this.rest]) this.gpu.clear(t);
	}

	dispose(): void {
		this.epoch++;
		for (const t of [this.gas, this.forward, this.next, this.velocity, this.shade, this.source, this.light, this.blocks, this.noField, ...this.rest]) t.destroy();
		this.stats.destroy();
	}
}
