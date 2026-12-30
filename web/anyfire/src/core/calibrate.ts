// How fast is this GPU? The same fire costs twenty times more on an integrated one, so the quality
// is chosen by running a small box for a moment.
import { VOLUME } from '../generated/layout.js';
import { Gpu, type Int3 } from './gpu.js';
import { Volume } from './volume.js';

const CELLS: Int3 = [64, 96, 64];

/** GPU time of one simulation step, in ms per million cells. */
export async function calibrate(gpu: Gpu): Promise<number> {
	const { device } = gpu;
	const box = new Volume(gpu, CELLS);
	const p = new Float32Array(VOLUME.floats);
	// a plain campfire in still air, full of gas from the first step
	const put = (at: number, ...v: number[]) => p.set(v, at);
	put(VOLUME.size, 0.64, 0.96, 0.64, 0.01);
	put(VOLUME.time, 1 / 60, 1, 0.5, 1);
	put(VOLUME.prevX, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0);
	put(VOLUME.up, 0, 1, 0, -1000);
	put(VOLUME.motion, 10, 0.1, 6, 6);
	put(VOLUME.noise, 0.25, 1, 1, 0.08);
	put(VOLUME.burn, 3, 1, 1.6, 0.4);
	put(VOLUME.smoke, 0.5, 0.4, 2.2, 0);
	put(VOLUME.emShape, 1, 0.3, 0.45, 0.3);
	put(VOLUME.emPos, 0.32, 0.48, 0.32, 1);
	put(VOLUME.emX, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0);
	put(VOLUME.emVel, 0, 0.6, 0, 0.3);
	put(VOLUME.emGas, 0.8, 0.8, 0, 0);
	put(VOLUME.emNoise, 0.6, 0.08, 0.5, 0.04);
	put(VOLUME.fieldX, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0);
	put(VOLUME.misc, 0, 1, 0, 6);
	const run = async (steps: number) => {
		const began = performance.now();
		for (let i = 0; i < steps; i++) box.step(p, { iterations: 10, last: false, sun: false, slabs: 0, field: null });
		gpu.submit();
		await device.queue.onSubmittedWorkDone();
		return (performance.now() - began) / steps;
	};
	try {
		// the first steps compile the pipelines and wake the GPU up
		await run(2);
		let best = Infinity;
		const end = performance.now() + 250;
		for (let k = 0; k < 6 && performance.now() < end; k++) best = Math.min(best, await run(best < 1 ? 24 : 6));
		return best / (box.count / 1e6);
	} finally {
		box.dispose();
	}
}
