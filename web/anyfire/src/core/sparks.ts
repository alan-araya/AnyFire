// The sparks of every fire in one pool: each fire has a stretch of it and moves its own, and all of
// them are drawn in one call.

import { SPARKS } from '../generated/layout.js';
import { type Gpu, type Pass } from './gpu.js';

/** Sparks per row of the picture, four texels each. */
export const SPARKS_PER_ROW = 256;
const CAPACITY = 16384;

/** The stretch of the pool that belongs to a fire. */
export interface SparkRange {
	first: number;
	count: number;
	/** Where it is in its cycle (0..1), and which one it is. */
	phase: number;
	cycle: number;
	/** Seconds since it stopped being fed. */
	idle: number;
}

/** Who has which stretch of the pool. */
export abstract class Sparks {
	/** Sparks to draw: everything up to the last stretch in use. */
	top = 0;
	private readonly ranges: SparkRange[] = [];

	constructor(readonly capacity: number) {}

	/** `params`: laid out as SPARKS (generated/layout.ts). `velocity`: the air of a 3D fire. */
	abstract run(range: SparkRange, params: Float32Array, velocity: GPUTexture | null): void;

	/** A stretch for `count` sparks. Null when the pool is full: that fire goes without. */
	take(count: number): SparkRange | null {
		let at = 0;
		let place = 0;
		// the first gap that fits (they are kept in order)
		for (; place < this.ranges.length; place++) {
			const r = this.ranges[place]!;
			if (r.first - at >= count) break;
			at = r.first + r.count;
		}
		if (at + count > this.capacity) return null;
		const range: SparkRange = { first: at, count, phase: 0, cycle: Math.floor(Math.random() * 65536), idle: 0 };
		this.ranges.splice(place, 0, range);
		this.measure();
		this.forget(range);
		return range;
	}

	/** Nothing of what that stretch had is drawn any more. */
	private forget(range: SparkRange): void {
		const p = new Float32Array(SPARKS.floats);
		p.set([range.count, range.first, 0, 1], SPARKS.range);
		p[SPARKS.birth + 3] = 1;
		this.run(range, p, null);
	}

	give(range: SparkRange): void {
		const i = this.ranges.indexOf(range);
		if (i < 0) return;
		this.ranges.splice(i, 1);
		this.measure();
		if (range.first < this.top) this.forget(range);
	}

	private measure(): void {
		const last = this.ranges.at(-1);
		this.top = last ? last.first + last.count : 0;
	}

	dispose(): void {
		this.ranges.length = 0;
		this.top = 0;
	}
}

export class SparkPool extends Sparks {
	readonly gpu: Gpu;
	/** For the vertex shader: see kernels/sparks.glsl. */
	readonly picture: GPUTexture;

	private readonly state: GPUBuffer;
	private readonly still: GPUTexture;
	private readonly passes = new WeakMap<GPUTexture, Pass>();

	constructor(gpu: Gpu) {
		super(CAPACITY);
		this.gpu = gpu;
		this.picture = gpu.texture([SPARKS_PER_ROW * 4, CAPACITY / SPARKS_PER_ROW], 'rgba32float', 'sparks', 1);
		this.state = gpu.storage(CAPACITY * 12, 'sparks');
		this.still = gpu.texture([4, 4, 4], 'rgba16float', 'still air');
	}

	override run(range: SparkRange, params: Float32Array, velocity: GPUTexture | null): void {
		const air = velocity ?? this.still;
		let pass = this.passes.get(air);
		if (!pass) this.passes.set(air, pass = this.gpu.pass('sparks', [{ block: SPARKS.floats }, this.gpu.tex(air), { buffer: this.state }, { texture: this.picture }], [1, 1, 1]));
		pass.groups[0] = Math.ceil(range.count / 64);
		this.gpu.run(pass, this.gpu.params(params));
	}

	override dispose(): void {
		super.dispose();
		this.picture.destroy();
		this.still.destroy();
		this.state.destroy();
	}
}
