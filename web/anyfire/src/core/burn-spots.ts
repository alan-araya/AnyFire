// Burning without WebGPU: a few dozen spots over the surface of an object catch from one another,
// burn for a while and go out. They stand in for the simulated burn field and fill a small 3D
// picture with the same meaning, so the same materials char and vanish. It mirrors
// AnyFireBurnSpots of the Godot addon.
import type { Int3 } from './gpu.js';

const MAX_SPOTS = 40;
const GOOD_SPOTS = 24;
/** Texels along the longest side. */
const GRID = 12;
/** Seconds between two updates of the picture. */
const REFRESH = 0.2;
/** Matches the pace of the simulated field. */
const SPREAD = 0.43;

const dist = (a: Int3, b: Int3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const towards = (from: number, to: number, by: number) => (Math.abs(to - from) <= by ? to : from + Math.sign(to - from) * by);

/** Distance from a point to the line that goes from `a` along `way`. */
function toLine(p: Int3, a: Int3, way: Int3): number {
	const long = way[0] ** 2 + way[1] ** 2 + way[2] ** 2;
	const t = long > 0 ? Math.min(Math.max(((p[0] - a[0]) * way[0] + (p[1] - a[1]) * way[1] + (p[2] - a[2]) * way[2]) / long, 0), 1) : 0;
	return dist(p, [a[0] + way[0] * t, a[1] + way[1] * t, a[2] + way[2] * t]);
}

export class BurnSpots {
	consumed = 0;
	burning = 0;
	/** Middle of the flames, share of the box. */
	centre: Int3 = [0.5, 0.5, 0.5];
	/** Between spots (m). */
	gap: number;
	/** Where they are (m, from the corner of the box). */
	readonly at: Int3[] = [];
	/** How much each one burns, 0..1. */
	flame: number[] = [];
	/** RGBA, one byte each: heat · burning · consumed, as in the simulated field. */
	readonly picture: Uint8Array;
	readonly res: Int3;

	private readonly size: Int3;
	private heat: number[] = [];
	private fuel: number[] = [];
	private readonly gain: number[];
	private readonly near: number[][];
	/** The spot each texel follows. */
	private readonly ruler: number[] = [];
	private wait = 0;

	/** `surface`: amount of object per cell; `size`: of the box in metres. */
	constructor(surface: Uint8Array, cells: Int3, size: Int3) {
		this.size = size;
		const cell: Int3 = [size[0] / cells[0], size[1] / cells[1], size[2] / cells[2]];
		const skin: number[] = [];
		surface.forEach((s, i) => { if (s >= 2) skin.push(i); });
		const side = (cell[0] + cell[1] + cell[2]) / 3;
		this.gap = Math.max(Math.sqrt((skin.length * side * side) / MAX_SPOTS) * 0.95, side);
		// (a crown full of leaves has far more cells than its outline: with that gap it would end up
		// with a handful of huge flames, so look again with a smaller one)
		for (let look = 0; look < 3; look++) {
			this.scatter(skin, cells, cell);
			if (this.at.length >= GOOD_SPOTS || this.gap <= side) break;
			this.gap = Math.max(this.gap * (this.at.length / 32) ** 0.4, side);
		}
		const { at, gap } = this;
		this.gain = at.map(() => 0);
		this.near = at.map((a, i) => at.flatMap((b, j) => (i !== j && dist(a, b) < gap * 2.1 ? [j] : [])));
		const longest = Math.max(...size);
		const res = this.res = size.map((s) => Math.max(Math.ceil((s / longest) * GRID), 2)) as unknown as Int3;
		for (let z = 0; z < res[2]; z++) {
			for (let y = 0; y < res[1]; y++) {
				for (let x = 0; x < res[0]; x++) {
					const p: Int3 = [((x + 0.5) / res[0]) * size[0], ((y + 0.5) / res[1]) * size[1], ((z + 0.5) / res[2]) * size[2]];
					let best = 0;
					at.forEach((a, i) => { if (dist(a, p) < dist(at[best]!, p)) best = i; });
					this.ruler.push(best);
				}
			}
		}
		this.picture = new Uint8Array(this.ruler.length * 4);
		this.clear();
	}

	/** Cells of the surface in a scattered order, keeping the ones far enough from those already chosen. */
	private scatter(skin: readonly number[], cells: Int3, cell: Int3): void {
		const { at, gap } = this;
		at.length = 0;
		const stride = skin.length % 7919 !== 0 ? 7919 : 7907;      // both prime: every cell gets its turn
		for (let k = 0; k < Math.min(skin.length, 1200); k++) {
			const i = skin[(k * stride) % skin.length]!;
			const p: Int3 = [((i % cells[0]) + 0.5) * cell[0], ((Math.floor(i / cells[0]) % cells[1]) + 0.5) * cell[1], (Math.floor(i / (cells[0] * cells[1])) + 0.5) * cell[2]];
			if (at.some((q) => dist(q, p) < gap)) continue;
			at.push(p);
			if (at.length === MAX_SPOTS) return;
		}
	}

	/** Back to new. */
	clear(): void {
		this.flame = this.at.map(() => 0);
		this.heat = this.at.map(() => 0);
		this.fuel = this.at.map(() => 1);
		this.consumed = this.burning = 0;
		this.paint();
	}

	/**
	 * Heat (or water, `power` < 0) within `radius` metres of a point, or of the line from it to
	 * `point + way`; the nearest spot always feels it.
	 */
	touch(point: Int3, radius: number, power: number, way: Int3): void {
		const far = this.at.map((a) => toLine(a, point, way));
		const nearest = far.reduce((best, d, i) => (d < (far[best] ?? Infinity) ? i : best), -1);
		if (nearest < 0) return;
		const close = far[nearest]!;
		// the closest one feels it whole, the others less and less
		const base = power > 0 ? close * close : 0;
		far.forEach((d, i) => { if (d < radius) this.feel(i, power * (1 - (d * d - base) / (radius * radius))); });
		if (close >= radius && close < radius + this.gap) this.feel(nearest, power);
	}

	/**
	 * Water leaves the spot soaked (heat below zero): it takes a while to dry before it can catch
	 * again. Otherwise the flames that are still dying next to it would light it right back.
	 */
	private feel(i: number, power: number): void {
		this.heat[i] = power > 0 ? Math.min(this.heat[i]! + power, 1.6) : Math.min(this.heat[i]!, 1 + power * 3);
	}

	/** True when the picture (and `consumed`, `burning`) were updated. */
	step(dt: number, up: Int3, spread: number, climb: number, burnTime: number, emberTime: number): boolean {
		const { at, flame, heat, fuel, gain } = this;
		// a spot catches from the neighbour that heats it most (adding them all up would make a small
		// object flare up at once)
		gain.fill(0);
		for (let i = 0; i < at.length; i++) {
			if (flame[i]! <= 0.1) continue;
			for (const j of this.near[i]!) {
				if (heat[j]! >= 1) continue;
				const [a, b] = [at[i]!, at[j]!];
				const far = dist(a, b);
				const rise = ((b[0] - a[0]) * up[0] + (b[1] - a[1]) * up[1] + (b[2] - a[2]) * up[2]) / far;
				gain[j] = Math.max(gain[j]!, (spread / far) * flame[i]! * (1 + (rise > 0 ? climb : 0.65) * rise));
			}
		}
		for (let i = 0; i < at.length; i++) {
			heat[i]! += dt * gain[i]! * SPREAD;
			if (heat[i]! >= 1 && fuel[i]! > 0) {
				// grows in a second, sinks with the last third of its fuel
				flame[i] = towards(flame[i]!, Math.min(fuel[i]! * 3, 1), dt / 1.1);
				fuel[i]! -= (dt / burnTime) * flame[i]!;
				if (fuel[i]! < 0.015) fuel[i] = 0;      // spent. (The flame shrinks with the fuel: alone, it would never end)
			} else {
				flame[i] = towards(flame[i]!, 0, dt / 0.5);
				if (heat[i]! < 0) heat[i]! *= 1 - 0.12 * dt;      // it dries
				else heat[i] = Math.max(heat[i]! - dt * (fuel[i]! <= 0 ? 1 / emberTime : 0.04), 0);
			}
		}
		this.wait -= dt;
		if (this.wait > 0) return false;
		this.wait = REFRESH;
		let fires = 0;
		let left = 0;
		const sum: [number, number, number] = [0, 0, 0];
		at.forEach((a, i) => {
			fires += flame[i]!;
			left += fuel[i]!;
			for (const k of [0, 1, 2] as const) sum[k] += a[k] * flame[i]!;
		});
		const n = Math.max(at.length, 1);
		this.burning = fires / n;
		this.consumed = 1 - left / n;
		if (fires > 0.01) this.centre = [sum[0] / fires / this.size[0], sum[1] / fires / this.size[1], sum[2] / fires / this.size[2]];
		this.paint();
		return true;
	}

	private paint(): void {
		const { picture, heat, flame, fuel } = this;
		const byte = (x: number) => Math.min(Math.max(x, 0), 1) * 255;
		const tones = this.at.map((_, i) => [byte(heat[i]!), byte(flame[i]!), byte(1 - fuel[i]!)]);
		if (tones.length) this.ruler.forEach((spot, i) => picture.set(tones[spot]!, i * 4));
	}
}
